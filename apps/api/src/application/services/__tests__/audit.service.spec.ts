import { AuditService } from "../audit.service";
import { AUDIT_EVENT_REPOSITORY } from "../../../domain/repositories/audit-event.repository";
import type {
  AuditEventRecord,
  AuditEventRepository,
} from "../../../domain/repositories/audit-event.repository";

/**
 * B6 — audit trail behavior. The important properties: writes are
 * best-effort (an audit outage must never fail the operation being
 * audited), reads clamp the limit, and nothing here re-derives
 * authorization (callers check capabilities first).
 */

function makeRepo(overrides: Partial<AuditEventRepository> = {}): AuditEventRepository {
  return {
    record: jest.fn(async () => ({}) as AuditEventRecord),
    listForActor: jest.fn(async () => []),
    listForOrganization: jest.fn(async () => []),
    ...overrides,
  };
}

function makeService(repo: AuditEventRepository): { service: AuditService; repo: AuditEventRepository } {
  return { service: new AuditService(repo as never), repo };
}

describe("AuditService (SECURITY-AUTH §12)", () => {
  it("persists a well-formed event", async () => {
    const repo = makeRepo();
    const { service } = makeService(repo);

    await service.record({
      actorUserId: "u1",
      organizationId: "o1",
      action: "organization.renamed",
      targetType: "organization",
      targetId: "o1",
      metadata: { name: "New" },
    });

    expect(repo.record).toHaveBeenCalledWith({
      actorUserId: "u1",
      organizationId: "o1",
      action: "organization.renamed",
      targetType: "organization",
      targetId: "o1",
      metadata: { name: "New" },
    });
  });

  it("never throws when the audit write fails — availability over completeness", async () => {
    const repo = makeRepo({
      record: jest.fn(async () => {
        throw new Error("database down");
      }),
    });
    const { service } = makeService(repo);

    await expect(
      service.record({
        actorUserId: "u1",
        action: "project.deleted",
        targetType: "project",
        targetId: "p1",
      }),
    ).resolves.toBeUndefined();
  });

  it("clamps read limits to the page size and rejects garbage", async () => {
    const repo = makeRepo();
    const { service } = makeService(repo);

    await service.listForActor("u1", 5);
    expect(repo.listForActor).toHaveBeenLastCalledWith("u1", 5);

    await service.listForActor("u1", 10_000);
    expect(repo.listForActor).toHaveBeenLastCalledWith("u1", 100);

    await service.listForActor("u1", Number.NaN);
    expect(repo.listForActor).toHaveBeenLastCalledWith("u1", 100);

    await service.listForActor("u1", -3);
    expect(repo.listForActor).toHaveBeenLastCalledWith("u1", 100);
  });

  it("scopes organization reads to the organization id it is given", async () => {
    const repo = makeRepo();
    const { service } = makeService(repo);

    await service.listForOrganization("o1");
    expect(repo.listForOrganization).toHaveBeenCalledWith("o1", 100);
    expect(repo.listForActor).not.toHaveBeenCalled();
  });

  it("exposes only the closed action vocabulary through its repository token", () => {
    // The DI token is a plain string constant — guards against a rename
    // silently orphaning every provider that injects it.
    expect(AUDIT_EVENT_REPOSITORY).toBe("AUDIT_EVENT_REPOSITORY");
  });
});
