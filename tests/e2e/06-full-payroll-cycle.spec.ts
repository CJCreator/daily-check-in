/**
 * UI test: the payroll cockpit. Calculation, blockers, finalisation, publication and the immutability
 * rules are server and database behaviour (payroll unit and property tests, the real-database
 * integrity tests); this checks the HR screen and its controls. It renders against mocked Supabase
 * responses and does not create a run, which would call a server function.
 */
import {
  authenticateAs,
  expect,
  openScreen,
  test,
} from "../fixtures/playwright-fixtures";

test.describe("HR: payroll runs", () => {
  test("shows the period and scope pickers, the create action and the run history", async ({
    page,
  }) => {
    await authenticateAs(page, "hrAdmin");
    const screen = await openScreen(page, "/payroll-runs", "Payroll Runs");

    await expect(page.getByRole("textbox", { name: "Period" })).toBeVisible();
    const scope = page.getByRole("combobox", { name: "Scope" });
    await expect(scope).toBeVisible();
    await expect(
      scope.getByRole("option", { name: "All employees" }),
    ).toHaveCount(1);
    await expect(
      page.getByRole("button", { name: "Create draft run" }),
    ).toBeVisible();

    await expect(
      page.getByRole("heading", { level: 2, name: "History" }),
    ).toBeVisible();
    await expect(page.getByText("No payroll runs recorded yet.")).toBeVisible();

    screen.assertNoPageErrors();
  });

  test("an employee sees their payslips screen, empty until a run is published", async ({
    page,
  }) => {
    await authenticateAs(page, "employee");
    const screen = await openScreen(page, "/my-payslips", "My Payslips");

    await expect(
      page.getByText(/No published payslips available yet/),
    ).toBeVisible();

    screen.assertNoPageErrors();
  });
});
