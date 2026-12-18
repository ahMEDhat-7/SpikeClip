/**
 * M1-10 — v1 API e2e (TEST-API-*).
 *
 * Real Nest app + real Postgres. The render queue publisher is replaced by
 * a recording stub so no worker/consumer runs in-process; terminal RenderJob
 * rows are seeded directly for SSE/download tests.
 */
import { Test, TestingModule } from "@nestjs/testing";
import { INestApplication, ValidationPipe } from "@nestjs/common";
import { SwaggerModule, DocumentBuilder } from "@nestjs/swagger";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import request from "supertest";
import cookieParser = require("cookie-parser");
import { toNodeHandler } from "better-auth/node";
import { AppModule } from "../src/app.module";
import { PrismaService } from "../src/infrastructure/database/prisma.service";
import { v1BodyCapMiddleware } from "../src/presentation/v1/v1-body-cap.middleware";
import { V1_RENDER_JOB_PUBLISHER } from "../src/presentation/v1/v1-render-publisher";
import { auth } from "../src/infrastructure/auth/better-auth.config";
import { createSession } from "./session.helper";

const TAG = `v1${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const SHA = "b70b7c99ad77e84719e319f71b6eab802aadeedc9c42922b985cef4ec4fc96e8";
const CLIPS_DIR = process.env.CLIPS_DIR || "/tmp/spikeclips-clips";

interface UserFixture {
  readonly userId: string;
  readonly email: string;
  readonly projectId: string;
  readonly clipId: string;
  readonly cookie: string;
}

interface JobFixture {
  readonly jobId: string;
  readonly clipId: string;
}

const addCue = (id: string, text = "مرحبا"): Record<string, unknown> => ({
  type: "AddCaptionCue",
  cue: {
    id,
    startMs: 0,
    endMs: 1000,
    text,
    language: "ar",
    direction: "rtl",
    styleId: "style-default",
  },
});

describe("v1 API (e2e)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let userA: UserFixture;
  let userB: UserFixture;
  let extraClips: UserFixture[];
  let revisionId = "";
  let revisionHash = "";
  let queuedJob: JobFixture;
  let terminalJob: JobFixture;
  const published: string[] = [];
  const createdUserIds: string[] = [];
  let renderFilePath = "";

  beforeAll(async () => {
    process.env.V1_SSE_HEARTBEAT_MS = "200";
    process.env.CONTAINER_IMAGE_DIGEST = `sha256:${"0".repeat(64)}`;
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(V1_RENDER_JOB_PUBLISHER)
      .useValue({
        publish: async (jobId: string) => {
          published.push(jobId);
          return `stub-${jobId}`;
        },
      })
      .compile();

    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix("api");
    app.use(cookieParser());
    // Same auth mount as main.ts: sessions for seeded tenants are issued by the
    // real Better Auth handler (see test/session.helper.ts).
    app.use("/api/auth", toNodeHandler(auth));
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    // v1 body cap must precede Nest's JSON parser (matches main.ts).
    app.use(v1BodyCapMiddleware);
    await app.init();
    await app.listen(0);
    prisma = moduleFixture.get(PrismaService);

    userA = await seedUserWithClip("a", true);
    userB = await seedUserWithClip("b", false);
    extraClips = [
      await seedUserWithClip("idem", true),
      await seedUserWithClip("err", true),
      await seedUserWithClip("cap", true),
    ];

    // Establish a real revision via the API (also exercises C-08).
    const r = await request(app.getHttpServer())
      .post(`/api/v1/clips/${userA.clipId}/edits`)
      .set("Cookie", userA.cookie)
      .send({ baseRevision: 0, commands: [addCue("cue-1")] })
      .expect(201);
    revisionId = r.body.id as string;
    revisionHash = r.body.hash as string;

    // Queued render job (SSE(authz) target) and terminal job (download target).
    const projectA = userA.projectId;
    const renderAsset = await prisma.mediaAsset.create({
      data: {
        projectId: projectA,
        kind: "render",
        bucket: "test",
        storageKey: `${TAG}/render.mp4`,
        sha256: SHA,
        bytes: BigInt(8),
        contentType: "video/mp4",
      },
    });
    renderFilePath = join(CLIPS_DIR, `${TAG}/render.mp4`);
    await mkdir(join(CLIPS_DIR, TAG), { recursive: true });
    await writeFile(renderFilePath, Buffer.from("TESTDATA"));
    const artifact = await prisma.artifact.create({
      data: { projectId: projectA, type: "render", version: 1, hash: SHA, mediaAssetId: renderAsset.id },
    });

    const q = await prisma.renderJob.create({
      data: {
        clipId: userA.clipId,
        editRevisionId: revisionId,
        dedupeKey: `${TAG}:queued`,
        rendererVersion: "test",
        profileId: "vertical-1080x1920",
        profileVersion: 1,
        profileHash: SHA,
        status: "queued",
      },
    });
    queuedJob = { jobId: q.id, clipId: userA.clipId };

    const t = await prisma.renderJob.create({
      data: {
        clipId: userA.clipId,
        editRevisionId: revisionId,
        artifactId: artifact.id,
        dedupeKey: `${TAG}:terminal`,
        rendererVersion: "test",
        profileId: "vertical-1080x1920",
        profileVersion: 1,
        profileHash: SHA,
        status: "completed",
        progress: 100,
        qaOutcome: "pass",
        completedAt: new Date(),
      },
    });
    terminalJob = { jobId: t.id, clipId: userA.clipId };
  }, 60_000);

  afterAll(async () => {
    if (prisma === undefined) {
      await app?.close();
      return;
    }
    const jobIds = [queuedJob?.jobId, terminalJob?.jobId].filter((id): id is string => typeof id === "string");
    await prisma.usageEvent.deleteMany({ where: { renderJobId: { in: jobIds } } });
    await prisma.renderJob.deleteMany({ where: { clipId: { in: allClipIds() } } });
    await prisma.editRevision.deleteMany({ where: { clipId: { in: allClipIds() } } });
    await prisma.artifact.deleteMany({ where: { projectId: { in: allProjectIds() } } });
    await prisma.mediaAsset.deleteMany({ where: { projectId: { in: allProjectIds() } } });
    await prisma.generatedClip.deleteMany({ where: { projectId: { in: allProjectIds() } } });
    await prisma.projectScene.deleteMany({ where: { projectId: { in: allProjectIds() } } });
    await prisma.projectSource.deleteMany({ where: { projectId: { in: allProjectIds() } } });
    await prisma.project.deleteMany({ where: { id: { in: allProjectIds() } } });
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    await rm(renderFilePath, { force: true }).catch(() => undefined);
    await app.close();
  }, 60_000);

  function allProjectIds(): string[] {
    return [userA, userB, ...extraClips].map((f) => f.projectId);
  }
  function allClipIds(): string[] {
    return [userA, userB, ...extraClips].map((f) => f.clipId);
  }

  async function seedUserWithClip(tag: string, withSource: boolean): Promise<UserFixture> {
    const session = await createSession(app, prisma, { email: `${TAG}-${tag}@example.test`, name: `${TAG}-${tag}` });
    const user = session.user;
    createdUserIds.push(user.id);
    const project = await prisma.project.create({ data: { userId: user.id, name: `${TAG}-${tag}` } });
    const source = await prisma.projectSource.create({
      data: { projectId: project.id, youtubeVideoId: `${TAG}-${tag}`, youtubeUrl: "https://youtu.be/example" },
    });
    const scene = await prisma.projectScene.create({
      data: { projectId: project.id, sourceId: source.id, startTime: 0, endTime: 60, duration: 60 },
    });
    const clip = await prisma.generatedClip.create({
      data: { projectId: project.id, sceneId: scene.id, sourceId: source.id },
    });
    if (withSource) {
      await prisma.mediaAsset.create({
        data: {
          projectId: project.id,
          kind: "source",
          bucket: "test",
          storageKey: `${TAG}/source-${tag}.mp4`,
          sha256: SHA,
          bytes: BigInt(16),
          contentType: "video/mp4",
          probeJson: {
            width: 1920,
            height: 1080,
            fps: 30,
            durationMs: 60_000,
            hasAudio: true,
            rotation: 0,
            sampleAspectRatio: "1:1",
            pixelFormat: "yuv420p",
            audioSampleRate: 48_000,
            audioChannels: 2,
          },
        },
      });
    }
    return { userId: user.id, email: user.email, projectId: project.id, clipId: clip.id, cookie: session.cookie };
  }

  describe("authentication & error envelope", () => {
    it("401 for unauthenticated v1 request, problem+json with closed code", async () => {
      const res = await request(app.getHttpServer()).get(`/api/v1/clips/${userA.clipId}/edits/1`).expect(401);
      expect(res.headers["content-type"]).toContain("application/problem+json");
      expect(res.body).toMatchObject({ status: 401, code: "INTERNAL" });
      expect(typeof res.body.traceId).toBe("string");
    });
  });

  describe("TEST-API-EDITS", () => {
    it("applies a command batch, persists a revision and reads it back", async () => {
      expect(revisionHash).toMatch(/^[0-9a-f]{64}$/);
      const res = await request(app.getHttpServer())
        .get(`/api/v1/clips/${userA.clipId}/edits/1`)
        .set("Cookie", userA.cookie)
        .expect(200);
      expect(res.body.revision).toBe(1);
      expect(res.body.document.captions.cues).toEqual([
        expect.objectContaining({ id: "cue-1", text: "مرحبا", direction: "rtl" }),
      ]);
    });
  });

  describe("TEST-API-CAPTIONS-SEED (B7)", () => {
    const seedTranscript = async (clipId: string, projectId: string, sourceId: string): Promise<void> => {
      const clip = await prisma.generatedClip.findUniqueOrThrow({
        where: { id: clipId },
        select: { sourceId: true, projectId: true },
      });
      await prisma.contentMap.create({
        data: {
          projectId: clip.projectId || projectId,
          projectSourceId: clip.sourceId || sourceId,
          provider: "test-asr",
          model: "test-model",
          language: "ar",
          segments: [
            { start: 0, end: 2.4, text: "مرحبا بالعالم", language: "ar" },
            { start: 2.4, end: 5.0, text: "welcome to the show", language: "en" },
            { start: 5.0, end: 8.0, text: "شكرا لكم", language: "ar" },
          ],
        },
      });
    };

    it("401 without a session", async () => {
      await request(app.getHttpServer()).post(`/api/v1/clips/${userA.clipId}/captions/seed`).expect(401);
    });

    it("404 for a clip owned by another tenant", async () => {
      const res = await request(app.getHttpServer())
        .post(`/api/v1/clips/${userA.clipId}/captions/seed`)
        .set("Cookie", userB.cookie)
        .expect(404);
      expect(res.headers["content-type"]).toContain("application/problem+json");
    });

    it("409 TRANSCRIPT_UNAVAILABLE when the source has no ContentMap", async () => {
      const noMap = extraClips[0];
      const res = await request(app.getHttpServer())
        .post(`/api/v1/clips/${noMap.clipId}/captions/seed`)
        .set("Cookie", noMap.cookie)
        .expect(409);
      expect(res.body).toMatchObject({ code: "TRANSCRIPT_UNAVAILABLE" });
    });

    it("seeds cues from the transcript into a new revision", async () => {
      const clip = await prisma.generatedClip.findUniqueOrThrow({
        where: { id: userA.clipId },
        select: { sourceId: true, projectId: true },
      });
      await seedTranscript(userA.clipId, clip.projectId, clip.sourceId);

      const res = await request(app.getHttpServer())
        .post(`/api/v1/clips/${userA.clipId}/captions/seed`)
        .set("Cookie", userA.cookie)
        .expect(201);
      expect(res.body.language).toBe("ar");
      expect(res.body.revision).toBeGreaterThanOrEqual(1);
      // The suite's manual `cue-1` occupies [0, 1000], so the generated
      // cue-0000 [0, 2400] is skipped (I-12: cues may never overlap).
      expect(res.body.total).toBe(3);
      expect(res.body.added).toBe(2);
      expect(res.body.skipped).toBe(1);
      const cues = res.body.document.captions.cues as Array<Record<string, unknown>>;
      expect(cues.length).toBe(res.body.added + res.body.skipped);
      expect(cues).toContainEqual(expect.objectContaining({ id: "cue-1" }));
      // The surviving generated cues keep their per-segment direction.
      expect(cues).toContainEqual(
        expect.objectContaining({ id: "cue-0001", language: "en", direction: "ltr" }),
      );
      expect(cues).toContainEqual(
        expect.objectContaining({ id: "cue-0002", language: "ar", direction: "rtl" }),
      );
      expect(cues.some((c) => c.language === "en" && c.direction === "ltr")).toBe(true);
    });

    let headRevision = 0;
    it("is idempotent: a second append seeds nothing and returns 200", async () => {
      const res = await request(app.getHttpServer())
        .post(`/api/v1/clips/${userA.clipId}/captions/seed`)
        .set("Cookie", userA.cookie)
        .expect(200);
      expect(res.body.added).toBe(0);
      // Every generated cue is either already present or blocked by the
      // manual cue-1 overlap — nothing new is written.
      expect(res.body.skipped).toBe(res.body.total);
      expect(res.body.document.captions.cues.length).toBe(res.body.total);
      headRevision = res.body.revision as number;
      expect(headRevision).toBeGreaterThanOrEqual(1);
    });

    it("replace mode rewrites the cue set on top of the head revision", async () => {
      const res = await request(app.getHttpServer())
        .post(`/api/v1/clips/${userA.clipId}/captions/seed`)
        .set("Cookie", userA.cookie)
        .send({ mode: "replace" })
        .expect(201);
      expect(res.body.revision).toBeGreaterThan(headRevision);
      expect(res.body.added).toBe(res.body.total);
      expect(res.body.document.captions.cues.length).toBe(res.body.total);
    });

    it("projects source-absolute transcript times into the clip timeline", async () => {
      // A clip windowed at [30 s, 45 s] of the source: cue times are
      // TIMELINE-relative (I-11), so a transcript at 28–44 s must land in
      // [0, 15 000 ms], never at 28 000+ ms.
      const target = extraClips[1];
      await request(app.getHttpServer())
        .post(`/api/v1/clips/${target.clipId}/edits`)
        .set("Cookie", target.cookie)
        .send({
          baseRevision: 0,
          commands: [
            { type: "SetClipRange", segmentId: "seg-1", sourceStartMs: 30_000, sourceEndMs: 45_000 },
          ],
        })
        .expect(201);

      await prisma.contentMap.create({
        data: {
          projectId: target.projectId,
          projectSourceId: (
            await prisma.generatedClip.findUniqueOrThrow({
              where: { id: target.clipId },
              select: { sourceId: true },
            })
          ).sourceId,
          provider: "test-asr",
          model: "test-model",
          language: "ar",
          segments: [
            { start: 28, end: 31, text: "بداية الجملة", language: "ar" },
            { start: 31, end: 34, text: "middle of the sentence", language: "en" },
            { start: 40, end: 44, text: "نهاية المقطع", language: "ar" },
          ],
        },
      });

      const res = await request(app.getHttpServer())
        .post(`/api/v1/clips/${target.clipId}/captions/seed`)
        .set("Cookie", target.cookie)
        .expect(201);
      expect(res.body.total).toBeGreaterThan(0);

      const cues = res.body.document.captions.cues as Array<{
        startMs: number;
        endMs: number;
      }>;
      const durationMs = (res.body.document.video.segments as Array<{ durationMs: number }>)[0]
        .durationMs;
      expect(durationMs).toBe(15_000);
      for (const cue of cues) {
        expect(cue.startMs).toBeGreaterThanOrEqual(0);
        expect(cue.endMs).toBeLessThanOrEqual(durationMs);
        expect(cue.endMs).toBeGreaterThan(cue.startMs);
      }
      // The 28 s segment starts before the window and is clamped to 0.
      expect(cues[0].startMs).toBe(0);
      // Nothing is emitted past the end of the window either.
      expect(Math.max(...cues.map((cue) => cue.endMs))).toBeLessThanOrEqual(15_000);
    });

    it("rejects an unknown seeding mode with 400", async () => {
      await request(app.getHttpServer())
        .post(`/api/v1/clips/${userA.clipId}/captions/seed`)
        .set("Cookie", userA.cookie)
        .send({ mode: "wipe" })
        .expect(400);
    });
  });

  describe("TEST-API-ORG-ACCESS (B7 × B5)", () => {
    let orgId = "";

    beforeAll(async () => {
      orgId = (await prisma.organization.create({ data: { name: `${TAG}-org` } })).id;
      await prisma.project.update({
        where: { id: userA.projectId },
        data: { organizationId: orgId },
      });
      // The creator must be a member too: on an organization project the
      // membership role — not authorship — decides access.
      await prisma.organizationMember.createMany({
        data: [
          { organizationId: orgId, userId: userA.userId, role: "owner" },
          { organizationId: orgId, userId: userB.userId, role: "viewer" },
        ],
      });
    });

    it("403 for a member without the edit capability (viewer)", async () => {
      await request(app.getHttpServer())
        .post(`/api/v1/clips/${userA.clipId}/captions/seed`)
        .set("Cookie", userB.cookie)
        .expect(403);
    });

    it("allows the same member once promoted to editor", async () => {
      await prisma.organizationMember.update({
        where: { organizationId_userId: { organizationId: orgId, userId: userB.userId } },
        data: { role: "editor" },
      });
      // Authorization is the assertion here: the clip already carries every
      // generated cue, so the seed is a successful no-op (200), not a write.
      const res = await request(app.getHttpServer())
        .post(`/api/v1/clips/${userA.clipId}/captions/seed`)
        .set("Cookie", userB.cookie)
        .expect(200);
      expect(res.body.added).toBe(0);
      expect(res.body.skipped).toBe(res.body.total);
    });

    it("keeps a non-member at 404 even when the project is an organization project", async () => {
      const outsider = await seedUserWithClip("outsider", false);
      await request(app.getHttpServer())
        .post(`/api/v1/clips/${userA.clipId}/captions/seed`)
        .set("Cookie", outsider.cookie)
        .expect(404);
    });

    // Restore the pre-org world: later describes (RENDERS, AUTHZ) treat
    // userB as a stranger again. Deleting the organization cascades its
    // members and invitations and SET NULLs the project's organizationId.
    afterAll(async () => {
      if (orgId !== "") {
        await prisma.organization.deleteMany({ where: { id: orgId } });
      }
      await prisma.project.update({
        where: { id: userA.projectId },
        data: { organizationId: null },
      });
    });
  });

  describe("TEST-API-RENDERS", () => {
    let createdId = "";
    it("creates → dedupes → reads a job and surfaces qaOutcome", async () => {
      const first = await request(app.getHttpServer())
        .post(`/api/v1/clips/${userA.clipId}/renders`)
        .set("Cookie", userA.cookie)
        .send({ revision: 1 })
        .expect(201);
      createdId = first.body.id as string;
      expect(first.body).toMatchObject({ status: "queued", profileId: "vertical-1080x1920" });
      expect(published).toContain(createdId);

      const again = await request(app.getHttpServer())
        .post(`/api/v1/clips/${userA.clipId}/renders`)
        .set("Cookie", userA.cookie)
        .send({ revision: 1 })
        .expect(200);
      expect(again.body.id).toBe(createdId);

      const got = await request(app.getHttpServer())
        .get(`/api/v1/clips/${userA.clipId}/renders/${createdId}`)
        .set("Cookie", userA.cookie)
        .expect(200);
      expect(got.body.id).toBe(createdId);
      expect(got.body).not.toHaveProperty("lockedBy");

      const qa = await request(app.getHttpServer())
        .get(`/api/v1/clips/${userA.clipId}/renders/${terminalJob.jobId}`)
        .set("Cookie", userA.cookie)
        .expect(200);
      expect(qa.body.qaOutcome).toBe("pass");

      const list = await request(app.getHttpServer())
        .get(`/api/v1/clips/${userA.clipId}/renders`)
        .set("Cookie", userA.cookie)
        .expect(200);
      expect(list.body.map((j: { id: string }) => j.id)).toContain(createdId);
    });
  });

  describe("TEST-API-IDEMPOTENCY", () => {
    it("replays a key with the same body (200), rejects a different body (409)", async () => {
      const clip = extraClips[0].clipId;
      const url = `/api/v1/clips/${clip}/edits`;
      const body = { baseRevision: 0, commands: [addCue("idem-cue-1")] };
      const first = await request(app.getHttpServer())
        .post(url)
        .set("Cookie", extraClips[0].cookie)
        .set("Idempotency-Key", "key-1")
        .send(body)
        .expect(201);
      const replay = await request(app.getHttpServer())
        .post(url)
        .set("Cookie", extraClips[0].cookie)
        .set("Idempotency-Key", "key-1")
        .send(body)
        .expect(200);
      expect(replay.body.id).toBe(first.body.id);

      const conflict = await request(app.getHttpServer())
        .post(url)
        .set("Cookie", extraClips[0].cookie)
        .set("Idempotency-Key", "key-1")
        .send({ baseRevision: 0, commands: [addCue("idem-cue-2", "different")] })
        .expect(409);
      expect(conflict.body.code).toBe("IDEMPOTENCY_KEY_CONFLICT");
    });
  });

  describe("TEST-API-BODYCAP", () => {
    it("rejects >1 MiB before parsing with 413 PAYLOAD_TOO_LARGE", async () => {
      const res = await request(app.getHttpServer())
        .post(`/api/v1/clips/${extraClips[2].clipId}/edits`)
        .set("Cookie", extraClips[2].cookie)
        .send({ baseRevision: 0, commands: [{ type: "pad", text: "x".repeat(1_050_000) }] })
        .expect(413);
      expect(res.headers["content-type"]).toContain("application/problem+json");
      expect(res.body.code).toBe("PAYLOAD_TOO_LARGE");
    });
  });

  describe("TEST-API-ERRORS", () => {
    it("emits RFC 9457 with traceId and closed code for invalid commands", async () => {
      const res = await request(app.getHttpServer())
        .post(`/api/v1/clips/${extraClips[1].clipId}/edits`)
        .set("Cookie", extraClips[1].cookie)
        .set("x-request-id", "trace-fixed-123")
        .send({ baseRevision: 0, commands: [{ type: "DefinitelyNotACommand" }] })
        .expect(422);
      expect(res.headers["content-type"]).toContain("application/problem+json");
      expect(res.body).toMatchObject({
        status: 422,
        code: "INVALID_COMMAND",
        traceId: "trace-fixed-123",
      });
      expect(res.headers["x-trace-id"]).toBe("trace-fixed-123");
      expect(JSON.stringify(res.body)).not.toContain("/var/");
    });

    it("rejects >100 commands with INVALID_COMMAND_BATCH", async () => {
      const res = await request(app.getHttpServer())
        .post(`/api/v1/clips/${extraClips[1].clipId}/edits`)
        .set("Cookie", extraClips[1].cookie)
        .send({ baseRevision: 0, commands: Array.from({ length: 101 }, () => addCue("overflow")) })
        .expect(422);
      expect(res.body.code).toBe("INVALID_COMMAND_BATCH");
    });
  });

  describe("TEST-API-AUTHZ", () => {
    it("returns 404 for cross-tenant access on every clip route", async () => {
      const foreign = userB.cookie;
      const mine = userA.clipId;
      await request(app.getHttpServer()).post(`/api/v1/clips/${mine}/edits`).set("Cookie", foreign).send({ baseRevision: 0, commands: [] }).expect(404);
      await request(app.getHttpServer()).get(`/api/v1/clips/${mine}/edits/1`).set("Cookie", foreign).expect(404);
      await request(app.getHttpServer()).post(`/api/v1/clips/${mine}/renders`).set("Cookie", foreign).send({ revision: 1 }).expect(404);
      await request(app.getHttpServer()).get(`/api/v1/clips/${mine}/renders/${queuedJob.jobId}`).set("Cookie", foreign).expect(404);
      await request(app.getHttpServer()).get(`/api/v1/clips/${mine}/renders/${queuedJob.jobId}/events`).set("Cookie", foreign).expect(404);
      await request(app.getHttpServer()).get(`/api/v1/clips/${mine}/renders/${terminalJob.jobId}/download`).set("Cookie", foreign).expect(404);

      // Reverse direction: user A cannot see user B's clip.
      await request(app.getHttpServer())
        .get(`/api/v1/clips/${userB.clipId}/renders/${queuedJob.jobId}`)
        .set("Cookie", userA.cookie)
        .expect(404);
    });
  });

  describe("TEST-API-SSE", () => {
    it("streams state with no-store and heartbeat, honouring Last-Event-ID", async () => {
      const res = await request(app.getHttpServer())
        .get(`/api/v1/clips/${userA.clipId}/renders/${queuedJob.jobId}/events`)
        .set("Cookie", userA.cookie)
        .set("Last-Event-ID", "1")
        .buffer(true)
        .parse((response, callback) => {
          response.setEncoding("utf8");
          let data = "";
          let done = false;
          const timer = setTimeout(() => {
            if (done) return;
            done = true;
            callback(null, data);
          }, 2500);
          response.on("data", (chunk: string) => {
            data += chunk;
            if (!done && data.includes("event: state") && data.includes(": ping")) {
              done = true;
              clearTimeout(timer);
              (response as unknown as { destroy: () => void }).destroy();
              callback(null, data);
            }
          });
          response.on("end", () => {
            if (!done) {
              done = true;
              clearTimeout(timer);
              callback(null, data);
            }
          });
        })
        .expect(200);

      expect(res.headers["content-type"]).toContain("text/event-stream");
      expect(res.headers["cache-control"]).toBe("no-store");
      const stream = String(res.body);
      expect(stream).toContain("event: state");
      expect(stream).toContain(": ping");
      expect(stream).toContain(queuedJob.jobId);
      expect(stream).not.toContain("storageKey");
    });
  });

  describe("TEST-API-DOWNLOAD", () => {
    it("issues a short-lived 302 and serves signed bytes with RFC 5987 headers", async () => {
      const arabicName = "مقطع.mp4";
      const issued = await request(app.getHttpServer())
        .get(`/api/v1/clips/${userA.clipId}/renders/${terminalJob.jobId}/download`)
        .query({ name: arabicName })
        .set("Cookie", userA.cookie)
        .expect(302);
      expect(issued.headers["cache-control"]).toBe("no-store");
      expect(issued.headers["referrer-policy"]).toBe("no-referrer");
      expect(issued.headers["content-disposition"]).toContain("filename*=");
      const location = String(issued.headers.location);
      expect(location).toContain("/api/v1/renders/");
      expect(location).toContain("expires=");
      expect(location).toContain("sig=");

      const target = new URL(location);
      const served = await request(app.getHttpServer())
        .get(target.pathname + target.search)
        .expect(200);
      expect(Buffer.from(served.body as Buffer).toString("utf8")).toBe("TESTDATA");
      expect(served.headers["content-disposition"]).toContain("filename*=");
      expect(decodeURIComponent(String(served.headers["content-disposition"]).split("filename*=UTF-8''")[1] ?? "")).toBe(arabicName);
    });

    it("rejects filename injection and non-ready renders", async () => {
      await request(app.getHttpServer())
        .get(`/api/v1/clips/${userA.clipId}/renders/${terminalJob.jobId}/download`)
        .query({ name: "evil\r\nX-Injected: 1" })
        .set("Cookie", userA.cookie)
        .expect(400)
        .expect((res) => expect(res.body.code).toBe("INVALID_IDENTIFIER"));
      await request(app.getHttpServer())
        .get(`/api/v1/clips/${userA.clipId}/renders/${queuedJob.jobId}/download`)
        .set("Cookie", userA.cookie)
        .expect(409)
        .expect((res) => expect(res.body.code).toBe("DOWNLOAD_NOT_READY"));
    });
  });

  describe("TEST-API-SIGNER", () => {
    it("rejects expired and tampered signatures at the file route", async () => {
      await request(app.getHttpServer())
        .get(`/api/v1/renders/${terminalJob.jobId}/file`)
        .query({ expires: String(Math.floor(Date.now() / 1000) - 10), sig: "0".repeat(32) })
        .expect(410)
        .expect((res) => expect(res.body.code).toBe("DOWNLOAD_URL_EXPIRED"));
      await request(app.getHttpServer())
        .get(`/api/v1/renders/${terminalJob.jobId}/file`)
        .query({ expires: String(Math.floor(Date.now() / 1000) + 60), sig: "0".repeat(32) })
        .expect(403);
      await request(app.getHttpServer())
        .get(`/api/v1/renders/${terminalJob.jobId}/file`)
        .query({ expires: "garbage", sig: "0".repeat(32) })
        .expect(403);
    });
  });

  describe("TEST-API-OPENAPI", () => {
    it("generates v1 paths and DTO properties from Nest decorators only", () => {
      const config = new DocumentBuilder().setTitle("v1").build();
      const doc = SwaggerModule.createDocument(app, config);
      const paths = Object.keys(doc.paths);
      expect(paths).toContain("/api/v1/clips/{clipId}/edits");
      expect(paths).toContain("/api/v1/clips/{clipId}/renders");
      expect(paths).toContain("/api/v1/clips/{clipId}/renders/{renderId}/events");
      expect(paths).toContain("/api/v1/clips/{clipId}/renders/{renderId}/download");
      expect(paths).toContain("/api/v1/renders/{renderId}/file");
      const schemas = doc.components?.schemas ?? {};
      const edit = schemas["CreateEditRequestDto"] as { properties?: Record<string, unknown> } | undefined;
      expect(Object.keys(edit?.properties ?? {})).toEqual(expect.arrayContaining(["baseRevision", "commands"]));
      const render = schemas["CreateRenderRequestDto"] as { properties?: Record<string, unknown> } | undefined;
      expect(Object.keys(render?.properties ?? {})).toEqual(expect.arrayContaining(["revision", "profileId"]));
    });
  });
});
