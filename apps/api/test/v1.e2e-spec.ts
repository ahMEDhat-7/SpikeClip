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
import { createHmac } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import request from "supertest";
import cookieParser = require("cookie-parser");
import { AppModule } from "../src/app.module";
import { PrismaService } from "../src/infrastructure/database/prisma.service";
import { v1BodyCapMiddleware } from "../src/presentation/v1/v1-body-cap.middleware";
import { V1_RENDER_JOB_PUBLISHER } from "../src/presentation/v1/v1-render-publisher";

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

function mintJwt(sub: string, email: string): string {
  const secret = process.env.JWT_SECRET;
  if (secret === undefined || secret === "") throw new Error("JWT_SECRET is required for e2e");
  const b64 = (o: object): string => Buffer.from(JSON.stringify(o)).toString("base64url");
  const header = b64({ alg: "HS256", typ: "JWT" });
  const now = Math.floor(Date.now() / 1000);
  const payload = b64({ sub, email, iat: now, exp: now + 7 * 24 * 3600 });
  const sig = createHmac("sha256", secret).update(`${header}.${payload}`).digest("base64url");
  return `${header}.${payload}.${sig}`;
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
    const user = await prisma.user.create({
      data: { email: `${TAG}-${tag}@example.test`, name: `${TAG}-${tag}` },
    });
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
    const token = mintJwt(user.id, user.email);
    return { userId: user.id, email: user.email, projectId: project.id, clipId: clip.id, cookie: `access_token=${token}` };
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
