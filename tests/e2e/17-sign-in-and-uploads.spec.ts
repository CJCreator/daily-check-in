/**
 * Correcting a sign-in email (47, R1), dates on the upload review (F9) and the opening balance
 * wording (R4), at 390px and 1280px.
 */
import type { Page } from "@playwright/test";
import { AUTH_FIXTURES } from "../fixtures/auth-fixtures";
import {
  authenticateAs,
  expect,
  mockServerFunctions,
  openScreen,
  test,
} from "../fixtures/playwright-fixtures";

const ID = "11111111-1111-4111-8111-111111111111";

async function onePerson(page: Page, id = ID, userId = ID) {
  await page.route(/supabase\.co\/rest\/v1\/employees/, (route) =>
    route.request().method() !== "GET" ||
    route.request().url().includes("user_id=eq")
      ? route.fallback()
      : route.fulfill({
          json: [
            {
              id,
              user_id: userId,
              name: "Active Person",
              email: "old@example.com",
              team_id: null,
              join_date: "2026-04-01",
              exit_date: null,
              active: true,
              status: "active",
              employee_code: "T-1",
              offboarding_status: "active",
            },
          ],
          headers: {
            "Access-Control-Allow-Origin": "*",
            "content-range": "0-0/1",
          },
        }),
  );
}

async function withinScreen(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    ),
  ).toBeLessThanOrEqual(0);
}

