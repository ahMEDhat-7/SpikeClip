/**
 * M1-08 FFmpeg executor (`EDIT-DOCUMENT.md` §9.1 rules 1–6, §11.3
 * shutdown/cancel, decision D-R08).
 *
 * Safety contract:
 * - `execFile(executable, args)` — an ARGUMENT ARRAY, `shell: false`
 *   (execFile default). No shell, no string interpolation, ever (CP-31).
 *   `argv` comes straight from the approved `compile()`; this module
 *   never builds, reorders or rewrites a single element.
 * - The executable is the server-resolved `ResolvedAssets.ffmpegPath`;
 *   no document value can reach it (CP-32).
 * - Timeout and cancellation kill the child ourselves: SIGTERM, then
 *   `sigtermGraceMs` of grace, then SIGKILL (§11.3). The kill REASON is
 *   tracked so `close` maps the outcome correctly (a cancel kill is
 *   `aborted`, never `exec-failed`, and never a retry).
 * - Progress comes from ffmpeg's own `-progress pipe:1` stream (already
 *   in the golden argv): parsed, bounded to [0, 99] — 100 is written
 *   only by the terminal `complete` CAS (X-03: never invented).
 * - stderr is captured for SERVER-SIDE logs only; it is never returned to
 *   a caller and never persisted (H-10).
 */
import { execFile } from "node:child_process";
import { stat } from "node:fs/promises";
import type { RenderPolicy } from "./render-config";

export type AbortReason = "none" | "cancel" | "lost";

export interface ExecutorHooks {
  /** Polled while FFmpeg runs: cooperative cancel / lost-lease abort. */
  shouldAbort(): AbortReason;
  /** Monotonic percent hint in [0, 99] derived from `-progress`. */
  onProgress(percent: number): void;
  /** Server-side stderr lines (logs only — never persisted, never returned). */
  onStderrLine?(line: string): void;
}

export type ExecuteOutcome =
  | { readonly kind: "ok"; readonly wallMs: number }
  | { readonly kind: "aborted"; readonly reason: "cancel" | "lost" }
  | { readonly kind: "timeout"; readonly wallMs: number }
  | {
      readonly kind: "exec-failed";
      readonly wallMs: number;
      /** true = spawn failure (ENOENT etc.) — deterministic, no retry. */
      readonly spawn: boolean;
      /** true = killed by a signal that was not ours (transient, D-R02). */
      readonly bySignal: boolean;
      readonly exitCode: number | null;
    }
  | { readonly kind: "invalid-output"; readonly wallMs: number };

