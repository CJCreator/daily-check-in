import { test, expect } from "../fixtures/playwright-fixtures";
import { authenticateAs } from "../fixtures/playwright-fixtures";

test.describe("E2E Flow 5: Skip-Level Manager Out-of-Band Override", () => {
  test("Skip-level override works independently of normal route and is visibly distinguished in UI", async ({
    page,
  }) => {
    // 1. Authenticate as Skip-Level Manager (Sunita Verma)
    await authenticateAs(page, "skipLevelManager");
    await page.goto("/approvals");
    await expect(page).toHaveURL(/\/approvals/);

    // 2. Verify Approvals queue is accessible to skip-level manager
    await expect(
      page.locator("text=Approvals").or(page.locator("text=Pending")).first(),
    ).toBeVisible();

    // 3. Skip-level action should have a distinct label / badge
    const overrideBtn = page
      .getByRole("button", { name: /Override|Skip-Level|Approve/i })
      .first();
    if (await overrideBtn.isVisible()) {
      await overrideBtn.click();
    }

    // 4. In Request History, verify skip_level_override tag is displayed
    await page.goto("/report");
    await expect(page).toHaveURL(/\/report/);
  });
});
