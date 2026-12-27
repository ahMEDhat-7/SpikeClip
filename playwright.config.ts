import { defineConfig, devices } from "@playwright/test";

/**
 * B9 — browser (Playwright) end-to-end tests for the web app.
 *
 * Scope: the flows a unit test cannot prove — real cookies issued by Better
 * Auth through the Next.js `/api` proxy, the middleware auth gate, and the
 * project creation round-trip against a live API + Postgres.
 *
 * Run with `pnpm test:ui`. Both servers are started for you when they are not
 * already running (`reuseExistingServer`), so a `pnpm dev:api` + `pnpm dev:web`
 * session can be reused instead of restarted.
 *
 * The browser is the system Google Chrome (`channel: "chrome"`) — no browser
 * download is required, which keeps CI images small.
 */

const WEB_PORT = Number(process.env.UI_WEB_PORT ?? 3000);
const API_PORT = Number(process.env.UI_API_PORT ?? 3001);
const baseURL = `http://localhost:${WEB_PORT}`;

export default defineConfig({
  testDir: "./apps/web/e2e",
  // Flows share one live backend and unique-per-run accounts; running them
  // sequentially keeps failures reproducible instead of racy.
  fullyParallel: false,
  workers: 1,
  forbidOnly: process.env.CI === "true",
  retries: process.env.CI === "true" ? 1 : 0,
  reporter: [["list"]],
  timeout: 90_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL,
    channel: "chrome",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "off",
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
  },
  projects: [{ name: "desktop-chrome", use: { ...devices["Desktop Chrome"], channel: "chrome" } }],
  webServer: [
    {
      command: "pnpm --filter @spikeclip/api dev",
      env: { WORKER_CLASSES: "none" },
      url: `http://localhost:${API_PORT}/api/health`,
      reuseExistingServer: true,
      timeout: 240_000,
      stdout: "pipe",
      stderr: "pipe",
    },
    {
      // Use the production server for E2E: it exercises the real built
      // artifact and avoids the Turbopack dev font-manifest resolution issue
      // (next/font/google multi-font) that can block page compilation on a
      // fresh CI cache. CI builds the web app explicitly before this job;
      // locally, build first or run a server on :3000 (reuseExistingServer).
      command: "pnpm --filter @spikeclip/web start",
      url: baseURL,
      reuseExistingServer: true,
      timeout: 120_000,
      stdout: "ignore",
      stderr: "pipe",
    },
  ],
});
