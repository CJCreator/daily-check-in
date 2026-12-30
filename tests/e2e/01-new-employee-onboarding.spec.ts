/**
 * UI test: the employee's first screens.
 *
 * Every call to Supabase is answered by tests/fixtures/playwright-fixtures.ts, not a real backend, so
 * these tests prove that the screens render, show the right controls for the role and stay free of
 * page errors. They do not prove business behaviour (punching in, leave logic): that is covered by
 * the unit, integration and real-database suites. Nothing here clicks a control that would call a
 * server function.
 */
import {
  authenticateAs,
  expect,
  openScreen,
  test,
} from "../fixtures/playwright-fixtures";

test.describe("Employee: home and requests", () => {
  test("home shows the punch controls and the last 10 days", async ({
    page,
  }) => {
    await authenticateAs(page, "employee");
    const screen = await openScreen(page, "/home", "Home");

    await expect(
      page.getByRole("button", { name: /Check in \(Office\)/ }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: /Check in \(WFH\)/ }),
    ).toBeVisible();
    await expect(page.getByText("Last 10 days")).toBeVisible();

    screen.assertNoPageErrors();
  });

  test("the home shortcut to request history opens Requests", async ({
    page,
  }) => {
    await authenticateAs(page, "employee");
    await openScreen(page, "/home", "Home");

    await page.getByRole("link", { name: "View request history" }).click();
    await expect(page).toHaveURL(/\/requests/);
    await expect(
      page.getByRole("heading", { level: 1, name: "Requests" }),
    ).toBeVisible();
  });

  test("an employee sees only their own navigation, not HR screens", async ({
    page,
  }) => {
    await authenticateAs(page, "employee");
    await openScreen(page, "/home", "Home");

    // From 1280px the menu is the sidebar; the header keeps the shift status.
    await expect(
      page.getByRole("banner").getByRole("link", { name: "Check In" }),
    ).toBeVisible();
    const nav = page.getByRole("navigation", { name: "Main" });
    await expect(nav.getByRole("link", { name: "Payslips" })).toBeVisible();
    // (Not /Payroll/: keep the match exact so unrelated links do not count.)
    await expect(nav.getByRole("link", { name: "Payroll Runs" })).toHaveCount(
      0,
    );
    await expect(nav.getByRole("link", { name: "Salary Rules" })).toHaveCount(
      0,
    );
  });
});

test("HR's onboarding form asks for no salary effective date", async ({
  page,
}) => {
  await authenticateAs(page, "hrAdmin");
  const screen = await openScreen(page, "/onboard", "Onboard employee");

  await expect(page.getByLabel("Monthly base salary (₹)")).toBeVisible();
  await expect(page.getByLabel("Salary effective date")).toHaveCount(0);
  screen.assertNoPageErrors();
});
