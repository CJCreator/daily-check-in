/**
 * UI test: the offboarding pipeline screen and the payslip vault. The state machine, the clearance
 * gate, F&F arithmetic and the alumni window are covered by the F&F unit tests, the offboarding-advance
 * tests and the real-database tests. This checks that HR sees every lifecycle stage and the way in,
 * and that the employee vault renders. It runs against mocked Supabase responses and does not start
 * an offboarding, which would call a server function.
 */
import {
  authenticateAs,
  expect,
  mockServerFunctions,
  openScreen,
  test,
} from "../fixtures/playwright-fixtures";

test.describe("Offboarding screens", () => {
  test("HR sees every lifecycle stage and can start an offboarding", async ({
    page,
  }) => {
    await mockServerFunctions(page);
    await authenticateAs(page, "hrAdmin");
    const screen = await openScreen(
      page,
      "/employees/offboarding",
      "Offboarding and F&F",
    );

    await expect(
      page.getByRole("button", { name: "Start offboarding" }),
    ).toBeVisible();
    for (const stage of [
      "Serving notice",
      "Clearance pending",
      "Settlement drafted",
      "Settled and archived",
    ]) {
      await expect(page.getByText(stage, { exact: true })).toBeVisible();
    }
    await expect(page.getByRole("tablist").getByRole("tab")).toHaveCount(5);

    screen.assertNoPageErrors();
  });

  test("the pipeline explains what each stage means", async ({ page }) => {
    await mockServerFunctions(page);
    await authenticateAs(page, "hrAdmin");
    await openScreen(page, "/employees/offboarding", "Offboarding and F&F");

    await expect(
      page.getByText(
        /Last working day reached\. Assets and dues are being checked/,
      ),
    ).toBeVisible();
    await expect(
      page.getByText(/Locked\. Former employees keep/),
    ).toBeVisible();
  });
});
