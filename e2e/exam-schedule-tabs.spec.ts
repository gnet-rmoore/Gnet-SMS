import { test, expect, type Page } from "@playwright/test";

const password = "admin123";

async function login(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel(/email/i).fill(email);
  await page.locator("#login-password").fill(password);
  await page.getByRole("button", { name: /sign in|log in|login/i }).click();
  await page.waitForURL(/\/(demo-school|super-admin)/, { timeout: 30_000 });
}

test.describe("exam schedule modal tabs", () => {
  test.skip(
    !process.env.E2E_ENABLED && process.env.CI !== "nightly",
    "Set E2E_ENABLED=1 (compose SPA on :8080) or run nightly workflow"
  );

  test("@tier1 school admin: every schedule tab opens in the drawer", async ({ page }) => {
    await login(page, "schooladmin@yoursms.com");
    await page.goto("/demo-school/exams");

    const manage = page.getByRole("button", { name: /manage schedule/i }).first();
    await expect(manage).toBeVisible({ timeout: 20_000 });
    await manage.click();

    const tablist = page.getByRole("tablist");
    await expect(tablist).toBeVisible({ timeout: 20_000 });

    for (const name of [/details/i, /venues/i, /proctors/i, /auto-schedule/i, /seating & cards/i]) {
      const tab = page.getByRole("tab", { name });
      await expect(tab).toBeVisible();
      await tab.click();
      await expect(tab).toHaveAttribute("aria-selected", "true");
    }

    await page.getByRole("tab", { name: /venues/i }).click();
    await expect(page.getByText(/exam venues/i)).toBeVisible();

    await page.getByRole("tab", { name: /auto-schedule/i }).click();
    await expect(page.getByText(/find an available exam slot/i)).toBeVisible();

    await page.getByRole("tab", { name: /details/i }).click();
    await expect(page.locator("#sched-class")).toBeVisible();
  });
});
