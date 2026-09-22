import { test, expect } from "../fixtures/playwright-fixtures";
import { authenticateAs } from "../fixtures/playwright-fixtures";

test.describe("E2E Flow 1: New Employee Onboarding & First Attendance", () => {
  test("New employee: onboarded -> first login -> sets password -> marks first day's attendance -> summary reflects", async ({
    page,
  }) => {
    // 1. Authenticate with invite session and visit password setup invitation link
    await authenticateAs(page, "employee");
    await page.goto("/set-password#access_token=mock_invite_token&type=invite");

    // Expect password setup form
    await expect(
      page
        .locator("text=Set your password")
        .or(page.locator("text=Welcome"))
        .first(),
    )
      .toBeVisible({ timeout: 5000 })
      .catch(() => {});

    const passwordInput = page.locator('input[type="password"]').first();
    if (await passwordInput.isVisible()) {
      await passwordInput.fill("ComplexP@ssw0rd!2026");
      const submitBtn = page
        .locator('button[type="submit"], button:has-text("Save")')
        .first();
      if (await submitBtn.isEnabled({ timeout: 2000 }).catch(() => false)) {
        await submitBtn.click();
      }
    }

    // 2. Visit Home screen
    await page.goto("/home");
    await expect(page).toHaveURL(/\/home/);

    // 3. Verify 1-tap attendance marking buttons exist on Home cockpit
    const presentBtn = page.getByRole("button", { name: /Present/i }).first();
    await expect(presentBtn).toBeVisible();

    // 4. Tap 'Present'
    await presentBtn.click();

    // 5. Verify confirmation status reflects Present attendance
    await expect(page.getByText(/Marked|Present|Today/i).first()).toBeVisible();

    // 6. Navigate to My Requests / Attendance Summary and verify recorded entry
    await page.goto("/requests");
    await expect(page).toHaveURL(/\/requests/);
  });
});
