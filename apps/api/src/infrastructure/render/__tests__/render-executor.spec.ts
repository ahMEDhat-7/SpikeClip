/**
 * M1-08 executor tests (TEST-RENDER-EXEC).
 *
 * The FFmpeg executor is the ONLY place a child process is spawned in
 * M1-08 (§9.1 rules 1–6, §11.3): `execFile` with an ARGUMENT ARRAY and
 * `shell: false`, server-resolved executable, self-imposed
 * SIGTERM → grace → SIGKILL, `-progress` bounded to [0, 99], typed
 * outcomes only. These tests run REAL child processes (`/bin/echo`,
 * `/bin/sleep`, `/bin/false`, `/bin/ls`) — no FFmpeg needed for the
 * contract, and the real-FFmpeg path is covered by TEST-RENDER-E2E.
 *
 * No database access in this file.
 */
import { mkdir, mkdtemp, writeFile, access } from "node:fs/promises";
import { join } from "node:path";
import { executeRender, progressPercent } from "../render-executor.service";

jest.setTimeout(60_000);

const BASE_ARGS = {
  outputPath: "",
  totalDurationMs: 30_000,
  timeoutMs: 30_000,
  // Short grace keeps the SIGTERM→grace→SIGKILL helper from outliving
  // the test process (the production default is 10 s, §11.3).
  sigtermGraceMs: 500,
  pollMs: 50,
  hooks: {
    shouldAbort: () => "none" as const,
    onProgress: () => undefined,
  },
};

let tmpRoot = "";

beforeAll(async () => {
  await mkdir("/tmp/opencode/m108", { recursive: true });
  tmpRoot = await mkdtemp(join("/tmp/opencode/m108", `exec-${process.pid}-`));
});

