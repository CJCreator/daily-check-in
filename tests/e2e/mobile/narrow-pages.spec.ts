import type { Page } from "@playwright/test";

import {
  authenticateAs,
  expect,
  mockServerFunctions,
  test,
  waitForScreen,
} from "../../fixtures/playwright-fixtures";

const RULE = {
  standard_days_per_period: 30,
  cl_monthly_allowance: 1,
  late_arrivals_per_lop: 3,
  week_off_pattern: "alternate_saturday",
  payroll_cutoff_day: 25,
  pay_divisor_strategy: "actual_working_days",
  pt_slabs: [{ min_gross: 1000000, max_gross: 2500000, amount: 200 }],
};
const RUN = {
  id: "run-1",
  team_id: null,
  period_start: "2026-11-01",
  period_end: "2026-11-30",
  status: "draft",
};
const PAYSLIP = {
  id: "slip-1",
  payroll_run_id: "run-1",
  employee_id: "emp-1",
  employee_name: "Person With A Fairly Long Name",
  gross_pay: 1250000,
  deductions: 150000,
  net_pay: 1100000,
  base_salary: 1250000,
  present_days: 22,
  paid_holidays: 1,
  week_offs: 6,
  on_duty_wfh_days: 0,
  comp_off_days: 0,
  casual_leave_days: 1,
  late_arrivals: 0,
  loss_of_pay_days: 0,
  payable_days: 30,
};
const ROWS: Record<string, unknown[]> = {
  salary_rules: [
    { id: "rule-org", team_id: null, ...RULE },
    { id: "rule-team", team_id: "team-1", ...RULE },
  ],
  payroll_runs: [RUN],
  payslips: [PAYSLIP],
};

/** Each page is checked once it shows real content, not an empty state. */
const PAGES = {
  "/salary-rules": "Save company default",
  "/work-hours": "Flat list",
  "/payroll-runs": "Recalculate wages",
};

/** Names what sticks out, including things a parent with hidden overflow would cut off. */
async function expectFits(page: Page) {
  const { over, culprits } = await page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    const scrolls = (el: Element) => {
      for (let a = el.parentElement; a && a !== document.body;) {
        if (["auto", "scroll"].includes(getComputedStyle(a).overflowX))
          return true;
        a = a.parentElement;
      }
      return false;
    };
    const out = [...document.querySelectorAll("main *")].filter((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 1 && r.right > width + 1 && !scrolls(el);
    });
    return {
      over: document.documentElement.scrollWidth - width,
      culprits: out
        .filter((el) => !out.some((o) => o !== el && el.contains(o)))
        .slice(0, 6)
        .map(
          (el) =>
            `${el.tagName}.${el.getAttribute("class")?.slice(0, 80)} "${el.textContent?.slice(0, 30)}"`,
        ),
    };
  });
  expect({ over: Math.max(over, 0), culprits }).toEqual({
    over: 0,
    culprits: [],
  });
}

for (const width of [360, 390]) {
  for (const [path, ready] of Object.entries(PAGES)) {
    test(`${path} fits a ${width}px phone`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await authenticateAs(page, "hrAdmin");
      await mockServerFunctions(page);
      await page.route(
        /\/rest\/v1\/(salary_rules|payroll_runs|payslips)/,
        (r) => {
          const table = /\/rest\/v1\/(\w+)/.exec(r.request().url())![1]!;
          return r.fulfill({
            status: 200,
            headers: { "Access-Control-Allow-Origin": "*" },
            json: ROWS[table],
          });
        },
      );
      await page.goto(path);
      await waitForScreen(page);
      await expect(page.getByText(ready).first()).toBeVisible();
      await expectFits(page);
    });
  }
}
