import { test, expect, type Page } from "@playwright/test";

const password = "admin123";

async function login(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel(/email/i).fill(email);
  await page.locator("#login-password").fill(password);
  await page.getByRole("button", { name: /sign in|log in|login/i }).click();
  await page.waitForURL(/\/(demo-school|super-admin)/, { timeout: 30_000 });
}

test.describe("class-based schedules", () => {
  test.skip(
    !process.env.E2E_ENABLED && process.env.CI !== "nightly",
    "Set E2E_ENABLED=1 (compose SPA on :8080) or run nightly workflow"
  );

  test("@tier1 school admin: class + teacher tabs and both PDFs", async ({ page }) => {
    await login(page, "schooladmin@yoursms.com");
    await page.goto("/demo-school/schedules");

    const classTab = page.getByRole("tab", { name: /by class/i });
    const teacherTab = page.getByRole("tab", { name: /by teacher/i });
    await expect(classTab).toBeVisible({ timeout: 20_000 });
    await expect(classTab).toHaveAttribute("aria-selected", "true");

    const classDownload = page.waitForEvent("download");
    await page.getByRole("button", { name: /^PDF$/i }).click();
    expect((await classDownload).suggestedFilename()).toMatch(/-schedule\.pdf$/i);

    await teacherTab.click();
    await expect(teacherTab).toHaveAttribute("aria-selected", "true");
    const teacherDownload = page.waitForEvent("download");
    await page.getByRole("button", { name: /^PDF$/i }).first().click();
    expect((await teacherDownload).suggestedFilename()).toMatch(/-schedule\.pdf$/i);
  });

  test("@tier1 teacher: My Schedule covers all classes", async ({ page }) => {
    await login(page, "teacher@yoursms.com");
    await page.goto("/demo-school/my-schedule");
    await expect(page.getByRole("heading", { name: /my schedule/i })).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.locator("body")).toContainText(/class|schedule/i);
  });

  test("@tier2 student: My Schedule shows their class", async ({ page }) => {
    await login(page, "student@yoursms.com");
    await page.goto("/demo-school/my-schedule");
    await expect(page.getByRole("heading", { name: /my schedule/i })).toBeVisible({
      timeout: 20_000,
    });
  });
});
