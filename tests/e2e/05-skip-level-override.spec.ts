/**
 * UI test: what a skip-level manager can reach. The override itself, its audit trail and its notice to
 * intermediate managers are server behaviour (see the skip-level unit tests and the real-database
 * write matrix); this checks the screens a skip-level manager gets. It renders against mocked
 * Supabase responses.
 */
import {
  authenticateAs,
  expect,
  expectSignedInAs,
  openScreen,
  test,
} from "../fixtures/playwright-fixtures";

test.describe("Skip-level manager: reachable screens", () => {
  test("can open the approvals queue", async ({ page }) => {
    await authenticateAs(page, "skipLevelManager");
    const screen = await openScreen(page, "/approvals", "Approvals");

    await expectSignedInAs(page, "Manager");
    await expect(
      page.getByRole("heading", {
        level: 2,
        name: "Waiting for your decision",
      }),
    ).toBeVisible();

    screen.assertNoPageErrors();
  });

  test("can open the attendance report", async ({ page }) => {
    await authenticateAs(page, "skipLevelManager");
    const screen = await openScreen(page, "/report", "Attendance Report");

    await expect(
      page.getByRole("grid", { name: "Monthly attendance matrix" }),
    ).toBeVisible();

    screen.assertNoPageErrors();
  });
});
