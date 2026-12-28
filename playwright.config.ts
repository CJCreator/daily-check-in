import { defineConfig, devices } from "@playwright/test";

/**
 * Placeholder backend for the browser specs. The fixtures in tests/fixtures answer every request to a
 * `*.supabase.co` host with mock data, so the app boots and the specs run with no Supabase project,
 * no Docker and no network. Only applied when no real Supabase settings are present, so the local
 * e2e stack (scripts/e2e) keeps its own URLs. The host is a placeholder, never a real project.
 */
const MOCK_SUPABASE_PROJECT = "mockproject";
if (!process.env.SUPABASE_URL && !process.env.VITE_SUPABASE_URL) {
  const mockUrl = `https://${MOCK_SUPABASE_PROJECT}.supabase.co`;
  process.env.SUPABASE_URL = mockUrl;
  process.env.VITE_SUPABASE_URL = mockUrl;
  process.env.SUPABASE_PUBLISHABLE_KEY ??= "mock-publishable-key";
  process.env.VITE_SUPABASE_PUBLISHABLE_KEY ??= "mock-publishable-key";
  process.env.VITE_SUPABASE_PROJECT_ID ??= MOCK_SUPABASE_PROJECT;
}

/** Specs that run only in the 360px "mobile" project. */
const PHONE_SPECS = [
  "**/tests/e2e/mobile/**/*.spec.ts",
  "**/tests/a11y/mobile-core.spec.ts",
];

/** Screenshot comparisons. They have their own project so no other run can fail on a pixel. */
const VISUAL_SPECS = ["**/tests/visual/**/*.spec.ts"];

/**
 * Playwright Test Configuration for Daily Check-In
 * Covers E2E User Journeys (Tier 3, ~5%) and Accessibility Testing (NFR-7)
 */
export default defineConfig({
  testDir: "./tests",
  testMatch: ["**/*.spec.ts"],
  // The dev server compiles each route the first time it is visited (19 s for /requests), so the
  // first navigation of a run used to time out and axe scanned the loading skeleton. Visit every
  // route once, best-effort, before the tests start.
  globalSetup: "./tests/fixtures/global-warmup.ts",
  // Headroom for the dev server under four parallel workers; a screen renders in about 2 s when idle.
  timeout: 90_000,
  expect: {
    timeout: 15_000,
    // threshold: how different one pixel's colour may be (absorbs anti-aliasing).
    // maxDiffPixels: how many pixels may differ. A count, not a share of the page, so a small
    // broken control on a large screen still fails.
    toHaveScreenshot: {
      threshold: 0.05,
      maxDiffPixels: 60,
      animations: "disabled",
      caret: "hide",
      scale: "css",
    },
  },
  snapshotPathTemplate: "{testDir}/visual/baselines/{arg}-{platform}{ext}",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  // Two workers keeps the full E2E + a11y run inside the CI job budget on a 2-core runner while
  // still exercising the app under concurrency, as four local workers do.
  workers: process.env.CI ? 2 : undefined,
  reporter: [
    ["list"],
    ["html", { outputFolder: "playwright-report", open: "never" }],
  ],

  use: {
    baseURL: process.env.BASE_URL || "http://localhost:8080",
    // The product is IST-only; pin the browser clock zone so a developer's machine and CI agree
    // on what "today" is.
    timezoneId: "Asia/Kolkata",
    trace: "on-first-retry",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
  },

  projects: [
    {
      name: "e2e-chromium",
      use: { ...devices["Desktop Chrome"] },
      testIgnore: [...PHONE_SPECS, ...VISUAL_SPECS],
      grepInvert: /@flaky|@quarantine/,
    },
    {
      name: "quarantine",
      use: { ...devices["Desktop Chrome"] },
      testIgnore: [...PHONE_SPECS, ...VISUAL_SPECS],
      grep: /@flaky|@quarantine/,
    },
    {
      // A 360px-wide phone (check-in, leave request, payslip, approvals): the layout checks in
      // tests/e2e/mobile and the accessibility scan of the same screens. Run with --project=mobile.
      name: "mobile",
      use: {
        ...devices["Pixel 5"],
        viewport: { width: 360, height: 740 },
      },
      testMatch: PHONE_SPECS,
      grepInvert: /@flaky|@quarantine/,
    },
    {
      // Run with `bun run test:visual`. Accept intended changes with `bun run test:visual:update`
      // and review the changed images like code.
      name: "visual",
      use: { ...devices["Desktop Chrome"] },
      testMatch: VISUAL_SPECS,
    },
  ],

  webServer: {
    command: "bun run dev",
    port: 8080,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
