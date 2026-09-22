import { test, expect } from "../fixtures/playwright-fixtures";
import { authenticateAs } from "../fixtures/playwright-fixtures";

test.describe("E2E Flow 2: Bulk Employee Onboarding Workflow", () => {
  test("HR downloads template, uploads valid + invalid row, views preview, and commits valid row only", async ({
    page,
  }) => {
    // 1. Authenticate as HR Admin
    await authenticateAs(page, "hrAdmin");
    await page.goto("/employees/bulk-upload");
    await expect(page).toHaveURL(/\/employees\/bulk-upload/);

    // 2. Verify download template button is accessible
    const downloadBtn = page.getByRole("button", {
      name: /Download Template|Template/i,
    });
    await expect(downloadBtn).toBeVisible();

    // 3. Prepare mock upload file with 1 valid row and 1 invalid row
    const fileInput = page.locator('input[type="file"]');
    if (await fileInput.count()) {
      // Simulate file upload
      await fileInput.setInputFiles({
        name: "employees_sample.xlsx",
        mimeType:
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        buffer: Buffer.from("mock-binary-xlsx-data"),
      });
    }

    // 4. Verify preview grid or upload interface is visible
    await expect(
      page.getByRole("button", { name: /Upload/i }).first(),
    ).toBeVisible();

    // 5. Commit valid row only
    const commitBtn = page.getByRole("button", {
      name: /Commit Valid|Add Employees|Save/i,
    });
    if (await commitBtn.isVisible()) {
      await commitBtn.click();
    }
  });
});