for (const [name, viewport] of Object.entries({
  "390px": { width: 390, height: 844 },
  "1280px": { width: 1280, height: 800 },
})) {
  test.describe(name, () => {
    test.use({ viewport });

    test("item 47: HR is told before saving, and can send a failed link again", async ({
      page,
    }) => {
      await authenticateAs(page, "hrAdmin");
      await onePerson(page);
      await mockServerFunctions(page, {
        getSignInEmail: { email: "old@example.com" },
        saveEmployee: {
          ok: true,
          bankChange: null,
          ignoredFields: [],
          signIn: { link: "failed", signedOut: true },
        },
        sendSignInLink: { link: "reset", signedOut: true },
      });
      await openScreen(page, "/employees", "People");
      await page.getByRole("button", { name: "Edit Active Person" }).click();
      const dialog = page.getByRole("dialog", { name: "Edit employee" });
      await dialog.getByLabel("Email").fill("new@example.com");
      await expect(
        dialog.getByText(
          "Saving signs Active Person out everywhere and emails a link to set a new password to new@example.com.",
        ),
      ).toBeVisible();
      await withinScreen(page);
      await page.screenshot({ path: `test-results/p4-email-${name}.png` });
      await dialog.getByRole("button", { name: "Save" }).click();
      await expect(
        page.getByText(/email with the link couldn't be sent/),
      ).toBeVisible();
      await page.getByRole("button", { name: "Try again" }).click();
      await expect(
        page.getByText(/link to set a new password was emailed/),
      ).toBeVisible();
    });

    test("HR changing their own email types it twice", async ({ page }) => {
      const me = AUTH_FIXTURES.hrAdmin;
      await authenticateAs(page, "hrAdmin");
      await onePerson(page, me.employeeId, me.userId);
      await mockServerFunctions(page, {
        getSignInEmail: { email: "old@example.com" },
      });
      await openScreen(page, "/employees", "People");
      await page.getByRole("button", { name: "Edit Active Person" }).click();
      const dialog = page.getByRole("dialog", { name: "Edit employee" });
      await dialog.getByLabel("Email", { exact: true }).fill("new@example.com");
      const save = dialog.getByRole("button", { name: "Save" });
      await expect(save).toBeDisabled();
      await dialog.getByLabel("New email again").fill("nwe@example.com");
      await expect(
        dialog.getByText("The two email addresses don't match."),
      ).toBeVisible();
      await withinScreen(page);
      await page.screenshot({ path: `test-results/p4-twice-${name}.png` });
      await dialog.getByLabel("New email again").fill("new@example.com");
      await expect(save).toBeEnabled();
    });

    test("HR sees the Admin role switched off, with the reason", async ({
      page,
    }) => {
      await authenticateAs(page, "hrAdmin");
      await mockServerFunctions(page, {
        getAccessContext: {
          userId: AUTH_FIXTURES.hrAdmin.userId,
          permissions: ["roles.assign", "teams.manage"],
          isAdmin: false,
        },
        listAccessPeople: [
          {
            employeeId: ID,
            userId: ID,
            name: "Some Person",
            email: "person@example.com",
            employeeCode: "P-1",
            teamName: null,
            roles: ["employee"],
            eligible: true,
          },
        ],
      });
      await openScreen(page, "/access?tab=people", "Roles & access");
      await page
        .getByRole("button", { name: "Change roles for Some Person" })
        .click();
      const dialog = page.getByRole("dialog");
      await expect(
        dialog.getByText("Only an Admin can give or remove the Admin role."),
      ).toBeVisible();
      await expect(
        dialog.getByRole("button", { name: "Grant Admin for Some Person" }),
      ).toBeDisabled();
      await expect(
        dialog.getByRole("button", { name: "Grant HR for Some Person" }),
      ).toBeEnabled();
      const box = (await dialog.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
      await page.screenshot({ path: `test-results/p4-admin-role-${name}.png` });
    });

    test("R1: an Admin changes an Admin's sign-in email from Roles & access", async ({
      page,
    }) => {
      await authenticateAs(page, "admin");
      await mockServerFunctions(page, {
        getAccessContext: {
          userId: AUTH_FIXTURES.admin.userId,
          isAdmin: true,
          permissions: ["roles.assign", "teams.manage"],
        },
        listAccessPeople: [
          {
            employeeId: ID,
            userId: AUTH_FIXTURES.admin.userId,
            name: "Admin Person",
            email: "typo@example.com",
            employeeCode: "A-1",
            teamName: null,
            roles: ["employee", "admin"],
            eligible: true,
          },
        ],
        changeAdminSignInEmail: {
          signIn: { link: "reset", signedOut: true },
        },
      });
      await openScreen(page, "/access?tab=people", "Roles & access");
      await page
        .getByRole("button", {
          name: "Change sign-in email for Admin Person",
        })
        .click();
      const dialog = page.getByRole("dialog");
      const change = dialog.getByRole("button", { name: "Change email" });
      await expect(change).toBeDisabled();
      await dialog
        .getByLabel("New email", { exact: true })
        .fill("right@example.com");
      await dialog.getByLabel("New email again").fill("rigth@example.com");
      await dialog.getByLabel("Reason").fill("Typo in the address");
      await expect(
        dialog.getByText("The two email addresses don't match."),
      ).toBeVisible();
      await expect(change).toBeDisabled();
      await dialog.getByLabel("New email again").fill("right@example.com");
      await expect(dialog.getByText(/signs them out everywhere/)).toBeVisible();
      await page.screenshot({
        path: `test-results/p4-admin-email-${name}.png`,
      });
      await change.click();
      await expect(page.getByText("Sign-in email changed")).toBeVisible();
    });

    test("F9: the upload review says which day each date was read as", async ({
      page,
    }) => {
      await authenticateAs(page, "hrAdmin");
      const data = {
        email: "a@example.com",
        base_salary: "50000",
        effective_from: "09/01/2026",
      };
      await mockServerFunctions(page, {
        parseBulkUploadFile: [data],
        validateSalaryBatch: {
          batchId: ID,
          rows: [
            {
              row_number: 1,
              data,
              status: "valid",
              errors: {},
              currentSalary: 40000,
            },
          ],
        },
      });
      await openScreen(page, "/employees/bulk-salaries", /salar/i);
      await page.locator('input[type="file"]').setInputFiles({
        name: "salaries.csv",
        mimeType: "text/csv",
        buffer: Buffer.from("email,base_salary,effective_from\n"),
      });
      await expect(page.getByText("Read as 9 Jan 2026")).toBeVisible();
      await page.screenshot({ path: `test-results/p4-dates-${name}.png` });
    });

    test("R4: opening balances say they include this month", async ({
      page,
    }) => {
      await authenticateAs(page, "hrAdmin");
      await mockServerFunctions(page, {
        getBalancesImportTemplate: {
          year: 2026,
          codes: [{ short_code: "CL" }],
          employees: [],
        },
      });
      await openScreen(page, "/balances-import", "Opening leave balances");
      await expect(
        page.getByText(/balance as it stands today, including this month/),
      ).toBeVisible();
      await withinScreen(page);
      await page.screenshot({ path: `test-results/p4-balances-${name}.png` });
    });
  });
}
