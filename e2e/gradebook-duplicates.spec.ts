import { test, expect, type Page } from "@playwright/test";

/**
 * Gradebook duplicates cleanup.
 *
 * Runs only against a seeded demo school (E2E_ENABLED / nightly) that already
 * has at least one duplicate group; otherwise the test skips itself.
 */
const password = "admin123";

async function login(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel(/email/i).fill(email);
  await page.locator("#login-password").fill(password);
  await page.getByRole("button", { name: /sign in|log in|login/i }).click();
  await page.waitForURL(/\/(demo-school|super-admin)/, { timeout: 30_000 });
}

test.describe("gradebook duplicates", () => {
  test.skip(
    !process.env.E2E_ENABLED && process.env.CI !== "nightly",
    "Set E2E_ENABLED=1 (compose SPA on :8080) or run nightly workflow"
  );

  test("@tier2 school admin: delete a duplicate copy and restore it", async ({ page }) => {
    await login(page, "schooladmin@yoursms.com");
    await page.goto("/demo-school/grade-review?tab=duplicates");

    const duplicatesTab = page.getByRole("tab", { name: /duplicates/i });
    await expect(duplicatesTab).toBeVisible({ timeout: 20_000 });
    await expect(duplicatesTab).toHaveAttribute("aria-selected", "true");

    const empty = await page
      .getByText(/no duplicates found/i)
      .isVisible()
      .catch(() => false);
    test.skip(empty, "No duplicate gradebooks seeded");

    // Delete the first deletable copy.
    const deleteButton = page.getByRole("button", { name: /delete copy/i }).first();
    const canDelete = await deleteButton.isVisible().catch(() => false);
    test.skip(!canDelete, "No deletable duplicate copy seeded");
    await deleteButton.click();

    const deleteDialog = page.getByRole("dialog").first();
    await expect(deleteDialog).toBeVisible();
    const reason = deleteDialog.getByRole("textbox");
    await reason.fill("E2E: duplicate submission cleanup");
    await deleteDialog.getByRole("button", { name: /^delete copy$/i }).click();

    const restoreButton = page.getByRole("button", { name: /restore copy/i }).first();
    await expect(restoreButton).toBeVisible({ timeout: 20_000 });

    // Restore it again.
    await restoreButton.click();
    const restoreDialog = page.getByRole("dialog").first();
    await expect(restoreDialog).toBeVisible();
    await restoreDialog.getByRole("button", { name: /^restore copy$/i }).click();
    await expect(page.getByText(/restored \d+ marks/i).first()).toBeVisible({
      timeout: 20_000,
    });
  });
});
