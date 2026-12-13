import { defineConfig, devices } from "@playwright/test";

const PORT = process.env.E2E_APP_PORT || "3100";
// The full suite runs in Chromium; the engines and phone profiles below run the cross-browser journey
// (e2e/cross-browser.spec.mjs). Set E2E_CHROMIUM_ONLY=1 to skip the extra engines when they are not installed.
const crossBrowser = /cross-browser\.spec\.mjs$/;

const extra = process.env.E2E_CHROMIUM_ONLY
  ? []
  : [
      { name: "firefox", use: { ...devices["Desktop Firefox"] }, testMatch: crossBrowser },
      { name: "webkit", use: { ...devices["Desktop Safari"] }, testMatch: crossBrowser },
      { name: "android-chrome", use: { ...devices["Pixel 7"] }, testMatch: crossBrowser },
      { name: "iphone-safari", use: { ...devices["iPhone 14"] }, testMatch: crossBrowser },
    ];

export default defineConfig({
  testDir: "./e2e",
  testMatch: /.*\.spec\.mjs/,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  workers: 1, // one shared in-memory mock backend
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: `http://localhost:${PORT}`,
    locale: "ar",
    trace: "off",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { browserName: "chromium" }, testIgnore: crossBrowser }, ...extra],
});
