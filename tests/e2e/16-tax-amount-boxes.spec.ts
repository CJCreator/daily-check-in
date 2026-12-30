import { AUTH_FIXTURES } from "../fixtures/auth-fixtures";
import {
  authenticateAs,
  expect,
  mockServerFunctions,
  test,
} from "../fixtures/playwright-fixtures";

const view = (overrides: Record<string, unknown> = {}) => ({
  employeeId: "emp-1",
  employeeName: "Asha Rao",
  financialYear: "2026-27",
  readOnly: false,
  filed: true,
  status: "submitted",
  locked: false,
  cutoff: "12-31",
  updatedAt: "2026-05-01T00:00:00Z",
  declaration: {
    regime: "old",
    section_80c: 25000,
    section_80d: 0,
    section_80ccd_1b: 0,
    section_80e: 0,
    section_80g: 0,
    section_80tta: 0,
    section_24b: 0,
    annual_rent_paid: 0,
    landlord_pan: null,
    metro_city: false,
    other_exemptions: 0,
    proof_documents: [],
    verification_status: "pending",
  },
  ...overrides,
});

test("the comparison reads 24,00,000 and refuses text", async ({ page }) => {
  await authenticateAs(page, "employee");
  await mockServerFunctions(page, { getTaxDeclaration: view() });
  await page.goto("/tax-declaration");
  const salary = page.getByLabel("Yearly salary to try (₹):");

  await salary.fill("24,00,000");
  await expect(
    page.getByText("₹23,25,000", { exact: true }).first(),
  ).toBeVisible();

  await salary.fill("24 lakh");
  await expect(
    page.getByText("Enter a number, for example 50,000."),
  ).toBeVisible();
  await expect(page.getByText("Estimated yearly tax:")).toHaveCount(0);
});

test("HR's approval boxes read grouped amounts and refuse text", async ({
  page,
}) => {
  await authenticateAs(page, "hrAdmin");
  await mockServerFunctions(page, {
    getTaxDeclaration: view({ readOnly: true }),
    verifyTaxDeclaration: { ok: true, notified: true },
  });
  const sent: string[] = [];
  page.on("request", (request) => {
    const body = request.postData();
    if (request.url().includes("/_serverFn/") && body?.includes("verified"))
      sent.push(body);
  });
  await page.goto("/tax-declaration");
  const box = page.locator("#hr-section_80c");
  const approve = page.getByRole("button", {
    name: "Approve and mark verified",
  });

  await box.fill("24 thousand");
  await approve.click();
  await expect(
    page.getByText("Enter a number, for example 50,000."),
  ).toBeVisible();
  expect(sent).toHaveLength(0);

  await box.fill("1,20,000");
  await expect(box).toHaveValue("1,20,000");
  await approve.click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).toContain("120000");
  // Which copy of the form HR was looking at.
  expect(sent[0]).toContain("2026-05-01T00:00:00Z");
});

test("HR's employee list marks who changed after the check", async ({
  page,
}) => {
  await authenticateAs(page, "hrAdmin");
  await mockServerFunctions(page, {
    getTaxDeclaration: view(),
    listChangedDeclarations: [AUTH_FIXTURES.hrAdmin.employeeId],
  });
  await page.goto("/tax-declaration");
  await page.getByLabel("Employee (view only)").click();
  await expect(
    page.getByRole("option", { name: /changed after HR's check/ }),
  ).toHaveCount(1);
});
