import { defineConfig, devices } from "@playwright/test";
import path from "node:path";

const e2eDataDir = path.resolve("test-results/e2e-shared-data");
const e2ePort = Number(process.env.PLAYWRIGHT_PORT ?? 8123);
const e2eBaseUrl = `http://127.0.0.1:${e2ePort}`;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  reporter: "list",
  use: {
    baseURL: e2eBaseUrl,
    trace: "off",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    // ensure-dist 先確認 dist 比 src 新；過舊就重建，避免 E2E 對著舊畫面
    // 給出與目前程式碼無關的結果。
    command: `node e2e/ensure-dist.mjs && node e2e/reset-data.mjs && uv run --project ../backend python -m uavshield --port ${e2ePort} --static-dir dist`,
    url: `${e2eBaseUrl}/api/health`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: { UAVSHIELD_DATA_DIR: e2eDataDir },
  },
});
