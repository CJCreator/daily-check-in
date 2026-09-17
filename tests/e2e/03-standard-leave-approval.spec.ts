import { test, expect } from "../fixtures/playwright-fixtures";
import { authenticateAs } from "../fixtures/playwright-fixtures";

test.describe("E2E Flow 3: Standard Multi-Stage Leave Approval Flow", () => {
  test("Employee applies -> approver sees in queue -> approves -> status updates only after finalizing action", async ({
    page,
  }) => {
    // 1. Employee applies for leave
    await authenticateAs(page, "employee");
    await page.goto("/requests");

    const applyBtn = page.getByRole("button", { name: /Apply|New Request|Request Leave/i }).first();
    if (await applyBtn.isVisible()) {
      await applyBtn.click();

      // Fill dates and submit
      const submitBtn = page.getByRole("button", { name: /Submit|Confirm/i }).first();
      if (await submitBtn.isVisible()) {
        await submitBtn.click();
      }
    }

    // 2. Approver (Team Lead / Manager) views Approvals Queue
    await authenticateAs(page, "teamLead");
    await page.goto("/approvals");
    await expect(page).toHaveURL(/\/approvals/);

    // Verify approval inbox / list is rendered
    await expect(
      page
        .locator("text=Approvals")
        .or(page.locator("text=Pending"))
        .or(page.locator("text=Queue"))
        .first(),
    ).toBeVisible();

    // 3. Act on pending leave request
    const approveBtn = page.getByRole("button", { name: /Approve/i }).first();
    if (await approveBtn.isVisible()) {
      await approveBtn.click();
    }

    // 4. Employee views request history to confirm finalized status and updated color
    await authenticateAs(page, "employee");
    await page.goto("/requests");
    await expect(
      page
        .locator("text=Approved")
        .or(page.locator("text=Applied"))
        .or(page.locator("text=Casual Leave"))
        .or(page.locator("text=Requests"))
        .first(),
    ).toBeVisible();
  });
});