async function markerPath(name: string): Promise<string> {
  return join(tmpRoot, name);
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

describe("TEST-RENDER-EXEC: -progress parsing (D-R08, X-03)", () => {
  it("maps out_time_us to a bounded percent", () => {
    expect(progressPercent("out_time_us=15000000", 30_000)).toBe(50);
    expect(progressPercent("out_time_us=0", 30_000)).toBe(0);
    expect(progressPercent("out_time_us=29999999", 30_000)).toBe(99);
  });

  it("never returns 100 — progress 100 belongs to the terminal complete CAS", () => {
    expect(progressPercent("out_time_us=30000000", 30_000)).toBe(99);
    expect(progressPercent("out_time_us=999999999", 30_000)).toBe(99);
  });

  it("clamps negatives to 0 and rejects garbage / bad denominators", () => {
    expect(progressPercent("out_time_us=-500", 30_000)).toBeNull();
    expect(progressPercent("out_time_us=abc", 30_000)).toBeNull();
    expect(progressPercent("frame=123", 30_000)).toBeNull();
    expect(progressPercent("out_time_us=100", 0)).toBeNull();
    expect(progressPercent("out_time_us=100", -1)).toBeNull();
  });
});

describe("TEST-RENDER-EXEC: typed outcomes (real child processes)", () => {
  it("ok: exit 0 with a non-empty output file", async () => {
    const outputPath = join(tmpRoot, "ok.mp4");
    await writeFile(outputPath, "rendered-bytes");
    const outcome = await executeRender({
      ...BASE_ARGS,
      argv: ["/bin/echo", "render"],
      outputPath,
    });
    expect(outcome.kind).toBe("ok");
    if (outcome.kind === "ok") expect(outcome.wallMs).toBeGreaterThanOrEqual(0);
  });

  it("invalid-output: exit 0 but no output file (never persisted)", async () => {
    const outcome = await executeRender({
      ...BASE_ARGS,
      argv: ["/bin/echo", "no-file"],
      outputPath: join(tmpRoot, "does-not-exist.mp4"),
    });
    expect(outcome.kind).toBe("invalid-output");
  });

  it("exec-failed: clean non-zero exit carries the exit code (terminal class)", async () => {
    const outcome = await executeRender({
      ...BASE_ARGS,
      argv: ["/bin/false"],
      outputPath: join(tmpRoot, "unused.mp4"),
    });
    expect(outcome.kind).toBe("exec-failed");
    if (outcome.kind === "exec-failed") {
      expect(outcome.exitCode).toBe(1);
      expect(outcome.spawn).toBe(false);
      expect(outcome.bySignal).toBe(false);
    }
  });

  it("exec-failed: spawn failure is classified distinctly (deterministic)", async () => {
    const outcome = await executeRender({
      ...BASE_ARGS,
      argv: ["/nonexistent-ffmpeg-binary-m108", "-i", "x"],
      outputPath: join(tmpRoot, "unused.mp4"),
    });
    expect(outcome.kind).toBe("exec-failed");
    if (outcome.kind === "exec-failed") {
      expect(outcome.spawn).toBe(true);
      expect(outcome.exitCode).toBeNull();
    }
  });

  it("timeout: our own SIGTERM kill maps to timeout, not exec-failed", async () => {
    const started = Date.now();
    const outcome = await executeRender({
      ...BASE_ARGS,
      argv: ["/bin/sleep", "30"],
      outputPath: join(tmpRoot, "unused.mp4"),
      timeoutMs: 250,
      sigtermGraceMs: 500,
    });
    expect(outcome.kind).toBe("timeout");
    // SIGTERM stops `sleep` immediately; the grace window is not waited out.
    expect(Date.now() - started).toBeLessThan(10_000);
  });

  it("aborted(cancel): cooperative cancel stops the child and is never a retry class", async () => {
    const outcome = await executeRender({
      ...BASE_ARGS,
      argv: ["/bin/sleep", "30"],
      outputPath: join(tmpRoot, "unused.mp4"),
      pollMs: 50,
      hooks: {
        shouldAbort: () => "cancel",
        onProgress: () => undefined,
      },
    });
    expect(outcome).toEqual({ kind: "aborted", reason: "cancel" });
  });

  it("aborted(lost): a reclaimed lease stops the child without a write", async () => {
    const outcome = await executeRender({
      ...BASE_ARGS,
      argv: ["/bin/sleep", "30"],
      outputPath: join(tmpRoot, "unused.mp4"),
      pollMs: 50,
      hooks: {
        shouldAbort: () => "lost",
        onProgress: () => undefined,
      },
    });
    expect(outcome).toEqual({ kind: "aborted", reason: "lost" });
  });

  it("stderr reaches the server-side hook only (never returned on the outcome)", async () => {
    let stderrLine: string | null = null;
    const outcome = await executeRender({
      ...BASE_ARGS,
      argv: ["/bin/ls", "/definitely-not-a-directory-m108"],
      outputPath: join(tmpRoot, "unused.mp4"),
      hooks: {
        shouldAbort: () => "none" as const,
        onProgress: () => undefined,
        onStderrLine: (line: string) => {
          stderrLine = line;
        },
      },
    });
    expect(outcome.kind).toBe("exec-failed");
    expect(stderrLine).not.toBeNull();
    expect(JSON.stringify(outcome)).not.toContain("No such file");
  });

  it("rejects an empty argv (programmer error, not a typed outcome)", async () => {
    await expect(
      executeRender({ ...BASE_ARGS, argv: [], outputPath: join(tmpRoot, "x.mp4") }),
    ).rejects.toThrow(TypeError);
  });
});

describe("TEST-RENDER-EXEC: shell-injection resistance (CP-31)", () => {
  it("argv elements are executed literally — no shell ever interprets them", async () => {
    const marker1 = await markerPath("pwned-semicolon");
    const marker2 = await markerPath("pwned-dollar");
    const marker3 = await markerPath("pwned-backtick");
    const marker4 = await markerPath("pwned-pipe");
    const outputPath = join(tmpRoot, "inject.mp4");
    await writeFile(outputPath, "pre-created");

    const outcome = await executeRender({
      ...BASE_ARGS,
      argv: [
        "/bin/echo",
        `hello; touch ${marker1}`,
        `$(touch ${marker2})`,
        `\`touch ${marker3}\``,
        `| touch ${marker4}`,
      ],
      outputPath,
    });

    expect(outcome.kind).toBe("ok");
    expect(await exists(marker1)).toBe(false);
    expect(await exists(marker2)).toBe(false);
    expect(await exists(marker3)).toBe(false);
    expect(await exists(marker4)).toBe(false);
  });
});
