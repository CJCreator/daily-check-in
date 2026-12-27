/**
 * UI test: HR bulk onboarding screen. Renders against mocked Supabase responses, so it checks the
 * screen and its controls, not the validation and commit logic (see the bulk-onboarding unit and
 * server-function tests). The upload is not exercised: it would call a server function.
 */
import {
  authenticateAs,
  expect,
  openScreen,
  test,
} from "../fixtures/playwright-fixtures";

test.describe("HR: bulk onboarding", () => {
  test("shows the template downloads, the upload control and the rules for the file", async ({
    page,
  }) => {
    await authenticateAs(page, "hrAdmin");
    const screen = await openScreen(
      page,
      "/employees/bulk-upload",
      "Bulk onboarding",
    );

    await expect(
      page.getByRole("button", { name: "Download template" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "CSV version" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Upload filled file" }),
    ).toBeVisible();

    // The rules HR needs before filling the file in.
    await expect(
      page.getByText(/Name, Email and Employee ID are required/),
    ).toBeVisible();
    await expect(page.getByText(/Role must be one of/)).toBeVisible();

    screen.assertNoPageErrors();
  });

  test("links back to the employee roster", async ({ page }) => {
    await authenticateAs(page, "hrAdmin");
    await openScreen(page, "/employees/bulk-upload", "Bulk onboarding");
    await expect(
      page.getByRole("main").getByRole("link", { name: "Back to People" }),
    ).toHaveAttribute("href", "/employees");
  });
});
