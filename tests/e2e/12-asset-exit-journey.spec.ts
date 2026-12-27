/**
 * Journey: issue an asset to an employee, then take it back at exit. HR issues from the Assets
 * register, the employee sees it under "My assets", and the offboarding clearance checklist is
 * where HR confirms it came back.
 *
 * The screens run against mocked Supabase responses like the other UI specs. Issuing and returning
 * write through server functions and HR sign-in can require a second factor (TOTP), for which
 * there is no test fixture yet, so the full run is skipped unless the local stack is up
 * (docs/runbooks/local-e2e.md) and E2E_LOCAL_STACK=1 is set.
 */
import {
  authenticateAs,
  expect,
  mockServerFunctions,
  openScreen,
  test,
} from "../fixtures/playwright-fixtures";

test.describe("Asset journey: issue an asset, return it at exit", () => {
  test("step 1: HR opens the Assets register and can add an asset", async ({
    page,
  }) => {
    await authenticateAs(page, "hrAdmin");
    const screen = await openScreen(page, "/assets", "Assets");

    await expect(
      page.getByRole("button", { name: /add asset/i }),
    ).toBeVisible();
    screen.assertNoPageErrors();
  });

  test("step 2: the employee sees My assets on their profile", async ({
    page,
  }) => {
    await mockServerFunctions(page, {
      myProfile: {
        name: "Aarav Sharma",
        email: "aarav.employee@company.test",
        employee_code: "EMP-001",
        phone_number: null,
        join_date: "2024-01-15",
        exit_date: null,
        status: "active",
        active: true,
        team_name: "Engineering Alpha",
        reporting_manager: "Rajesh Iyer",
        skip_level_manager: null,
        hr_contact: "Kiran Deshmukh",
      },
      getMyAssets: [
        {
          id: "assignment-1",
          asset_id: "asset-1",
          asset_name: "ThinkPad T14",
          asset_tag: "LAP-001",
          employee_id: "emp-1",
          employee_name: "Aarav Sharma",
          assigned_on: "2024-01-15",
          returned_on: null,
          returned_condition: null,
          recovered_value: null,
          recovered_on: null,
          notes: null,
        },
      ],
    });
    await authenticateAs(page, "employee");
    await page.goto("/profile");
    await expect(
      page.getByRole("heading", { level: 2, name: "My assets" }),
    ).toBeVisible();
    await expect(page.getByText(/ThinkPad T14/)).toBeVisible();
  });

  test("full run: issue an asset, then clear it at exit", async ({ page }) => {
    test.skip(
      !process.env["E2E_LOCAL_STACK"],
      "writes through server functions and HR sign-in can need a TOTP code (no fixture exists); " +
        "run against the local stack with E2E_LOCAL_STACK=1",
    );

    await authenticateAs(page, "hrAdmin");
    await openScreen(page, "/assets", "Assets");
    await page
      .getByRole("button", { name: /assign/i })
      .first()
      .click();
    await page
      .getByRole("button", { name: /^assign/i })
      .last()
      .click();
    await page.goto("/employees/offboarding");
    await page
      .getByRole("button", { name: /clearance/i })
      .first()
      .click();
    await expect(
      page.getByRole("heading", { name: "Departmental Clearance Checklist" }),
    ).toBeVisible();
  });
});
