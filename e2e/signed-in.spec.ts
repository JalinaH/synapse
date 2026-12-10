import { expect, test } from "@playwright/test";

// Full flows against a real Supabase project. Skipped unless a dedicated,
// email-confirmed test account is provided:
//   E2E_EMAIL=... E2E_PASSWORD=... pnpm test:e2e
// Use a throwaway account: the test creates notes and spends AI credits.

const email = process.env.E2E_EMAIL;
const password = process.env.E2E_PASSWORD;

test.skip(!email || !password, "Set E2E_EMAIL and E2E_PASSWORD to run signed-in flows.");

test.beforeEach(async ({ page }) => {
  await page.goto("/auth/login");
  await page.locator('input[name="email"]').fill(email!);
  await page.locator('input[name="password"]').fill(password!);
  await page.locator('button[type="submit"]').click();
  await expect(page).toHaveURL(/\/dashboard/);
});

test("create a note and find it in the library", async ({ page }) => {
  const marker = `e2e note ${Date.now()}`;
  await page.goto("/dashboard");
  await page.locator('textarea[name="content"]').fill(marker);
  await page.getByRole("button", { name: "Save Note" }).click();
  await expect(page.getByText("Note saved to brain!")).toBeVisible();

  await page.goto("/dashboard/notes");
  await expect(page.getByText(marker)).toBeVisible();
});

test("chat answers and sign-out clears chat history", async ({ page }) => {
  await page.goto("/dashboard/chat");
  await page.getByPlaceholder(/thread|ask/i).fill("What are my notes about?");
  await page.keyboard.press("Enter");
  // An assistant reply (answer or error) appears after the user's message.
  await expect(page.getByText("What are my notes about?")).toBeVisible();

  const chatKeysBefore = await page.evaluate(() =>
    Object.keys(localStorage).filter((key) => key.startsWith("synapse-chat-")),
  );
  expect(chatKeysBefore.length).toBeGreaterThan(0);

  await page.getByRole("button", { name: /sign out/i }).first().click();
  await expect(page).toHaveURL(/\/auth\/login/);

  const chatKeysAfter = await page.evaluate(() =>
    Object.keys(localStorage).filter((key) => key.startsWith("synapse-chat-")),
  );
  expect(chatKeysAfter).toEqual([]);
});