export interface ExecuteArgs {
  readonly argv: readonly string[];
  /** Server-generated output path (compile's `${tempDir}/render.mp4`). */
  readonly outputPath: string;
  /** Content duration for the percent denominator (integer ms). */
  readonly totalDurationMs: number;
  readonly timeoutMs: number;
  readonly sigtermGraceMs: number;
  readonly pollMs: number;
  readonly hooks: ExecutorHooks;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/** Parse one `-progress` buffer chunk into a percent hint, or null. */
export function progressPercent(chunk: string, totalDurationMs: number): number | null {
  if (totalDurationMs <= 0) return null;
  const us = /out_time_us=(-?\d+)/.exec(chunk);
  if (us === null) return null;
  const micros = Number.parseInt(us[1], 10);
  if (!Number.isFinite(micros) || micros < 0) return null;
  const totalUs = totalDurationMs * 1000;
  const pct = Math.floor((micros / totalUs) * 100);
  return Math.max(0, Math.min(99, pct));
}

/**
 * Execute the compiled argv. Never throws for FFmpeg outcomes — every
 * result is a typed outcome the worker maps onto the closed §14.1
 * errorCode enum. Only programmer errors (empty argv) throw.
 */
export async function executeRender(args: ExecuteArgs): Promise<ExecuteOutcome> {
  const { argv, outputPath, hooks } = args;
  if (argv.length === 0 || argv[0] === undefined || argv[0] === "") {
    throw new TypeError("executeRender: empty argv");
  }
  const executable = argv[0];
  const argvRest = argv.slice(1);

  const startedAt = Date.now();
  let killReason: "timeout" | "cancel" | "lost" | null = null;
  let timedOut = false;
  let spawnFailed = false;
  let lastPercent = 0;
  let stdoutCarry = "";

  const child = execFile(executable, argvRest, {
    // execFile default: no shell. Explicit for the audit trail.
    shell: false,
    windowsHide: true,
    // We implement §11.3 SIGTERM→grace→SIGKILL ourselves, so execFile's
    // own timeout/killSignal are deliberately NOT used.
    timeout: 0,
    killSignal: "SIGKILL",
    maxBuffer: 1024 * 1024,
  });

  child.stdout?.setEncoding("utf8");
  child.stdout?.on("data", (data: string) => {
    // `-progress` emits line-oriented key=value records; carry partial
    // lines so a chunk boundary can never swallow a sample.
    stdoutCarry += data;
    const lines = stdoutCarry.split("\n");
    stdoutCarry = lines.pop() ?? "";
    for (const line of lines) {
      const pct = progressPercent(line, args.totalDurationMs);
      if (pct !== null && pct > lastPercent) {
        lastPercent = pct;
        try {
          hooks.onProgress(pct);
        } catch {
          // Progress persistence is best-effort; never kill the render for it.
        }
      }
    }
  });

  child.stderr?.setEncoding("utf8");
  child.stderr?.on("data", (data: string) => {
    // Server-side log only (H-10): never returned to a caller, never
    // persisted on the row.
    if (hooks.onStderrLine !== undefined) {
      for (const line of data.split("\n")) {
        if (line.trim() !== "") hooks.onStderrLine(line);
      }
    }
  });

  const kill = (reason: "timeout" | "cancel" | "lost"): void => {
    if (killReason !== null) return;
    killReason = reason;
    try {
      child.kill("SIGTERM");
    } catch {
      // already gone
    }
    void (async () => {
      await sleep(args.sigtermGraceMs);
      if (child.exitCode === null && child.signalCode === null) {
        try {
          child.kill("SIGKILL");
        } catch {
          // already gone
        }
      }
    })();
  };

  const timeoutTimer = setTimeout(() => {
    timedOut = true;
    kill("timeout");
  }, args.timeoutMs);
  timeoutTimer.unref?.();

  const pollTimer = setInterval(() => {
    const reason = hooks.shouldAbort();
    if (reason === "cancel") kill("cancel");
    else if (reason === "lost") kill("lost");
  }, args.pollMs);
  pollTimer.unref?.();

  const closePromise = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => {
    child.once("error", () => {
      spawnFailed = true;
      // ENOENT etc.: no process exists; `close` still fires after `error`.
      resolve({ code: null, signal: null });
    });
    child.once("close", (code, signal) => {
      resolve({ code, signal });
    });
  });

  const { code, signal } = await closePromise;
  clearTimeout(timeoutTimer);
  clearInterval(pollTimer);
  const wallMs = Date.now() - startedAt;

  // Kill-reason precedence: our own kill decides the outcome regardless
  // of how the child exited.
  if (killReason === "cancel") return { kind: "aborted", reason: "cancel" };
  if (killReason === "lost") return { kind: "aborted", reason: "lost" };
  if (killReason === "timeout" || timedOut) return { kind: "timeout", wallMs };
  if (spawnFailed) return { kind: "exec-failed", wallMs, spawn: true, bySignal: false, exitCode: null };
  if (code === 0) {
    // §11.3: validate the child's promise before anything is persisted.
    try {
      const info = await stat(outputPath);
      if (!info.isFile() || info.size <= 0) return { kind: "invalid-output", wallMs };
    } catch {
      return { kind: "invalid-output", wallMs };
    }
    return { kind: "ok", wallMs };
  }
  if (code !== null) {
    // Non-zero exit (a `signal`-less crash maps to code !== 0 too).
    return { kind: "exec-failed", wallMs, spawn: false, bySignal: false, exitCode: code };
  }
  // code === null with a signal we did not send → external kill (D-R02
  // transient class: "non-cancellation process termination").
  void signal;
  return { kind: "exec-failed", wallMs, spawn: false, bySignal: true, exitCode: null };
}
