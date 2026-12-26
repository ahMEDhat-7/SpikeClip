import { test, expect } from "@playwright/test";

/**
 * B9 smoke — the public surface must render in a real browser.
 *
 * These are the cheapest possible canaries: if marketing pages or the login
 * form fail to hydrate, every deeper flow fails too.
 */

test("landing page renders its headline", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveTitle(/SpikeClip/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("actually rewatch");
  await expect(page.getByRole("link", { name: "Sign In" }).first()).toBeVisible();
});

test("login page renders the sign-in form and its provider options", async ({ page }) => {
  await page.goto("/login");
  await expect(page.getByRole("heading", { name: "Sign in to SpikeClip" })).toBeVisible();
  await expect(page.getByLabel("Email")).toBeVisible();
  await expect(page.getByLabel("Password", { exact: true })).toBeVisible();
  await expect(page.locator('form').getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Continue with Google" })).toBeVisible();
  // Sign-in is the default mode; sign-up is opt-in.
  await expect(page.getByLabel("Name")).toHaveCount(0);
});

test("static legal pages render", async ({ page }) => {
  for (const path of ["/terms", "/privacy", "/pricing"] as const) {
    await page.goto(path);
    await expect(page.locator("main, body").first()).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  }
});
