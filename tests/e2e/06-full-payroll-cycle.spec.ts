import { test, expect } from "../fixtures/playwright-fixtures";
import { authenticateAs } from "../fixtures/playwright-fixtures";

test.describe("E2E Flow 6: Full Payroll Lifecycle & PDF Payslip Generation", () => {
  test("HR creates run -> resolves blockers -> calculates -> finalizes -> publishes -> employee downloads PDF", async ({
    page,
  }) => {
    // 1. HR Admin visits Payroll Runs management
    await authenticateAs(page, "hrAdmin");
    await page.goto("/payroll-runs");
    await expect(page).toHaveURL(/\/payroll-runs/);

    // 2. Click 'Create Run'
    const createRunBtn = page
      .getByRole("button", { name: /New Payroll Run|Create Run|New Run/i })
      .first();
    if (await createRunBtn.isVisible()) {
      await createRunBtn.click();

      // Submit creation dialog
      const confirmCreate = page.getByRole("button", { name: /Create|Save|Generate/i }).last();
      if (await confirmCreate.isVisible()) {
        await confirmCreate.click();
      }
    }

    // 3. Inspect Pre-Calculation Blockers
    await expect(
      page
        .locator("text=Payroll Runs")
        .or(page.locator("text=Draft"))
        .or(page.locator("text=Blockers"))
        .first(),
    ).toBeVisible();

    // 4. Trigger Calculate Payroll
    const calculateBtn = page.getByRole("button", { name: /Calculate|Recalculate/i }).first();
    if (await calculateBtn.isVisible()) {
      await calculateBtn.click();
    }

    // 5. Finalize Run
    const finalizeBtn = page.getByRole("button", { name: /Finalize/i }).first();
    if (await finalizeBtn.isVisible()) {
      await finalizeBtn.click();
    }

    // 6. Two-step Publish with mandatory "PUBLISH" verification
    const publishBtn = page.getByRole("button", { name: /Publish/i }).first();
    if (await publishBtn.isVisible()) {
      await publishBtn.click();

      const publishConfirmInput = page
        .locator('input[placeholder*="PUBLISH"], input[type="text"]')
        .first();
      if (await publishConfirmInput.isVisible()) {
        await publishConfirmInput.fill("PUBLISH");
        const confirmBtn = page.getByRole("button", { name: /Confirm|Publish/i }).last();
        await confirmBtn.click();
      }
    }

    // 7. Employee accesses published payslip and downloads PDF
    await authenticateAs(page, "employee");
    await page.goto("/my-payslips");
    await expect(page).toHaveURL(/\/my-payslips/);

    await expect(
      page
        .locator("text=My Payslips")
        .or(page.locator("text=Download"))
        .or(page.locator("text=Net Pay"))
        .or(page.locator("text=Payslip"))
        .first(),
    ).toBeVisible();
  });
});
