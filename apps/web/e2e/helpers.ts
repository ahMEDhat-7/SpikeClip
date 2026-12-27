import type { Page } from "@playwright/test";

/**
 * Shared helpers for the B9 browser tests.
 *
 * Accounts are created through the real sign-up form (not by inserting rows),
 * so every test exercises the same Better Auth cookie flow a browser uses —
 * the session is issued by the app, never forged by the test.
 */

/** Must satisfy `emailAndPassword.minPasswordLength` in better-auth.config.ts. */
export const TEST_PASSWORD = "ui-e2e-password-1";

/** Unique per call so repeated runs never collide on an existing account. */
export function uniqueEmail(tag: string): string {
  const stamp = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
  return `ui-${tag}-${stamp}@example.test`;
}

/** Switch the login form to sign-up mode when it is not already there. */
export async function showSignUpForm(page: Page): Promise<void> {
  // The login form sits behind a Suspense boundary driven by useSearchParams(),
  // so it only exists once the client has hydrated — wait for it rather than
  // probing, otherwise a pre-hydration probe reports "not visible" and the
  // form is silently left in sign-in mode.
  await page.getByLabel("Email").waitFor({ state: "visible" });
  const nameField = page.getByLabel("Name");
  if (!(await nameField.isVisible().catch(() => false))) {
    // Mode switch is a SegmentedControl (radio semantics); select the
    // "Create account" segment rather than the in-form submit button.
    await page.getByRole("radio", { name: "Create account", exact: true }).first().click();
  }
  await nameField.waitFor({ state: "visible" });
}

/** Fill and submit the sign-up form, then wait until the login page is left. */
export async function signUp(
  page: Page,
  options: { email: string; name: string },
): Promise<void> {
  await showSignUpForm(page);
  await page.getByLabel("Name").fill(options.name);
  await page.getByLabel("Email").fill(options.email);
  await page.getByLabel("Password", { exact: true }).fill(TEST_PASSWORD);
  const submit = page.locator("form").getByRole("button", { name: "Create account", exact: true });
  await submit.click();
  // Wait for the auth response, then for the client-side redirect that follows
  // a successful sign-up (refreshUser + router.push). Falling back to a URL
  // assertion alone is flaky when the API is warm-starting.
  await page.waitForResponse(
    (r) => r.url().includes("/api/auth/") && r.request().method() === "POST",
    { timeout: 30_000 },
  ).catch(() => null);
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 30_000 });
}

/** Sign out through the header user menu (the only sign-out affordance). */
export async function signOut(page: Page): Promise<void> {
  await page.getByRole("button", { name: "User menu" }).click();
  await page.getByRole("menuitem", { name: "Sign Out" }).click();
  await page.waitForURL((url) => url.pathname.startsWith("/login"));
}
