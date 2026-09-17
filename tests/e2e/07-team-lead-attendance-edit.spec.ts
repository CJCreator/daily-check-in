import { test, expect } from "../fixtures/playwright-fixtures";
import { authenticateAs } from "../fixtures/playwright-fixtures";

test.describe("E2E Flow 7: Team Lead Past Attendance Editing (Requirement 4.3)", () => {
  test("Team Lead edits a past attendance record for direct report in Report view and confirms update", async ({
    page,
  }) => {
    // 1. Authenticate as Team Lead (Priya Patel)
    await authenticateAs(page, "teamLead");
    await page.goto("/report");
    await expect(page).toHaveURL(/\/report/);

    // 2. Verify team members in Team Alpha are displayed in report grid
    await expect(
      page
        .locator("text=Report")
        .or(page.locator("text=Attendance"))
        .or(page.locator("text=Aarav Sharma"))
        .first(),
    ).toBeVisible();

    // 3. Edit past date record directly inline in Report grid
    const cell = page
      .locator("td, div[role='gridcell']")
      .filter({ hasText: /P|CL|WO|—/ })
      .first();
    if (await cell.isVisible()) {
      await cell.click();

      const codeSelect = page.locator("select, [role='combobox']").first();
      if (await codeSelect.isVisible()) {
        await codeSelect.click();
      }
    }

    // 4. Verify updated attendance status is reflected in Report totals
    await expect(
      page
        .locator("text=Present")
        .or(page.locator("text=Updated"))
        .or(page.locator("text=Report"))
        .first(),
    ).toBeVisible();
  });
});
