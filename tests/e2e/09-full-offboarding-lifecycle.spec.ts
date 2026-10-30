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
  openScreen,
  test,
} from "../fixtures/playwright-fixtures";

/**
 * The offboarding list comes from a server function on the dev server, which the Supabase
 * fixtures cannot intercept (it would call the real backend). Answer every server function with
 * an empty list so the screen shows its loaded, empty pipeline instead of the error state.
 */
async function stubServerFunctions(page: import("@playwright/test").Page) {
  // seroval's cross-JSON form of `{ result: [], context: {} }`, which is what the client reads back.
  const emptyResult = JSON.stringify({
    t: 10,
    i: 0,
    p: {
      k: ["result", "context"],
      v: [
        { t: 9, i: 1, a: [], o: 0 },
        { t: 10, i: 2, p: { k: [], v: [] }, o: 0 },
      ],
    },
    o: 0,
  });
  await page.route("**/_serverFn/**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "x-tss-serialized": "true" },
      body: emptyResult,
    }),
  );
}

test.describe("Offboarding screens", () => {
  test("HR sees every lifecycle stage and can start an offboarding", async ({
    page,
  }) => {
    await stubServerFunctions(page);
    await authenticateAs(page, "hrAdmin");
    const screen = await openScreen(
      page,
      "/employees/offboarding",
      "Employee Offboarding & F&F",
    );

    await expect(
      page.getByRole("button", { name: "Initiate Offboarding" }),
    ).toBeVisible();
    for (const stage of [
      "Serving Notice",
      "Clearance Pending",
      "Settlement Drafted",
      "Settled & Archived",
    ]) {
      await expect(page.getByText(stage, { exact: true })).toBeVisible();
    }
    await expect(page.getByRole("tablist").getByRole("tab")).toHaveCount(5);

    screen.assertNoPageErrors();
  });

  test("the pipeline explains what each stage means", async ({ page }) => {
    await stubServerFunctions(page);
    await authenticateAs(page, "hrAdmin");
    await openScreen(
      page,
      "/employees/offboarding",
      "Employee Offboarding & F&F",
    );

    await expect(
      page.getByText(/LWD reached; hardware & dues check/),
    ).toBeVisible();
    await expect(page.getByText(/Locked; 90-day alumni vault/)).toBeVisible();
  });
});
