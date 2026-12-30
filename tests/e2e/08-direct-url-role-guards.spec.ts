import { test, expect } from "../fixtures/playwright-fixtures";
import {
  authenticateAs,
  mockServerFunctions,
} from "../fixtures/playwright-fixtures";

test.describe("E2E Flow 8: Role Navigation Route Guards & Direct URL Blocking", () => {
  test("Direct URL attempt to reach privileged HR screens by standard Employee is redirected to /home", async ({
    page,
  }) => {
    // 1. Authenticate as standard Employee
    await authenticateAs(page, "employee");

    // 2. Attempt direct URL navigation to /payroll-runs
    await page.goto("/payroll-runs");
    // Should be redirected away from /payroll-runs to /home
    await expect(page).toHaveURL(/\/home/);

    // 3. Attempt direct URL navigation to /salary-rules
    await page.goto("/salary-rules");
    await expect(page).toHaveURL(/\/home/);

    // 4. Attempt direct URL navigation to /settings/organization
    await page.goto("/settings/organization");
    await expect(page).toHaveURL(/\/home/);

    // 5. Attempt direct URL navigation to /employees/bulk-upload
    await page.goto("/employees/bulk-upload");
    await expect(page).toHaveURL(/\/home/);
  });

  test("Direct URL attempt to reach /payroll-runs by Team Lead is redirected to /home", async ({
    page,
  }) => {
    // 1. Authenticate as Team Lead
    await authenticateAs(page, "teamLead");

    // 2. Attempt direct URL to /payroll-runs
    await page.goto("/payroll-runs");
    await expect(page).toHaveURL(/\/home/);
  });

  test("An Admin offered Organization settings can use it", async ({
    page,
  }) => {
    await authenticateAs(page, "admin");
    await mockServerFunctions(page, {
      getCompanyProfile: { company_name: "Test Company" },
    });

    await page.goto("/settings/organization");
    await expect(
      page.getByRole("tab", { name: "Company Profile" }),
    ).toBeVisible();
  });
});
