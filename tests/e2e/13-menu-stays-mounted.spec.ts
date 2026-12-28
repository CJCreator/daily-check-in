import { authenticateAs, expect, test } from "../fixtures/playwright-fixtures";

test("the menu stays mounted when the page changes", async ({ page }) => {
  await authenticateAs(page, "hrAdmin");
  await page.goto("/home");
  const menu = page.getByRole("navigation", { name: "Main", exact: true });
  await expect(menu).toBeVisible();
  // A mark on the DOM node: a remounted menu is a new node without it.
  await menu.evaluate((node) => node.setAttribute("data-same-node", "yes"));

  await menu.getByRole("link", { name: "Attendance", exact: true }).click();
  await expect(page).toHaveURL(/\/mark/);
  await expect(page.locator("main h1")).toHaveCount(1);
  await expect(menu).toHaveAttribute("data-same-node", "yes");
  await expect(page.locator("main")).toHaveCount(1);

  // Whatever was open over the old page closes when the page changes.
  await page.getByTitle("View your profile").click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/home/);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});
