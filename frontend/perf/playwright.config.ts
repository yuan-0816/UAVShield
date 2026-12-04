import { defineConfig, devices } from "@playwright/test";
import path from "node:path";

/**
 * Performance benchmark harness (not part of `pnpm test:e2e`).
 *
 * The default Playwright config only collects `frontend/e2e`, so specs here
 * stay out of CI. Run them explicitly:
 *
 *   pnpm --filter uavshield-frontend exec playwright test -c perf/playwright.config.ts
 */
const frontendRoot = path.resolve(import.meta.dirname, "..");
const perfPort = Number(process.env.PLAYWRIGHT_PORT ?? 8146);
const perfBaseUrl = `http://127.0.0.1:${perfPort}`;
const perfDataDir = path.resolve(frontendRoot, "test-results/perf-e2e-data");

export default defineConfig({
  testDir: "./specs",
  // Playwright empties its output directory at the start of every run. Keep the
  // benchmark JSON and generated sample under test-results/perf-canvas-images
  // across runs by pointing the disposable artifacts at a subdirectory.
  outputDir: path.resolve(frontendRoot, "test-results/perf-artifacts"),
  fullyParallel: false,
  workers: 1,
  forbidOnly: false,
  retries: 0,
  reporter: "list",
  timeout: 900_000,
  use: {
    baseURL: perfBaseUrl,
    trace: "off",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    cwd: frontendRoot,
    command: `node e2e/ensure-dist.mjs && node e2e/reset-data.mjs && uv run --project ../backend python -m uavshield --port ${perfPort} --static-dir dist`,
    url: `${perfBaseUrl}/api/health`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: { UAVSHIELD_DATA_DIR: perfDataDir },
  },
});
