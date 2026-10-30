import { authenticateAs, expect, test } from "../fixtures/playwright-fixtures";

test.describe("E2E Flow 10: Root redirect (no public landing page)", () => {
  test("signed-out visitors to / land on /auth", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveURL(/\/auth/);
    await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
    await expect(page.getByText("Request a demo")).toHaveCount(0);
  });

  test("signed-in users visiting / land on /home", async ({ page }) => {
    await authenticateAs(page, "employee");
    await page.goto("/");
    await expect(page).toHaveURL(/\/home/);
  });

  test("pages are marked noindex and robots.txt disallows everything", async ({
    page,
    request,
  }) => {
    await page.goto("/auth");
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
      "content",
      /noindex/,
    );
    const robots = await request.get("/robots.txt");
    const body = await robots.text();
    expect(body).toContain("Disallow: /");
    expect(body).not.toMatch(/^Allow:/m);
  });
});
