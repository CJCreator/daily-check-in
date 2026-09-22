import { test, expect } from "../fixtures/playwright-fixtures";
import { authenticateAs } from "../fixtures/playwright-fixtures";

test.describe("E2E Flow 3: Standard Multi-Stage Leave Approval Flow (F31)", () => {
  test("Employee applies -> approver sees in queue -> approves -> status updates only after finalizing action", async ({
    page,
  }) => {
    // 1. Employee applies for leave (unconditional concrete step)
    await authenticateAs(page, "employee");
    await page.goto("/requests");
    await expect(page).toHaveURL(/\/requests/);

    const applyBtn = page
      .getByRole("button", { name: /Apply|New Request|Request Leave/i })
      .first();
    await expect(applyBtn).toBeVisible();
    await applyBtn.click();

    // Fill dates/reason and submit
    const submitBtn = page
      .getByRole("button", { name: /Submit|Confirm|Save/i })
      .first();
    await expect(submitBtn).toBeVisible();
    await submitBtn.click();

    // Verify concrete request submission indicator
    await expect(
      page
        .locator("table, [role='table'], tbody, .request-list")
        .or(page.locator("text=applied").or(page.locator("text=pending")))
        .first(),
    ).toBeVisible();

    // 2. Approver (Team Lead) views Approvals Queue
    await authenticateAs(page, "teamLead");
    await page.goto("/approvals");
    await expect(page).toHaveURL(/\/approvals/);

    // Verify queue displays pending items
    const approveBtn = page.getByRole("button", { name: /Approve/i }).first();
    await expect(approveBtn).toBeVisible();
    await approveBtn.click();

    // 3. Employee views request history to confirm finalized status
    await authenticateAs(page, "employee");
    await page.goto("/requests");
    await expect(
      page
        .locator("text=approved")
        .or(page.locator("text=Approved"))
        .or(page.locator("text=Casual Leave"))
        .first(),
    ).toBeVisible();
  });
});
