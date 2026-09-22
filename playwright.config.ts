import { defineConfig, devices } from "@playwright/test";

/**
 * Playwright Test Configuration for Daily Check-In
 * Covers E2E User Journeys (Tier 3, ~5%) and Accessibility Testing (NFR-7)
 */
export default defineConfig({
  testDir: "./tests",
  testMatch: ["**/*.spec.ts"],
  timeout: 45_000,
  expect: {
    timeout: 15_000,
  },
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: [
    ["list"],
    ["html", { outputFolder: "playwright-report", open: "never" }],
  ],

  use: {
    baseURL: process.env.BASE_URL || "http://localhost:8080",
    trace: "on-first-retry",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
  },

  projects: [
    {
      name: "e2e-chromium",
      use: { ...devices["Desktop Chrome"] },
      grepInvert: /@flaky|@quarantine/,
    },
    {
      name: "quarantine",
      use: { ...devices["Desktop Chrome"] },
      grep: /@flaky|@quarantine/,
    },
  ],

  webServer: {
    command: "bun run dev",
    port: 8080,
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
