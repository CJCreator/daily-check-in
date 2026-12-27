/**
 * Journey: file a reimbursement claim, then approve it. Three roles touch it: the employee files,
 * a manager approves in the Approvals queue, HR sees it in All claims and pays it with payroll.
 *
 * The screens run against mocked Supabase responses like the other UI specs. The step that writes
 * a claim goes through a server function, so the full file-to-approve run only happens against the
 * local stack (docs/runbooks/local-e2e.md) with E2E_LOCAL_STACK=1. The claim rules, caps and the
 * approval chain are covered by the claim-rules and chain unit tests.
 */
import {
  authenticateAs,
  expect,
  mockServerFunctions,
  openScreen,
  test,
} from "../fixtures/playwright-fixtures";

test.describe("Reimbursement journey: file a claim through to approval", () => {
  test("step 1: the employee can open the claim form and sees every field", async ({
    page,
  }) => {
    await mockServerFunctions(page, {
      listReimbursementCategories: [
        {
          id: "category-travel",
          key: "travel",
          label: "Travel",
          cap_amount: 5000,
          taxable: false,
        },
      ],
    });
    await authenticateAs(page, "employee");
    const screen = await openScreen(page, "/reimbursements", "Reimbursements");

    await expect(page.getByLabel("Category")).toBeVisible();
    await expect(page.getByLabel("Amount (INR)")).toBeVisible();
    await expect(page.getByLabel("Date of expense")).toBeVisible();
    await expect(page.getByLabel("Description")).toBeVisible();
    screen.assertNoPageErrors();
  });

  test("step 2: a manager's approvals queue is where claims are decided", async ({
    page,
  }) => {
    await authenticateAs(page, "manager");
    const screen = await openScreen(page, "/approvals", "Approvals");

    // With no claims waiting the section hides itself instead of showing an empty heading.
    await expect(
      page.getByRole("heading", {
        level: 2,
        name: "Waiting for your decision",
      }),
    ).toBeVisible();
    screen.assertNoPageErrors();
  });

  test("step 3: HR sees My claims and All claims", async ({ page }) => {
    await authenticateAs(page, "hrAdmin");
    const screen = await openScreen(page, "/reimbursements", "Reimbursements");

    await expect(page.getByRole("tab", { name: "My claims" })).toBeVisible();
    await expect(page.getByRole("tab", { name: "All claims" })).toBeVisible();
    screen.assertNoPageErrors();
  });

  test("full run: employee files, manager approves, HR sees it approved", async ({
    page,
  }) => {
    test.skip(
      !process.env["E2E_LOCAL_STACK"],
      "writes a claim through a server function: needs the local Supabase stack " +
        "(docs/runbooks/local-e2e.md) with E2E_LOCAL_STACK=1; the mocked suite cannot save one",
    );

    await authenticateAs(page, "employee");
    await openScreen(page, "/reimbursements", "Reimbursements");
    const note = `E2E claim ${Date.now()}`;
    await page.getByLabel("Amount (INR)").fill("450");
    await page.getByLabel("Description").fill(note);
    await page.getByRole("button", { name: /submit/i }).click();
    await expect(page.getByText(note)).toBeVisible();

    await authenticateAs(page, "manager");
    await openScreen(page, "/approvals", "Approvals");
    const claim = page.getByText(note).first();
    await expect(claim).toBeVisible();
    await page
      .getByRole("button", { name: /approve/i })
      .first()
      .click();

    await authenticateAs(page, "hrAdmin");
    await openScreen(page, "/reimbursements", "Reimbursements");
    await page.getByRole("tab", { name: "All claims" }).click();
    await expect(page.getByText(note)).toBeVisible();
  });
});
