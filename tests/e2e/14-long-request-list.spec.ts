import { authenticateAs, expect, test } from "../fixtures/playwright-fixtures";

test("a long list of leave requests has no blank gap when scrolled", async ({
  page,
}) => {
  await authenticateAs(page, "employee");
  // Filed at different times, so that no two requests are grouped into one row.
  const rows = Array.from({ length: 80 }, (_, i) => ({
    id: `request-${String(i).padStart(3, "0")}`,
    employee_id: "emp-regular-001",
    code_id: "code-cl",
    date: new Date(Date.UTC(2025, 0, 1 + i * 3)).toISOString().slice(0, 10),
    note: null,
    chain_id: null,
    current_stage: 1,
    status: "approved",
    visible_status: "approved",
    stage_entered_at: "2025-01-01T00:00:00Z",
    created_at: new Date(Date.UTC(2025, 0, 1 + i)).toISOString(),
    request_kind: "leave",
    cancellation_requested_at: null,
    cancellation_requested_by: null,
    leave_request_events: [],
  }));
  await page.route(/\/rest\/v1\/leave_requests/, async (route) => {
    // Slower than the page itself, as on a real network: the table appears after the page.
    await new Promise((done) => setTimeout(done, 500));
    await route.fulfill({
      json: rows,
      headers: { "access-control-allow-origin": "*" },
    });
  });
  await page.goto("/requests");
  const list = page.locator("div.overflow-auto:has(> table)").first();
  await expect(list.locator("tbody tr").first()).toBeVisible();
  expect(await list.locator("tbody tr").count()).toBeGreaterThan(10);
  await list.evaluate((el) => el.scrollTo(0, el.scrollHeight / 2));

  await expect
    .poll(() =>
      list.evaluate((el) => {
        const box = el.getBoundingClientRect();
        const hit = document.elementFromPoint(
          box.left + 80,
          box.top + box.height / 2,
        );
        return hit?.closest("tr")?.textContent?.trim().length ?? 0;
      }),
    )
    .toBeGreaterThan(0);
});
