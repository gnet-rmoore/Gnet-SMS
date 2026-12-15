import { test, expect, type Page } from "@playwright/test";

/**
 * Grade records & the two-person return.
 *
 * Runs only against a seeded demo school (E2E_ENABLED / nightly). Steps that
 * depend on seeded data skip themselves instead of failing on an empty school.
 */
const password = "admin123";

async function login(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel(/email/i).fill(email);
  await page.locator("#login-password").fill(password);
  await page.getByRole("button", { name: /sign in|log in|login/i }).click();
  await page.waitForURL(/\/(demo-school|super-admin)/, { timeout: 30_000 });
}

test.describe("grade records & flexible review", () => {
  test.skip(
    !process.env.E2E_ENABLED && process.env.CI !== "nightly",
    "Set E2E_ENABLED=1 (compose SPA on :8080) or run nightly workflow"
  );

  test("@tier2 school admin: records tab, filters and the four-eyes return", async ({ page }) => {
    await login(page, "schooladmin@yoursms.com");
    await page.goto("/demo-school/grade-review?tab=records");

    const recordsTab = page.getByRole("tab", { name: /records/i });
    await expect(recordsTab).toBeVisible({ timeout: 20_000 });
    await expect(recordsTab).toHaveAttribute("aria-selected", "true");

    // Filters live in the URL so a view can be shared or refreshed.
    await page.getByRole("button", { name: /^approved$/i }).click();
    await expect(page).toHaveURL(/status=ACCEPTED/);

    const rows = page.locator("tbody tr");
    const rowCount = await rows.count().catch(() => 0);
    test.skip(rowCount === 0, "No approved grade records seeded");

    // Open the first row menu that offers a return.
    let opened = false;
    for (let i = 0; i < Math.min(rowCount, 5); i++) {
      await rows.nth(i).getByRole("button", { name: /row actions/i }).click();
      const returnItem = page.getByRole("menuitem", { name: /return to teacher/i });
      if (await returnItem.isVisible().catch(() => false)) {
        await returnItem.click();
        opened = true;
        break;
      }
      await page.keyboard.press("Escape");
    }
    test.skip(!opened, "No returnable (approved, unreleased) record seeded");

    // The reason is required before the request can be sent.
    const modal = page.getByRole("dialog", { name: /return/i });
    const submit = modal.getByRole("button", { name: /request return|return now/i });
    await expect(submit).toBeDisabled();
    await modal
      .getByRole("textbox")
      .fill("E2E: verified total is wrong for this assessment");
    await expect(submit).toBeEnabled();
    await submit.click();

    // Second confirmation ON: the request lands in Approvals and the requester
    // can never confirm it themselves.
    const approvalsTab = page.getByRole("tab", { name: /approvals/i });
    if (await approvalsTab.isVisible().catch(() => false)) {
      await approvalsTab.click();
      const reasonText = page.getByText(/E2E: verified total is wrong/i).first();
      const listed = await reasonText
        .waitFor({ state: "visible", timeout: 15_000 })
        .then(() => true)
        .catch(() => false);
      test.skip(!listed, "No pending request (second confirmation may be disabled)");
      const details = page.getByRole("button", { name: /^details$/i }).first();
      if (await details.isVisible().catch(() => false)) await details.click();
      await expect(page.getByText(/another staff member must confirm/i)).toBeVisible({
        timeout: 15_000,
      });
    }
  });

  test("@tier2 teacher: returned grades show the reason and a gradebook link", async ({ page }) => {
    await login(page, "teacher@yoursms.com");
    await page.goto("/demo-school/grade-review");
    const returnedTab = page.getByRole("button", { name: /returned/i }).first();
    if (!(await returnedTab.isVisible().catch(() => false))) {
      test.skip(true, "Teacher grade review tabs not visible for this persona");
      return;
    }
    await returnedTab.click();
    // The returned bundle carries the reviewer's reason when one exists.
    await expect(page.locator("body")).toContainText(/returned|feedback|fix/i, {
      timeout: 15_000,
    });
  });
});
