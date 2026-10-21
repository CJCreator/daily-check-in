/**
 * Playwright global setup: visit every route once, as a role that can reach it, so the dev server has
 * compiled them before any test runs. On a cold dev server the first visit to a route waits while Vite
 * compiles it (19 s for /requests); without this the first test to touch each route timed out, and axe
 * scanned the loading skeleton instead of the page.
 *
 * Best effort: a route that fails to warm is left for its own test to report. The whole warmup is
 * capped so a broken backend or auth fixture cannot hold the CI job for the full 30-minute timeout
 * without printing anything.
 */
import { chromium, type FullConfig } from "@playwright/test";

import { authenticateAs, waitForScreen } from "./playwright-fixtures";

const ROUTE_TIMEOUT_MS = 60_000;
const WARMUP_BUDGET_MS = 8 * 60_000;

const ROUTES_BY_ROLE = {
  employee: ["/home", "/mark", "/requests", "/my-payslips", "/profile"],
  teamLead: ["/home", "/report", "/approvals"],
  hrAdmin: [
    "/home",
    "/employees",
    "/employees/bulk-upload",
    "/employees/offboarding",
    "/codes",
    "/payroll-runs",
    "/salary-rules",
    "/holidays",
    "/work-hours",
    "/system-health",
    "/chains",
    "/settings/organization",
    "/onboard",
  ],
} as const;

export default async function globalWarmup(config: FullConfig) {
  const baseURL = config.projects[0]?.use.baseURL ?? "http://localhost:8080";
  const deadline = Date.now() + WARMUP_BUDGET_MS;
  const browser = await chromium.launch();
  try {
    for (const [role, paths] of Object.entries(ROUTES_BY_ROLE)) {
      const context = await browser.newContext({
        baseURL,
        timezoneId: "Asia/Kolkata",
      });
      const page = await context.newPage();
      await authenticateAs(page, role as keyof typeof ROUTES_BY_ROLE);
      for (const path of paths) {
        const remaining = deadline - Date.now();
        if (remaining < 5_000) {
          console.warn(`[warmup] budget exhausted before ${role} ${path}`);
          return;
        }
        const timeout = Math.min(ROUTE_TIMEOUT_MS, remaining);
        const started = Date.now();
        try {
          await page.goto(path, { timeout });
          await waitForScreen(page, timeout);
          console.log(`[warmup] ${role} ${path} ${Date.now() - started}ms`);
        } catch {
          console.warn(
            `[warmup] ${role} ${path} failed after ${Date.now() - started}ms`,
          );
        }
      }
      await context.close();
    }
  } finally {
    await browser.close();
  }
}
