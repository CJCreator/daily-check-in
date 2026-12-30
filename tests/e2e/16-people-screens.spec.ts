/**
 * Withdrawing a salary revision (6), document links (48), company TAN (73) and refused holiday
 * rows (74), at 390px and 1280px.
 */
import type { Locator, Page } from "@playwright/test";
import {
  authenticateAs,
  expect,
  mockServerFunctions,
  openScreen,
  test,
} from "../fixtures/playwright-fixtures";

const ACTIVE = "11111111-1111-4111-8111-111111111111";
const FORMER = "22222222-2222-4222-8222-222222222222";
const REVISION = "33333333-3333-4333-8333-333333333333";
const person = (id: string, name: string, over: object = {}) => ({
  id,
  user_id: null,
  name,
  email: `${name.toLowerCase().replace(" ", ".")}@example.com`,
  team_id: null,
  join_date: "2026-04-01",
  exit_date: null,
  active: true,
  status: "active",
  employee_code: "T-1",
  offboarding_status: "active",
  ...over,
});

/** Signs in, lists one active and one former employee, and records what each save sends. */
async function people(page: Page, results: Record<string, unknown> = {}) {
  await authenticateAs(page, "hrAdmin");
  await page.route(/supabase\.co\/rest\/v1\/employees/, (route) =>
    route.request().method() !== "GET" ||
    route.request().url().includes("user_id=eq")
      ? route.fallback()
      : route.fulfill({
          json: [
            person(ACTIVE, "Active Person"),
            person(FORMER, "Former Person", {
              active: false,
              status: "inactive",
              offboarding_status: "alumni",
              exit_date: "2026-10-31",
            }),
          ],
          headers: {
            "Access-Control-Allow-Origin": "*",
            "content-range": "0-1/2",
          },
        }),
  );
  await mockServerFunctions(page, {
    listBaseSalaries: { [ACTIVE]: 600000 },
    getEmployeeSalaryHistory: {
      history: [
        {
          id: REVISION,
          effective_from: "2026-12-01",
          effective_to: null,
          base_salary: 600000,
          reason: "Annual increment",
        },
        {
          id: FORMER,
          effective_from: "2026-04-01",
          effective_to: "2026-11-30",
          base_salary: 66000,
          reason: "Starting salary",
        },
      ],
    },
    getSalaryAsOf: { baseSalary: 600000 },
    ...results,
  });
  return record(page);
}
function record(page: Page) {
  const sent: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/_serverFn/") && r.method() === "POST")
      sent.push(r.postData() ?? "");
  });
  return sent;
}
async function fits(dialog: Locator, page: Page) {
  const box = (await dialog.boundingBox())!;
  const view = page.viewportSize()!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(view.width);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(view.height);
  expect(
    await dialog.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(0);
}

for (const [name, viewport] of Object.entries({
  "390px": { width: 390, height: 844 },
  "1280px": { width: 1280, height: 800 },
})) {
  test.describe(name, () => {
    test.use({ viewport });

    test("item 6: HR opens Revise salary from People and withdraws a revision", async ({
      page,
    }) => {
      const sent = await people(page, {
        voidSalaryRevision: {
          restoredSalary: 66000,
          draftRunsFlagged: 1,
          draftSettlement: false,
        },
      });
      await openScreen(page, "/employees", "People");
      await page
        .getByRole("button", { name: "More actions for Active Person" })
        .click();
      await page.getByRole("menuitem", { name: "Revise salary…" }).click();
      const dialog = page.getByRole("dialog", { name: "Revise salary" });
      await dialog
        .getByRole("button", { name: "Withdraw this revision" })
        .click();
      const confirm = dialog.getByRole("button", {
        name: "Withdraw",
        exact: true,
      });
      await expect(confirm).toBeDisabled();
      await dialog
        .getByLabel("Why is it being withdrawn?")
        .fill("One zero too many");
      // The buttons are not cut off inside a small scrolling list.
      expect(
        await dialog
          .locator("ul")
          .evaluate((el) => el.scrollHeight - el.clientHeight),
      ).toBeLessThanOrEqual(0);
      await page.screenshot({ path: `test-results/p4-withdraw-${name}.png` });
      await confirm.click();
      await expect(page.getByText("Salary revision withdrawn.")).toBeVisible();
      await expect(
        page.getByText("Recalculate the draft payroll run"),
      ).toBeVisible();
      await expect(dialog).toBeHidden();
      expect(
        sent.some(
          (s) =>
            s.includes(REVISION) &&
            s.includes(ACTIVE) &&
            s.includes("One zero too many"),
        ),
      ).toBe(true);
    });

    test("item 48: create and revoke a document link for a former employee", async ({
      page,
    }) => {
      const sent = await people(page, {
        getDocumentLinkPanel: {
          available: true,
          documents: [
            { kind: "payslip", id: ACTIVE, label: "Payslip for March 2026" },
            {
              kind: "form16",
              financialYear: "2025-26",
              label: "Form 16 for 2025-26",
            },
          ],
          links: [
            {
              id: REVISION,
              issuedAt: "2026-12-20T05:00:00Z",
              expiresAt: "2026-12-27T05:00:00Z",
              documentCount: 2,
              state: "open",
            },
            {
              id: ACTIVE,
              issuedAt: "2026-12-01T05:00:00Z",
              expiresAt: "2026-12-08T05:00:00Z",
              documentCount: 1,
              state: "expired",
            },
          ],
        },
        createDocumentLink: { linkPath: "/secure-documents?token=test-token" },
        revokeDocumentLink: { ok: true },
      });
      await openScreen(page, "/employees", "People");
      await page
        .getByRole("button", { name: "More actions for Active Person" })
        .click();
      await expect(
        page.getByRole("menuitem", { name: "Document link…" }),
      ).toHaveCount(0);
      await page.keyboard.press("Escape");
      await page
        .getByRole("button", { name: "More actions for Former Person" })
        .click();
      await page.getByRole("menuitem", { name: "Document link…" }).click();
      const dialog = page.getByRole("dialog", {
        name: "Document link for Former Person",
      });
      const create = dialog.getByRole("button", { name: "Create link" });
      await expect(create).toBeDisabled();
      await dialog.getByLabel("Form 16 for 2025-26").check();
      await create.click();
      await expect(dialog.getByLabel(/Copy this link now/)).toHaveValue(
        /\/secure-documents\?token=test-token$/,
      );
      await fits(dialog, page);
      await page.screenshot({ path: `test-results/p4-link-${name}.png` });
      await expect(dialog.getByRole("button", { name: "Revoke" })).toHaveCount(
        1,
      );
      await dialog.getByRole("button", { name: "Revoke" }).click();
      await expect(page.getByText("Link revoked.")).toBeVisible();
      expect(sent.some((s) => s.includes("form16") && s.includes(FORMER))).toBe(
        true,
      );
      expect(sent.some((s) => s.includes(REVISION))).toBe(true);
    });

    test("item 73: HR can type and save the company TAN", async ({ page }) => {
      await authenticateAs(page, "hrAdmin");
      await mockServerFunctions(page, {
        getCompanyProfile: {
          id: 1,
          legal_name: "Test Company",
          tan: null,
          display_aliases: {},
        },
        saveCompanyProfile: { ok: true },
      });
      const sent = record(page);
      await page.goto("/settings/organization");
      const tan = page.getByLabel("Company TAN");
      await expect(tan).toBeVisible({ timeout: 60_000 });
      await tan.fill("blra12345b");
      await expect(tan).toHaveValue("BLRA12345B");
      await tan.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `test-results/p4-tan-${name}.png` });
      await page.getByRole("button", { name: /^save/i }).first().click();
      await expect
        .poll(() => sent.some((s) => s.includes("BLRA12345B")))
        .toBe(true);
    });

    test("item 74: refused holiday rows are listed and not imported", async ({
      page,
    }) => {
      await authenticateAs(page, "hrAdmin");
      await mockServerFunctions(page, {
        getMyOptionalHolidayClaims: { claimedDates: [], remainingQuota: 0 },
        bulkImportCompanyHolidays: { ok: true, count: 1 },
        parseHolidayUploadFile: [
          { Date: "26/01/2027", Name: "Republic Day", __row: "2" },
          { Date: "01/13/2027", Name: "Wrong order", __row: "3" },
          { Date: "2027-08-15", Name: "", __row: "5" },
        ],
      });
      const sent = record(page);
      await openScreen(page, "/holidays", /holidays/i);
      await page.getByLabel("Choose a holiday spreadsheet").setInputFiles({
        name: "holidays.csv",
        mimeType: "text/csv",
        buffer: Buffer.from("Date,Name\n26/01/2027,Republic Day\n"),
      });
      const dialog = page.getByRole("dialog", { name: /Import holidays/ });
      await expect(dialog.getByRole("alert")).toContainText(
        "2 row(s) will not be imported",
      );
      await expect(dialog.getByText(/^Row 3, Date/)).toBeVisible();
      await expect(dialog.getByText("Row 5, Name: is empty")).toBeAttached();
      await fits(dialog, page);
      await page.screenshot({ path: `test-results/p4-holidays-${name}.png` });
      await dialog.getByRole("button", { name: "Import 1 holidays" }).click();
      await expect
        .poll(() =>
          sent.some(
            (s) =>
              s.includes("2027-01-26") &&
              s.includes("Republic Day") &&
              !s.includes("Wrong order"),
          ),
        )
        .toBe(true);
    });
  });
}
