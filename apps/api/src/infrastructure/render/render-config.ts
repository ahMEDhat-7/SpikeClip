/**
 * M1-08 server-side render policy (EDIT-DOCUMENT.md §9.1 rules 1–2, §8.4,
 * §11.3).
 *
 * Every value here is SERVER-resolved. Nothing in this module can be
 * influenced by document content, client input or storage keys (CP-21,
 * CP-32): paths come from code defaults plus deployment environment, and
 * the thread policy stays the code-defined `DEFAULT_THREAD_POLICY`.
 */
import { join } from "node:path";
import { tmpdir } from "node:os";

export interface RenderPolicy {
  /** `ResolvedAssets.ffmpegPath` (server binary, never document-derived). */
  readonly ffmpegPath: string;
  /** `ResolvedAssets.ffprobePath` (M1-09 QA consumes the same value). */
  readonly ffprobePath: string;
  /** `ResolvedAssets.fontsDir` — bundled O10 fonts (O10/D-009, no fc-cache). */
  readonly fontsDir: string;
  /** Root for per-job temp dirs; each job gets `mkdtemp` beneath it. */
  readonly tempRoot: string;
  /** §11.3 lease TTL (default 60 s). */
  readonly leaseTtlMs: number;
  /** §11.3 heartbeat interval (default 15 s). */
  readonly heartbeatMs: number;
  /** Hard bound on one FFmpeg run; always < the global-slot tx timeout. */
  readonly execTimeoutMs: number;
  /** §11.3 SIGTERM → grace → SIGKILL (default 10 s). */
  readonly sigtermGraceMs: number;
  /** How often the worker polls `cancelRequestedAt` / lease liveness. */
  readonly cancelPollMs: number;
  /** Longest the worker waits for the cross-replica global slot (D-R03). */
  readonly slotMaxWaitMs: number;
  /** Poll interval while waiting for the global slot. */
  readonly slotPollMs: number;
  /** Delay before re-enqueue after a slot-busy reclaim (attempt NOT consumed). */
  readonly slotBusyDelayMs: number;
  /** §11.2 global render cap (default 1; deployment-configurable). */
  readonly globalCap: number;
  /** Base key of the DB advisory-lock render slot family. */
  readonly globalSlotKey: number;
  /** Timeout of the Prisma transaction that holds the global slot. */
  readonly slotTxTimeoutMs: number;
  /**
   * Datasource URL for the slot's DEDICATED Prisma client (connection
   * isolation — see `global-render-slot.service.ts`). The slot client must
   * never share a pool with `PrismaService` (default `connection_limit=1`).
   * Null = the worker cannot start the slot (fail closed at worker start).
   */
  readonly slotDatabaseUrl: string | null;
}

/** §11.3/§8.4 defaults; overridable per deployment, never per request. */
const DEFAULTS = {
  leaseTtlMs: 60_000,
  heartbeatMs: 15_000,
  execTimeoutMs: 900_000,
  sigtermGraceMs: 10_000,
  cancelPollMs: 500,
  slotMaxWaitMs: 120_000,
  slotPollMs: 500,
  globalCap: 1,
  // Arbitrary but fixed base for `pg_try_advisory_xact_lock` (4-byte int
  // space); chosen far from Prisma/Postgres internal usage.
  globalSlotKey: 19_740_081,
};

function intEnv(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const value = Number.parseInt(raw, 10);
  if (!Number.isFinite(value) || value < min || value > max) return fallback;
  return value;
}

/**
 * Default bundled-font directory. The relative depth is identical in
 * `src/` (ts-jest), in `dist/` (nest build) and in the production image
 * (`/app/apps/api/dist/infrastructure/render` → `/app/apps/api/assets/fonts`
 * after the M1-08 Dockerfile COPY), so the same code resolves all three.
 */
export function defaultFontsDir(): string {
  const override = process.env.RENDER_FONTS_DIR;
  if (override !== undefined && override !== "") return override;
  return join(__dirname, "../../../assets/fonts");
}

/** Load the deployment render policy from the environment (fail-closed). */
export function loadRenderPolicy(): RenderPolicy {
  const globalCap = intEnv("RENDER_GLOBAL_CAP", DEFAULTS.globalCap, 1, 16);
  const execTimeoutMs = intEnv("RENDER_EXEC_TIMEOUT_MS", DEFAULTS.execTimeoutMs, 1_000, 3_600_000);
  return {
    ffmpegPath: process.env.FFMPEG_PATH && process.env.FFMPEG_PATH !== "" ? process.env.FFMPEG_PATH : "ffmpeg",
    ffprobePath:
      process.env.FFPROBE_PATH && process.env.FFPROBE_PATH !== "" ? process.env.FFPROBE_PATH : "ffprobe",
    fontsDir: defaultFontsDir(),
    tempRoot:
      process.env.RENDER_TMP_ROOT && process.env.RENDER_TMP_ROOT !== ""
        ? process.env.RENDER_TMP_ROOT
        : join(tmpdir(), "spikeclips-render"),
    leaseTtlMs: intEnv("RENDER_LEASE_TTL_MS", DEFAULTS.leaseTtlMs, 1_000, 600_000),
    heartbeatMs: intEnv("RENDER_HEARTBEAT_MS", DEFAULTS.heartbeatMs, 100, 60_000),
    execTimeoutMs,
    sigtermGraceMs: intEnv("RENDER_SIGTERM_GRACE_MS", DEFAULTS.sigtermGraceMs, 100, 60_000),
    cancelPollMs: intEnv("RENDER_CANCEL_POLL_MS", DEFAULTS.cancelPollMs, 50, 10_000),
    slotMaxWaitMs: intEnv("RENDER_SLOT_MAX_WAIT_MS", DEFAULTS.slotMaxWaitMs, 1_000, 3_600_000),
    slotPollMs: intEnv("RENDER_SLOT_POLL_MS", DEFAULTS.slotPollMs, 50, 60_000),
    slotBusyDelayMs: intEnv("RENDER_SLOT_BUSY_DELAY_MS", 5_000, 100, 300_000),
    globalCap,
    globalSlotKey: intEnv("RENDER_SLOT_KEY", DEFAULTS.globalSlotKey, 1, 2_147_483_647),
    // Must exceed execTimeoutMs + grace + margin so the slot transaction
    // can never time out (and release the cap) while a render is alive.
    slotTxTimeoutMs: intEnv(
      "RENDER_SLOT_TX_TIMEOUT_MS",
      execTimeoutMs + 300_000,
      2_000,
      7_200_000,
    ),
    // Same source as PrismaService's own `env("DATABASE_URL")` — the two
    // clients are different pools on the same database (connection
    // isolation, global-render-slot.service.ts).
    slotDatabaseUrl:
      process.env.DATABASE_URL !== undefined && process.env.DATABASE_URL !== ""
        ? process.env.DATABASE_URL
        : null,
  };
}
