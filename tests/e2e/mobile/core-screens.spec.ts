/**
 * Phone layout (360px): the four screens people use from a phone every day. Each must fit the
 * width without sideways scrolling and keep its main action reachable. Runs in the "mobile"
 * Playwright project against mocked Supabase responses, like the other UI specs.
 */
import {
  authenticateAs,
  expect,
  openScreen,
  test,
} from "../../fixtures/playwright-fixtures";
import { expectNoSidewaysScroll, expectTappable } from "./helpers";

test.describe("Phone (360px): core screens", () => {
  test("check-in: Attendance fits the screen and the calendar is reachable", async ({
    page,
  }) => {
    await authenticateAs(page, "employee");
    const screen = await openScreen(page, "/mark", "Attendance");

    await expectNoSidewaysScroll(page);
    await expectTappable(page.getByTitle("Previous month"));
    await expectTappable(page.getByTitle("Next month"));
    screen.assertNoPageErrors();
  });

  test("leave request: the form opens as a sheet that fits the screen", async ({
    page,
  }) => {
    await authenticateAs(page, "employee");
    const screen = await openScreen(page, "/requests", "My Requests");
    await expectNoSidewaysScroll(page);

    const apply = page.getByRole("button", { name: "Apply for Leave" });
    await expectTappable(apply);
    await apply.click();

    const submit = page.getByRole("button", { name: "Submit Leave Request" });
    await submit.scrollIntoViewIfNeeded();
    await expectTappable(submit);
    await expectNoSidewaysScroll(page);
    screen.assertNoPageErrors();
  });

  test("payslip: My Payslips fits the screen", async ({ page }) => {
    await authenticateAs(page, "employee");
    const screen = await openScreen(page, "/my-payslips", "My Payslips");

    await expectNoSidewaysScroll(page);
    screen.assertNoPageErrors();
  });

  test("approvals: the queue fits the screen for a manager", async ({
    page,
  }) => {
    await authenticateAs(page, "manager");
    const screen = await openScreen(page, "/approvals", "Approvals");

    await expect(
      page.getByRole("heading", {
        level: 2,
        name: "Waiting for your decision",
      }),
    ).toBeVisible();
    await expectNoSidewaysScroll(page);
    screen.assertNoPageErrors();
  });
});
