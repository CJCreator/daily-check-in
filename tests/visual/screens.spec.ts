/**
 * Visual regression. The clock, time zone, data, motion and theme are fixed, so a difference is a
 * change in the interface. Baselines are per operating system because fonts render differently;
 * only Linux ones are kept.
 */
import {
  authenticateAs,
  expect,
  mockServerFunctions,
  test,
  waitForScreen,
} from "../fixtures/playwright-fixtures";

const NOW = new Date("2026-12-16T11:30:00+05:30");

const SCREENS = [
  { name: "home-employee", path: "/home", role: "employee" },
  { name: "home-hr", path: "/home", role: "hrAdmin" },
  { name: "attendance", path: "/mark", role: "employee" },
  { name: "requests", path: "/requests", role: "employee" },
  { name: "payslips", path: "/my-payslips", role: "employee" },
  { name: "approvals", path: "/approvals", role: "manager" },
  { name: "report", path: "/report", role: "teamLead" },
  { name: "employees", path: "/employees", role: "hrAdmin" },
  { name: "payroll", path: "/payroll-runs", role: "hrAdmin" },
  { name: "settings", path: "/settings", role: "hrAdmin" },
] as const;

const LOOKS = [
  { name: "desktop-light", width: 1280, height: 800, scheme: "light" },
  { name: "desktop-dark", width: 1280, height: 800, scheme: "dark" },
  { name: "phone-light", width: 390, height: 844, scheme: "light" },
] as const;

test.skip(process.platform !== "linux", "baselines are kept for Linux only");

for (const look of LOOKS) {
  for (const screen of SCREENS) {
    test(`${screen.name}, ${look.name}`, async ({ page }) => {
      await page.setViewportSize({ width: look.width, height: look.height });
      await page.emulateMedia({
        colorScheme: look.scheme,
        reducedMotion: "reduce",
      });
      await page.clock.setFixedTime(NOW);
      await authenticateAs(page, screen.role);
      await mockServerFunctions(page, {
        getAttentionStrip: null,
        listOvertimeToApprove: { items: [] },
        listUnconfirmedDays: { items: [] },
      });
      await page.goto(screen.path);
      await waitForScreen(page);
      await page.evaluate(() => document.fonts.ready);
      await expect(page.locator(".animate-spin")).toHaveCount(0);
      await expect(page).toHaveScreenshot(`${screen.name}-${look.name}.png`);
    });
  }
}
