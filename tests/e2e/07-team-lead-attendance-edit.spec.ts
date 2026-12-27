/**
 * UI test: the team lead's attendance report. Which days a lead may edit, and the past-date and
 * payroll-period locks, are enforced in the database (can_edit_attendance) and covered by the
 * real-database policy tests and the attendance-override unit tests. This checks the report screen and
 * its controls for the role. It renders against mocked Supabase responses and does not edit a cell.
 */
import {
  authenticateAs,
  expect,
  expectSignedInAs,
  openScreen,
  test,
} from "../fixtures/playwright-fixtures";

test.describe("Team lead: attendance report", () => {
  test("shows the team filter, month navigation, exports and the attendance grid", async ({
    page,
  }) => {
    await authenticateAs(page, "teamLead");
    const screen = await openScreen(page, "/report", "Attendance Report");

    await expectSignedInAs(page, "Team Lead");
    await expect(
      page.getByRole("textbox", { name: "Search employee" }),
    ).toBeVisible();
    await expect(
      page.getByRole("combobox", { name: "Filter by team" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Previous month" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Next month" }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "CSV" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Excel" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Bulk edit" })).toBeVisible();
    await expect(
      page.getByRole("grid", { name: "Monthly attendance matrix" }),
    ).toBeVisible();

    screen.assertNoPageErrors();
  });

  test("the month controls move the grid to another month", async ({
    page,
  }) => {
    await authenticateAs(page, "teamLead");
    await openScreen(page, "/report", "Attendance Report");

    const grid = page.getByRole("grid", { name: "Monthly attendance matrix" });
    const before = await grid.locator("caption").innerText();
    await page.getByRole("button", { name: "Previous month" }).click();
    await expect(grid.locator("caption")).not.toHaveText(before);
  });
});
