import { BudgetExceededError } from "../../../domain/exceptions/budget-exceeded.exception";
import { BudgetService, parseMonthlyBudget } from "../budget.service";

const ENV_KEY = "MAX_MONTHLY_COST_USD";

/** Default cost table: 60_000 micros/min transcription, 20_000 micros/min render. */
function createPrisma(contentMaps: unknown[] = [], renderJobs: unknown[] = []) {
  return {
    contentMap: { findMany: jest.fn().mockResolvedValue(contentMaps) },
    renderJob: { findMany: jest.fn().mockResolvedValue(renderJobs) },
  };
}

/** One minute of transcript (60_000 micros = $0.06 at the default table). */
const ONE_MINUTE_TRANSCRIPT = [
  { provider: "openai-compatible", model: "whisper-1", segments: [{ start: 0, end: 60, text: "hi" }] },
];

describe("parseMonthlyBudget (PRD §16)", () => {
  it("treats unset/empty/blank as no cap (the feature is opt-in)", () => {
    expect(parseMonthlyBudget({})).toEqual({ kind: "unlimited" });
    expect(parseMonthlyBudget({ [ENV_KEY]: "" })).toEqual({ kind: "unlimited" });
    expect(parseMonthlyBudget({ [ENV_KEY]: "   " })).toEqual({ kind: "unlimited" });
  });

  it("parses a non-negative dollar amount into whole micros", () => {
    expect(parseMonthlyBudget({ [ENV_KEY]: "25.5" })).toEqual({
      kind: "limit",
      micros: 25_500_000,
    });
    expect(parseMonthlyBudget({ [ENV_KEY]: "0" })).toEqual({ kind: "limit", micros: 0 });
    expect(parseMonthlyBudget({ [ENV_KEY]: " 1 " })).toEqual({ kind: "limit", micros: 1_000_000 });
  });

  it("fails closed on anything that is not a finite non-negative amount", () => {
    for (const bad of ["abc", "-1", "NaN", "Infinity", "1e999", "9007199254.740992"]) {
      expect(parseMonthlyBudget({ [ENV_KEY]: bad })).toEqual({ kind: "invalid" });
    }
  });
});

describe("BudgetService.assertWithinBudget (PRD §16 fail-closed)", () => {
  const original = process.env[ENV_KEY];

  afterEach(() => {
    if (original === undefined) delete process.env[ENV_KEY];
    else process.env[ENV_KEY] = original;
  });

  it("allows everything when no cap is configured, without querying usage", async () => {
    delete process.env[ENV_KEY];
    const prisma = createPrisma();

    await expect(new BudgetService(prisma as never).assertWithinBudget()).resolves.toBeUndefined();

    expect(prisma.contentMap.findMany).not.toHaveBeenCalled();
    expect(prisma.renderJob.findMany).not.toHaveBeenCalled();
  });

  it("allows when month-to-date spend is under the cap", async () => {
    process.env[ENV_KEY] = "10";
    const prisma = createPrisma(ONE_MINUTE_TRANSCRIPT);

    // $0.06 used < $10 cap → allowed.
    await expect(new BudgetService(prisma as never).assertWithinBudget()).resolves.toBeUndefined();
  });

  it("denies when month-to-date transcription spend has reached the cap", async () => {
    process.env[ENV_KEY] = "0.05";
    const prisma = createPrisma(ONE_MINUTE_TRANSCRIPT);

    // $0.06 used >= $0.05 cap → denied.
    await expect(new BudgetService(prisma as never).assertWithinBudget()).rejects.toMatchObject({
      name: "BudgetExceededError",
      reason: "over-budget",
    });
  });

  it("denies render output minutes toward the same cap", async () => {
    process.env[ENV_KEY] = "0.01";
    const prisma = createPrisma([], [
      { rendererVersion: "ffmpeg-7.1-r3", clip: { duration: 600 } }, // 10 min × 20_000 = $0.20
    ]);

    await expect(new BudgetService(prisma as never).assertWithinBudget()).rejects.toMatchObject({
      reason: "over-budget",
    });
  });

  it("a zero cap denies all spend (deliberate 'pause everything')", async () => {
    process.env[ENV_KEY] = "0";
    const prisma = createPrisma();

    await expect(new BudgetService(prisma as never).assertWithinBudget()).rejects.toMatchObject({
      reason: "over-budget",
    });
  });

  it("denies without querying when the cap is set but invalid — a typo never means unlimited", async () => {
    process.env[ENV_KEY] = "ten-dollars";
    const prisma = createPrisma();

    await expect(new BudgetService(prisma as never).assertWithinBudget()).rejects.toMatchObject({
      name: "BudgetExceededError",
      reason: "misconfigured",
    });
    expect(prisma.contentMap.findMany).not.toHaveBeenCalled();
  });

  it("denies when usage accounting cannot be read (fail-closed)", async () => {
    process.env[ENV_KEY] = "1000";
    const prisma = {
      contentMap: { findMany: jest.fn().mockRejectedValue(new Error("connection refused")) },
      renderJob: { findMany: jest.fn().mockResolvedValue([]) },
    };

    await expect(new BudgetService(prisma as never).assertWithinBudget()).rejects.toMatchObject({
      reason: "usage-unavailable",
    });
  });

  it("counts only rows created since the first day of the current UTC month", async () => {
    process.env[ENV_KEY] = "10";
    const prisma = createPrisma();

    await new BudgetService(prisma as never).assertWithinBudget();

    const now = new Date();
    const expected = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    expect(prisma.contentMap.findMany).toHaveBeenCalledWith({
      where: { createdAt: { gte: expected } },
      select: { provider: true, model: true, segments: true },
    });
    expect(prisma.renderJob.findMany).toHaveBeenCalledWith({
      where: { createdAt: { gte: expected } },
      select: { rendererVersion: true, clip: { select: { duration: true } } },
    });
  });

  it("denies when a transcript row is unreadable because spend cannot be accounted safely", async () => {
    process.env[ENV_KEY] = "10";
    const prisma = createPrisma([
      { provider: "p", model: "m", segments: "not-a-transcript" },
    ]);

    await expect(new BudgetService(prisma as never).assertWithinBudget()).rejects.toMatchObject({
      reason: "usage-unavailable",
    });
  });

  it("produces a user-safe message with no env name or internals", () => {
    for (const reason of ["over-budget", "misconfigured", "usage-unavailable"] as const) {
      const message = new BudgetExceededError(reason).message;
      expect(message).not.toContain(ENV_KEY);
      expect(message.length).toBeGreaterThan(0);
    }
  });
});
