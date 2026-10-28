import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  reporter: "list",
  use: {
    baseURL: "http://127.0.0.1:8123",
    trace: "off",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: "uv run --project ../backend python -m uavshield serve --port 8123 --static-dir dist",
    url: "http://127.0.0.1:8123/api/health",
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
