/**
 * Accessibility scan (WCAG 2.1 AA, colour contrast on) of the phone core screens at 360px:
 * check-in, leave request, payslip and approvals. Same axe setup as accessibility.spec.ts; runs in
 * the "mobile" Playwright project.
 */
import AxeBuilder from "@axe-core/playwright";
import {
  authenticateAs,
  expect,
  test,
  waitForScreen,
} from "../fixtures/playwright-fixtures";

const screens = [
  { path: "/mark", name: "Check-in (Attendance)", role: "employee" as const },
  { path: "/requests", name: "Leave requests", role: "employee" as const },
  { path: "/my-payslips", name: "My Payslips", role: "employee" as const },
  { path: "/approvals", name: "Approvals", role: "manager" as const },
];

test.describe("Accessibility on a 360px phone", () => {
  for (const screen of screens) {
    test(`WCAG 2.1 AA scan on ${screen.name} (${screen.path})`, async ({
      page,
    }) => {
      await authenticateAs(page, screen.role);
      await page.goto(screen.path);
      await waitForScreen(page);

      const results = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();

      expect(
        results.violations.filter(
          (v) => v.impact === "serious" || v.impact === "critical",
        ),
      ).toEqual([]);
    });
  }

  test("the leave sheet is accessible on a phone", async ({ page }) => {
    await authenticateAs(page, "employee");
    await page.goto("/requests");
    await waitForScreen(page);
    await page.getByRole("button", { name: "Apply for Leave" }).click();
    await expect(
      page.getByRole("button", { name: "Submit Leave Request" }),
    ).toBeVisible();

    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    expect(
      results.violations.filter(
        (v) => v.impact === "serious" || v.impact === "critical",
      ),
    ).toEqual([]);
  });
});
