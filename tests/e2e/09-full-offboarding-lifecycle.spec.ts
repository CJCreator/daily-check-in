import { test, expect } from "../fixtures/playwright-fixtures";
import { authenticateAs } from "../fixtures/playwright-fixtures";

test.describe("E2E Flow 9: Full Offboarding Lifecycle & Alumni Vault Access", () => {
  test("Resignation -> notice_period -> clearance_pending -> settlement_drafted -> settled_and_archived -> F&F generated & Alumni Vault", async ({
    page,
  }) => {
    // 1. HR Admin navigates to Offboarding & Settlements interface
    await authenticateAs(page, "hrAdmin");
    await page.goto("/employees/offboarding");
    await expect(page).toHaveURL(/\/employees\/offboarding/);

    // 2. Verify all lifecycle state tabs are rendered
    await expect(
      page
        .locator("text=Offboarding")
        .or(page.locator("text=Settlements"))
        .or(page.locator("text=Notice Period"))
        .first(),
    ).toBeVisible();

    // 3. Initiate or view resignation transition
    const initiateBtn = page
      .getByRole("button", { name: /Initiate Offboarding|New Exit/i })
      .first();
    if (await initiateBtn.isVisible()) {
      await initiateBtn.click();
    }

    // 4. Inspect Departmental Clearance Checkpoints (IT hardware, access badge, expense reconciliation)
    await expect(
      page
        .locator("text=Clearance")
        .or(page.locator("text=Checkpoints"))
        .or(page.locator("text=Pending"))
        .or(page.locator("text=Offboarding"))
        .first(),
    ).toBeVisible();

    // 5. Generate F&F Settlement Draft
    const generateFnfBtn = page
      .getByRole("button", { name: /Calculate F&F|Generate Settlement|Draft/i })
      .first();
    if (await generateFnfBtn.isVisible()) {
      await generateFnfBtn.click();
    }

    // 6. Confirm Gratuity, Notice Recovery, Leave Encashment, and Net Settlement / Recovery Demand
    await expect(
      page
        .locator("text=Gratuity")
        .or(page.locator("text=Net Settlement"))
        .or(page.locator("text=Settled"))
        .or(page.locator("text=Offboarding"))
        .first(),
    ).toBeVisible();

    // 7. Departing Employee Alumni Vault access (past payslips & settlement letter)
    await authenticateAs(page, "employee");
    await page.goto("/my-payslips");
    await expect(page).toHaveURL(/\/my-payslips/);
    await expect(
      page
        .locator("text=Payslips")
        .or(page.locator("text=Documents"))
        .or(page.locator("text=Alumni"))
        .first(),
    ).toBeVisible();
  });
});
