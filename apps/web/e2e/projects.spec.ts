import { test, expect } from "@playwright/test";
import { signUp, uniqueEmail } from "./helpers";

/**
 * B9 projects — the first real user journey: sign up, create a project, land
 * on it, find it again in the list, reopen it. Every request goes through the
 * Next.js `/api` proxy to a live API and Postgres.
 */

test("creates a project, lands on it, and can find it again", async ({ page }) => {
  const projectName = `UI Project ${Date.now().toString(36)}`;

  await page.goto("/login");
  await signUp(page, { email: uniqueEmail("project"), name: "UI Project Owner" });

  await page.waitForURL((url) => url.pathname === "/projects");
  await expect(page.getByRole("heading", { name: "Projects" })).toBeVisible();
  await expect(page.getByText("No projects yet")).toBeVisible();

  await page.getByRole("button", { name: "New Project" }).click();
  await page.getByPlaceholder("Project name").fill(projectName);
  await page.getByRole("button", { name: "Create", exact: true }).click();

  await page.waitForURL((url) => /^\/projects\/[0-9a-f-]{36}$/.test(url.pathname));
  await expect(page.getByRole("heading", { name: projectName })).toBeVisible();

  // The project is persisted: a fresh navigation to the list shows it.
  await page.goto("/projects");
  await expect(page.getByRole("heading", { name: projectName, level: 3 })).toBeVisible();
  await expect(page.getByText("No projects yet")).toHaveCount(0);

  // Reopening it returns to the same project.
  await page.getByRole("heading", { name: projectName, level: 3 }).click();
  await page.waitForURL((url) => /^\/projects\/[0-9a-f-]{36}$/.test(url.pathname));
  await expect(page.getByRole("heading", { name: projectName, level: 1 })).toBeVisible();
});

test("cancelling the create dialog leaves the list untouched", async ({ page }) => {
  await page.goto("/login");
  await signUp(page, { email: uniqueEmail("cancel"), name: "UI Cancel Owner" });

  await page.waitForURL((url) => url.pathname === "/projects");
  await page.getByRole("button", { name: "New Project" }).click();
  await page.getByPlaceholder("Project name").fill("Never created");
  await page.getByRole("button", { name: "Cancel" }).click();

  await expect(page.getByText("No projects yet")).toBeVisible();
  await expect(page.getByPlaceholder("Project name")).toHaveCount(0);
});
