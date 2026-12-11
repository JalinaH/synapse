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

test("pages send security headers and render without CSP violations", async ({ page }) => {
  const violations: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error" && /Content Security Policy/i.test(message.text())) {
      violations.push(message.text());
    }
  });

  for (const path of ["/", "/auth/login", "/auth/register"]) {
    const response = await page.goto(path);
    const headers = response?.headers() ?? {};
    const csp = headers["content-security-policy"] ?? "";
    expect(csp).toMatch(/script-src [^;]*'nonce-[^']+'/);
    expect(csp).toContain("frame-ancestors 'none'");
    expect(headers["x-frame-options"]).toBe("DENY");
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["x-powered-by"]).toBeUndefined();
    // The inline theme-init script ran, so it received the nonce.
    await expect(page.locator("html")).toHaveAttribute("data-theme", /light|dark/);
  }

  expect(violations).toEqual([]);
});

test("unknown pages return a 404 with the not-found page", async ({ page }) => {
  const response = await page.goto("/this-page-does-not-exist");
  expect(response?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
});
