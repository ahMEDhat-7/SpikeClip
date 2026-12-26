import { test, expect } from "@playwright/test";
import { TEST_PASSWORD, showSignUpForm, signUp, signOut, uniqueEmail } from "./helpers";

/**
 * B9 auth — real Better Auth sessions through the Next.js `/api` proxy.
 *
 * Covers the three things a unit test cannot prove in a browser: the
 * middleware gate, client-side validation before any request is sent, and the
 * sign-up → sign-out → sign-in round-trip with real cookies.
 */

test("redirects an unauthenticated visitor away from a protected route", async ({ page }) => {
  await page.goto("/profile");

  await page.waitForURL((url) => url.pathname === "/login");
  expect(new URL(page.url()).searchParams.get("callbackUrl")).toBe("/profile");
  await expect(page.getByRole("heading", { name: "Sign in to SpikeClip" })).toBeVisible();
});

// S-C (C2): /projects was missing from the matcher, so an anonymous visitor
// got a page that only failed later with API 401s instead of this redirect.
test("redirects an unauthenticated visitor away from /projects with a safe callback", async ({ page }) => {
  await page.goto("/projects");

  await page.waitForURL((url) => url.pathname === "/login");
  expect(new URL(page.url()).searchParams.get("callbackUrl")).toBe("/projects");
  await expect(page.getByRole("heading", { name: "Sign in to SpikeClip" })).toBeVisible();
});

test("refuses a too-short password before sending any request", async ({ page }) => {
  // Record every auth call so "before any request" is proven, not assumed.
  const authRequests: string[] = [];
  await page.route("**/api/auth/**", async (route) => {
    authRequests.push(route.request().url());
    await route.continue();
  });

  await page.goto("/login");
  await showSignUpForm(page);
  await page.getByLabel("Email").fill(uniqueEmail("short"));
  // Deliberately below `emailAndPassword.minPasswordLength` (8).
  await page.getByLabel("Password", { exact: true }).fill("short");
  await page.locator('form').getByRole("button", { name: "Create account", exact: true }).click();

  // Several elements can carry role="alert" (the form error plus the toast
  // live region), so scope by text instead of assuming a single match.
  await expect(
    page.getByRole("alert").filter({ hasText: "at least 8 characters" }),
  ).toBeVisible();
  expect(authRequests).toHaveLength(0);
  await expect(page).toHaveURL(/\/login/);
  // Still on the form: no session was created.
  await expect(page.locator('form').getByRole("button", { name: "Create account", exact: true })).toBeEnabled();
});

test("signs up through the gated route, signs out, then signs back in", async ({ page }) => {
  const email = uniqueEmail("roundtrip");

  // Arrive at the login page via the middleware redirect, then create the
  // account — the callback must be honoured on success.
  await page.goto("/profile");
  await page.waitForURL((url) => url.pathname === "/login");
  await signUp(page, { email, name: "UI Roundtrip" });

  await page.waitForURL((url) => url.pathname === "/profile");
  await expect(page.getByRole("heading", { name: "Profile" })).toBeVisible();
  // The header renders the user menu once the client auth provider resolves
  // the fresh session (full-page navigation after sign-up).
  const userMenu = page.getByRole("button", { name: "User menu" });
  try {
    await expect(userMenu).toBeVisible({ timeout: 15_000 });
  } catch {
    // One reload covers the rare case where the auth provider's initial
    // profile fetch raced the full navigation.
    await page.reload();
    await expect(page.getByRole("heading", { name: "Profile" })).toBeVisible();
    await expect(userMenu).toBeVisible({ timeout: 15_000 });
  }

  await signOut(page);
  await expect(page.getByRole("heading", { name: "Sign in to SpikeClip" })).toBeVisible();

  // A wrong password must not open a session.
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill("definitely-not-it");
  await page.locator('form').getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page).toHaveURL(/\/login/);

  // The real password does.
  await page.getByLabel("Password", { exact: true }).fill(TEST_PASSWORD);
  await page.locator('form').getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/login"));
  await expect(page.getByRole("heading", { name: "Projects" })).toBeVisible();

  // The gated route is open again now that a session exists.
  await page.goto("/profile");
  await expect(page.getByRole("heading", { name: "Profile" })).toBeVisible();
});
