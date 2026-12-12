import { test, expect } from "@playwright/test";

/**
 * Student Documents smoke. Skips unless E2E_ENABLED=1 (or CI=nightly).
 */
test.describe("student documents", () => {
  test.skip(
    !process.env.E2E_ENABLED && process.env.CI !== "nightly",
    "Set E2E_ENABLED=1 (compose SPA on :8080) or run nightly workflow"
  );

  test("school admin opens the class bundle workspace", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/login");
    await page.getByLabel(/email/i).fill("schooladmin@yoursms.com");
    await page.locator("#login-password").fill("admin123");
    await page.getByRole("button", { name: /sign in|log in|connexion/i }).click();
    await page.waitForURL(/\/[^/]+\/(dashboard)?/, { timeout: 20_000 });

    const slug = new URL(page.url()).pathname.split("/").filter(Boolean)[0];
    await page.goto(`/${slug}/student-documents`);

    await expect(
      page.getByRole("heading", { name: /student documents/i })
    ).toBeVisible();
    await expect(page.getByText(/generate class zip/i)).toBeVisible();
    await expect(page.getByText(/bundle preview/i)).toBeVisible();
  });
});
