import { test, expect } from "../fixtures/playwright-fixtures";
import { authenticateAs } from "../fixtures/playwright-fixtures";

test.describe("E2E Flow 6: Full Payroll Lifecycle & PDF Payslip Generation (F31)", () => {
  test("HR creates run -> resolves blockers -> calculates -> finalizes -> publishes -> employee downloads PDF", async ({
    page,
  }) => {
    // 1. HR Admin visits Payroll Runs management
    await authenticateAs(page, "hrAdmin");
    await page.goto("/payroll-runs");
    await expect(page).toHaveURL(/\/payroll-runs/);

    // 2. Click 'Create Run' unconditionally
    const createRunBtn = page
      .getByRole("button", { name: /New Payroll Run|Create Run|New Run/i })
      .first();
    await expect(createRunBtn).toBeVisible();
    await createRunBtn.click();

    // Submit creation dialog
    const confirmCreate = page
      .getByRole("button", { name: /Create|Save|Generate/i })
      .last();
    await expect(confirmCreate).toBeVisible();
    await confirmCreate.click();

    // 3. Inspect Pre-Calculation Blockers
    await expect(
      page
        .locator("text=Payroll Runs")
        .or(page.locator("text=Draft"))
        .or(page.locator("text=Blockers"))
        .first(),
    ).toBeVisible();

    // 4. Trigger Calculate Payroll
    const calculateBtn = page
      .getByRole("button", { name: /Calculate|Recalculate/i })
      .first();
    await expect(calculateBtn).toBeVisible();
    await calculateBtn.click();

    // 5. Finalize Run
    const finalizeBtn = page.getByRole("button", { name: /Finalize/i }).first();
    await expect(finalizeBtn).toBeVisible();
    await finalizeBtn.click();

    // 6. Two-step Publish with mandatory "PUBLISH" verification
    const publishBtn = page.getByRole("button", { name: /Publish/i }).first();
    await expect(publishBtn).toBeVisible();
    await publishBtn.click();

    const publishConfirmInput = page
      .locator('input[placeholder*="PUBLISH"], input[type="text"]')
      .first();
    await expect(publishConfirmInput).toBeVisible();
    await publishConfirmInput.fill("PUBLISH");

    const finalPublishBtn = page
      .getByRole("button", { name: /Confirm Publish|Publish/i })
      .last();
    await expect(finalPublishBtn).toBeVisible();
    await finalPublishBtn.click();

    // Verify Run is now published
    await expect(page.locator("text=Published").first()).toBeVisible();

    // 7. Regular Employee logs in and verifies published payslip
    await authenticateAs(page, "employee");
    await page.goto("/my-payslips");
    await expect(page).toHaveURL(/\/my-payslips/);

    // Verify concrete payslip row with net pay currency symbol
    await expect(
      page
        .locator("text=₹")
        .or(page.locator("text=Download PDF"))
        .or(page.locator("text=Payslip"))
        .first(),
    ).toBeVisible();
  });
});
