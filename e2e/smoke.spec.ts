import { expect, test } from "@playwright/test";

// Runs without any credentials: checks public pages and the auth guard.

test("landing page renders", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toContainText(
    "Keep every idea alive.",
  );
});

test("login page shows the sign-in form", async ({ page }) => {
  await page.goto("/auth/login");
  await expect(page.locator('input[name="email"]')).toBeVisible();
  await expect(page.locator('input[name="password"]')).toBeVisible();
  await expect(page.locator('button[type="submit"]')).toBeVisible();
});

test("dashboard redirects signed-out visitors to the landing page", async ({ page }) => {
  await page.goto("/dashboard/notes");
  await expect(page).toHaveURL(/\/$/);
});

test("auth callback ignores off-site redirect targets", async ({ request }) => {
  const response = await request.get("/auth/callback?next=@evil.example", {
    maxRedirects: 0,
  });
  expect(response.status()).toBeGreaterThanOrEqual(300);
  expect(response.status()).toBeLessThan(400);
  const location = response.headers()["location"] || "";
  expect(new URL(location, "http://localhost").hostname).not.toBe("evil.example");
});
