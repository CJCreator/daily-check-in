/**
 * UI test: the HR safety-net view of the approvals queue. Stage skipping and escalation are server
 * behaviour (chain-flow, covered by unit tests, including the "requester is the only HR admin" case);
 * this checks that HR reaches the queue, sees the escalation explanation, and gets a role-labelled
 * screen. It renders against mocked Supabase responses.
 */
import {
  authenticateAs,
  expect,
  expectSignedInAs,
  openScreen,
  test,
} from "../fixtures/playwright-fixtures";

test.describe("HR: approvals safety net", () => {
  test("HR admin reaches the approvals queue, labelled for their role", async ({
    page,
  }) => {
    await authenticateAs(page, "hrAdmin");
    const screen = await openScreen(page, "/approvals", "Approvals");

    await expectSignedInAs(page, "HR");
    await expect(
      page.getByRole("heading", {
        level: 2,
        name: "Waiting for your decision",
      }),
    ).toBeVisible();

    screen.assertNoPageErrors();
  });

  test("the screen explains what happens when an approver has left or a request is stuck", async ({
    page,
  }) => {
    await authenticateAs(page, "hrAdmin");
    await openScreen(page, "/approvals", "Approvals");

    await expect(
      page.getByText(
        /If an approver has left, the request moves to the next approver\. A request stuck on its last step goes to HR/,
      ),
    ).toBeVisible();
  });
});
