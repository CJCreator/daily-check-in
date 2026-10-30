/**
 * UI test: the two ends of a leave request, as screens. The employee's request page and the
 * approver's queue render against mocked Supabase responses (empty lists), so these check what each
 * role sees and can reach, not the approval chain itself, which is covered by the approval-chain
 * unit tests and the real-database policy tests. Nothing here submits or approves a request.
 */
import {
  authenticateAs,
  expect,
  openScreen,
  test,
} from "../fixtures/playwright-fixtures";

test.describe("Leave requests: employee and approver screens", () => {
  test("the employee can open the one leave form from My Requests", async ({
    page,
  }) => {
    await authenticateAs(page, "employee");
    const screen = await openScreen(page, "/requests", "My Requests");

    // One leave flow (WP 5.2): a single "Apply for Leave" button opens the sheet.
    await page.getByRole("button", { name: "Apply for Leave" }).click();
    await expect(
      page.getByRole("button", { name: "Submit Leave Request" }),
    ).toBeVisible();

    screen.assertNoPageErrors();
  });

  test("the employee is told how much of each leave type they have left, and that overdrawing is allowed", async ({
    page,
  }) => {
    await authenticateAs(page, "employee");
    await openScreen(page, "/requests", "My Requests");

    const balance = page.getByRole("region", { name: /Your leave balance/ });
    await expect(balance).toBeVisible();
    await expect(balance.getByText("Casual Leave")).toBeVisible();
    await expect(balance.getByText("3 days left")).toBeVisible(); // 1 + 4 - 2
    await expect(balance.getByText(/paid as loss of pay/)).toBeVisible();
  });

  test("with nothing submitted the employee sees an empty history, not an error", async ({
    page,
  }) => {
    await authenticateAs(page, "employee");
    await openScreen(page, "/requests", "My Requests");

    const table = page.getByRole("table");
    await expect(
      table.getByRole("columnheader", { name: "Status & Stage" }),
    ).toBeVisible();
    await expect(
      table.getByText(/No leave requests submitted yet/),
    ).toBeVisible();
  });

  test("a team lead's approvals queue is reachable and shows its empty state", async ({
    page,
  }) => {
    await authenticateAs(page, "teamLead");
    const screen = await openScreen(page, "/approvals", "Approvals");

    await expect(page.getByText("[Team Lead]")).toBeVisible();
    await expect(
      page.getByRole("heading", {
        level: 2,
        name: "Waiting for your decision",
      }),
    ).toBeVisible();
    await expect(page.getByText("All caught up")).toBeVisible();

    screen.assertNoPageErrors();
  });
});
