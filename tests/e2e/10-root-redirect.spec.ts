import { authenticateAs, expect, test } from "../fixtures/playwright-fixtures";

test.describe("E2E Flow 10: Public landing page at /", () => {
  test("signed-out visitors to / see the landing page with a sign-in link", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(
      page.getByRole("heading", { level: 1, name: /Daily check-ins/ }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Sign in" }).first(),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Request a demo" }).first(),
    ).toBeVisible();
  });

  test("signed-in users visiting / land on /home", async ({ page }) => {
    await authenticateAs(page, "employee");
    await page.goto("/");
    await expect(page).toHaveURL(/\/home/);
  });

  test("/ is indexable, the sign-in page stays noindex, and robots.txt allows only /", async ({
    page,
    request,
  }) => {
    await page.goto("/");
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
      "content",
      "index,follow",
    );
    await page.goto("/auth");
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
      "content",
      /noindex/,
    );
    const robots = await request.get("/robots.txt");
    const body = await robots.text();
    expect(body).toContain("Allow: /$");
    expect(body).toContain("Disallow: /");
  });
});
