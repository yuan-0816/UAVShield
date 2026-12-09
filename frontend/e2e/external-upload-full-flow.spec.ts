import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

import { devices, expect, test, type APIRequestContext, type Page } from "@playwright/test";

import { createProject, gotoWorkspace, seedActiveStandard, seedCatalog } from "./seed-helpers";
import { openExternalUpload } from "./workspace-helpers";

/**
 * 票 09：外部與背景上傳的全流程驗收。
 *
 * 這條 spec 以已建置前端、真實主要 FastAPI 與真實受限 ingress 執行，並用
 * 兩個獨立 BrowserContext 分別代表一般桌面視窗與無痕視窗（外部裝置）。
 * 桌面固定使用 `127.0.0.1` 入口，證明同一台電腦的一般與無痕工作階段可以
 * 完成可重複流程。Android Chrome 只做 Playwright 裝置模擬，不代表真實
 * 手機驗收；iPhone Safari 實機項目仍由使用者依驗收清單勾選。
 */
const parentRoot = path.resolve("test-results/e2e-external-full-flow");
const BIG_FILE = Buffer.alloc(1536 * 1024, 5);
const RESUME_BYTES = Buffer.from("0123456789");

test.afterAll(async () => {
  await fs.rm(parentRoot, { recursive: true, force: true });
});

function toolbar(page: Page) {
  return page.getByRole("toolbar", { name: "畫布工具列" });
}

async function openTestItem(page: Page, id: string, name: string): Promise<void> {
  await page
    .getByRole("navigation", { name: "專案主導覽" })
    .getByRole("button", { name: "檢測作業", exact: true })
    .click();
  const inspectionNav = page.getByRole("navigation", { name: "章節與測項導覽" });
  const item = inspectionNav.getByRole("button", { name: new RegExp(name) });
  if (!(await item.isVisible().catch(() => false))) {
    await inspectionNav.getByRole("button", { name: "6 無人機系統" }).click();
  }
  await item.click();
  await expect(
    page.getByRole("heading", { name: new RegExp(`測項 ${id.replaceAll(".", "\\.")} ${name}`) }),
  ).toBeVisible();
}

async function switchMode(page: Page, label: string): Promise<void> {
  await page.getByRole("radio", { name: label }).click({ force: true });
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "確認切換" }).click();
  await expect(dialog).toBeHidden();
}

async function openCenter(page: Page): Promise<void> {
  await page.getByRole("button", { name: "上傳中心", exact: true }).click();
  await expect(page.getByRole("region", { name: "全域上傳中心" })).toBeVisible();
}

async function closeCenter(page: Page): Promise<void> {
  await page.getByRole("button", { name: "上傳中心", exact: true }).click();
  await expect(page.getByRole("region", { name: "全域上傳中心" })).toBeHidden();
}

async function materialFiles(
  request: APIRequestContext,
  projectPath: string,
  testItemId: string,
  target: string,
  includeInactive = false,
): Promise<Array<{ original_filename: string }>> {
  const response = await request.get("/api/inspection-work/materials", {
    params: {
      path: projectPath,
      test_item_id: testItemId,
      target,
      ...(includeInactive ? { include_inactive: "true" } : {}),
    },
  });
  expect(response.ok()).toBeTruthy();
  return ((await response.json()) as { files: Array<{ original_filename: string }> }).files;
}

type ChunkHold = { count: number; gate: Promise<void> | null; release: () => void };

function newHold(): ChunkHold {
  const hold: ChunkHold = { count: 0, gate: null, release: () => undefined };
  hold.gate = new Promise<void>((resolve) => {
    hold.release = resolve;
  });
  return hold;
}

function armHold(hold: ChunkHold): void {
  hold.count = 0;
  hold.gate = new Promise<void>((resolve) => {
    hold.release = resolve;
  });
}

async function holdChunks(page: Page, pattern: string, hold: ChunkHold): Promise<void> {
  await page.route(pattern, async (route) => {
    hold.count += 1;
    if (hold.count > 1 && hold.gate !== null) await hold.gate;
    await route.continue();
  });
}

async function externalUploadUrl(page: Page): Promise<string> {
  await openExternalUpload(page);
  const dialog = page.getByRole("dialog", { name: "其他設備上傳" });
  await dialog.getByRole("combobox", { name: "上傳位址" }).click();
  await dialog.getByTitle("127.0.0.1").click();
  const url = await dialog
    .getByText(/\/upload\?token=/)
    .first()
    .textContent();
  expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/upload\?token=[0-9a-f]{64}$/);
  await dialog.getByRole("button", { name: "關閉" }).click();
  await expect(dialog).toBeHidden();
  return url ?? "";
}

test("桌面一般與無痕工作階段完成外部與本機上傳、續傳、模式切換與完成保護", async ({
  browser,
  request,
}) => {
  test.setTimeout(600_000);
  await seedCatalog(request, {
    groupId: "e2e.fullflow.general",
    groupName: "E2E 全流程一般",
    fieldId: "e2e.fullflow.client",
    fieldName: "E2E 全流程委託單位",
    photoGroupId: "e2e.fullflow.photos",
    requiredPhotoGroups: 1,
  });
  const standardVersionId = await seedActiveStandard(
    request,
    "e2e-external-full-flow",
    "E2E 全流程規範",
    [
      {
        test_item_id: "6.1.1",
        name: "機體盤查",
        targets: ["UAV"],
        purpose: "確認機體設定",
        method: "設定畫面核對",
        criteria: ["外觀無損傷"],
        criteria_logic: "AND",
      },
      {
        test_item_id: "6.1.2",
        name: "地面站盤查",
        targets: ["UAV", "GCS"],
        purpose: "確認地面站設定",
        method: "設定畫面核對",
        criteria: ["設定符合規範"],
        criteria_logic: "AND",
      },
    ],
  );
  const projectPath = await createProject(
    request,
    standardVersionId,
    path.join(parentRoot, "projects"),
    "全流程專案",
  );

  // A saved, fully valid work so completion can only be blocked by uploads.
  const saved = await request.put("/api/inspection-work/work", {
    data: {
      path: projectPath,
      test_item_id: "6.1.1",
      target: "UAV",
      expected_revision: 0,
      note: "",
      common_steps: [{ node_id: "step-1", kind: "operation", text: "查驗文件" }],
      scenarios: [
        {
          scenario_id: "scenario-1",
          name: "情境一",
          nodes: [
            { node_id: "scenario-1-entry", kind: "operation", text: "執行檢查" },
            {
              node_id: "scenario-1-result",
              kind: "result",
              text: "檢查通過",
              result_type: "pass",
            },
          ],
          connections: [
            {
              connection_id: "scenario-1-link",
              source_node_id: "scenario-1-entry",
              target_node_id: "scenario-1-result",
            },
          ],
          answers: {},
        },
      ],
      tools_state: "na",
      condition_values: { "0": true },
      period: { start: "2026-03-05T14:00:00+08:00", end: "2026-03-05T16:00:00+08:00" },
    },
  });
  expect(saved.ok(), await saved.text()).toBeTruthy();

  const desktop = await browser.newContext({ viewport: { width: 1600, height: 900 } });
  const desktopPage = await desktop.newPage();
  await gotoWorkspace(desktopPage, projectPath);

  // 固定 127.0.0.1 網址：重新開啟專案頁後仍是同一個 token。
  const uploadUrl = await externalUploadUrl(desktopPage);
  await desktopPage.reload();
  await expect(desktopPage.getByRole("heading", { name: "專案總覽" })).toBeVisible();
  expect(await externalUploadUrl(desktopPage)).toBe(uploadUrl);
  const token = new URL(uploadUrl).searchParams.get("token") ?? "";
  const ingressOrigin = new URL(uploadUrl).origin;

  // 第二個獨立 BrowserContext：無痕工作階段（外部裝置）。
  const incognito = await browser.newContext({ viewport: { width: 430, height: 900 } });
  const externalPage = await incognito.newPage();

  const externalHold = newHold();
  const localHold = newHold();
  await holdChunks(externalPage, "**/upload/api/uploads/*/chunks*", externalHold);
  await holdChunks(desktopPage, "**/api/inspection-work/material-uploads/*/chunks*", localHold);

  await openTestItem(desktopPage, "6.1.1", "機體盤查");
  await externalPage.goto(uploadUrl);
  await expect(externalPage.getByRole("heading", { name: "外部設備上傳" })).toBeVisible();
  await externalPage.getByLabel("檢測項目").selectOption("6.1.1");

  // 外部與本機同時上傳，切換測項前都停在傳輸中。
  await externalPage
    .getByLabel("要上傳的檔案")
    .setInputFiles([
      { name: "外部同時.bin", mimeType: "application/octet-stream", buffer: BIG_FILE },
    ]);
  await expect.poll(() => externalHold.count, { timeout: 30_000 }).toBeGreaterThanOrEqual(2);
  const materials = desktopPage.getByRole("region", { name: "素材區" });
  await materials
    .locator('input[type="file"]')
    .first()
    .setInputFiles([
      { name: "本機同時.bin", mimeType: "application/octet-stream", buffer: BIG_FILE },
    ]);
  await expect.poll(() => localHold.count, { timeout: 30_000 }).toBeGreaterThanOrEqual(2);

  await openTestItem(desktopPage, "6.1.2", "地面站盤查");
  await openCenter(desktopPage);
  const center = desktopPage.getByRole("region", { name: "全域上傳中心" });
  await expect(center.getByText("外部同時.bin")).toBeVisible();
  await expect(center.getByText("本機同時.bin")).toBeVisible();
  await expect(center.getByText("本機", { exact: true })).toBeVisible();
  await expect(center.getByText("裝置 1")).toBeVisible();
  await expect(center.getByText(/傳輸中 \d+%/).first()).toBeVisible();
  externalHold.release();
  localHold.release();
  await expect(center.getByText("成功").first()).toBeVisible({ timeout: 60_000 });
  await expect
    .poll(async () => (await materialFiles(request, projectPath, "6.1.1", "UAV")).length, {
      timeout: 60_000,
    })
    .toBe(2);
  await closeCenter(desktopPage);

  // 上傳中心暫停與繼續本機工作，已確認區塊不丟失。
  armHold(localHold);
  await materials
    .locator('input[type="file"]')
    .first()
    .setInputFiles([
      { name: "暫停本機.bin", mimeType: "application/octet-stream", buffer: BIG_FILE },
    ]);
  await expect.poll(() => localHold.count, { timeout: 30_000 }).toBeGreaterThanOrEqual(2);
  await openCenter(desktopPage);
  await expect(center.getByText("暫停本機.bin")).toBeVisible();
  await center.getByRole("button", { name: "暫停 暫停本機.bin" }).click();
  await expect(center.getByText(/已暫停 \d+%/)).toBeVisible();
  await center.getByRole("button", { name: "繼續 暫停本機.bin" }).click();
  await expect(center.getByText(/傳輸中 \d+%/).first()).toBeVisible();
  localHold.release();
  await expect(center.getByText("成功").first()).toBeVisible({ timeout: 60_000 });
  await expect
    .poll(async () => (await materialFiles(request, projectPath, "6.1.2", "UAV")).length, {
      timeout: 30_000,
    })
    .toBe(1);
  await closeCenter(desktopPage);

  // 重新整理後由伺服器列出未完成工作，重新選取原檔從已確認 offset 續傳。
  const fingerprint = crypto.createHash("sha256").update(RESUME_BYTES).digest("hex");
  const resumeJob = await request.post(`${ingressOrigin}/upload/api/uploads`, {
    headers: { "X-Upload-Token": token },
    multipart: {
      test_item_id: "6.1.2",
      target: "GCS",
      filename: "續傳.bin",
      content_type: "application/octet-stream",
      size_bytes: String(RESUME_BYTES.length),
      fingerprint,
    },
  });
  expect(resumeJob.ok()).toBeTruthy();
  const resumeId = ((await resumeJob.json()) as { upload_id: string }).upload_id;
  const firstHalf = await request.put(
    `${ingressOrigin}/upload/api/uploads/${resumeId}/chunks?offset=0`,
    {
      headers: { "X-Upload-Token": token, "Content-Type": "application/octet-stream" },
      data: RESUME_BYTES.subarray(0, 5),
    },
  );
  expect(firstHalf.ok()).toBeTruthy();
  await externalPage.reload();
  await externalPage.getByLabel("檢測項目").selectOption("6.1.2");
  const resumeRow = externalPage.getByRole("listitem").filter({ hasText: "續傳.bin" });
  await expect(resumeRow.getByText("待重新選取原檔")).toBeVisible();
  await expect(resumeRow.getByText("重新整理後保留 50%")).toBeVisible();
  await externalPage.getByLabel("重新選取 續傳.bin 的原檔").setInputFiles({
    name: "續傳.bin",
    mimeType: "application/octet-stream",
    buffer: RESUME_BYTES,
  });
  await expect(externalPage.getByText(/已上傳 檔案_001/)).toBeVisible({ timeout: 60_000 });

  // 模式切換：切換前的外部工作完成到原本的 UAV，新工作只能用 UAV＋GCS。
  armHold(externalHold);
  await externalPage.getByLabel("檢測項目").selectOption("6.1.2");
  await expect(externalPage.getByLabel("檢測對象作業")).toBeVisible();
  await externalPage.getByLabel("檢測對象作業").selectOption("UAV");
  await externalPage
    .getByLabel("要上傳的檔案")
    .setInputFiles([
      { name: "切換前.bin", mimeType: "application/octet-stream", buffer: BIG_FILE },
    ]);
  await expect.poll(() => externalHold.count, { timeout: 30_000 }).toBeGreaterThanOrEqual(2);
  await switchMode(desktopPage, "UAV＋GCS 共同檢測");
  await expect(
    desktopPage.getByRole("heading", { name: "測項 6.1.2 地面站盤查・UAV＋GCS" }),
  ).toBeVisible();
  externalHold.release();
  await expect(externalPage.getByText(/已上傳 檔案_001/)).toBeVisible({ timeout: 60_000 });
  await expect
    .poll(async () => (await materialFiles(request, projectPath, "6.1.2", "UAV", true)).length, {
      timeout: 30_000,
    })
    .toBe(2);
  expect(await materialFiles(request, projectPath, "6.1.2", "UAV_GCS")).toHaveLength(0);

  await openCenter(desktopPage);
  const switchedRow = center.getByRole("listitem").filter({ hasText: "切換前.bin" });
  await expect(switchedRow).toBeVisible();
  await expect(switchedRow.getByText("6.1.2 地面站盤查 · UAV", { exact: false })).toBeVisible();
  await expect(switchedRow.getByText("（已停用）")).toBeVisible();
  await closeCenter(desktopPage);

  await externalPage.reload();
  await externalPage.getByLabel("檢測項目").selectOption("6.1.2");
  await expect(externalPage.getByText("6.1.2 地面站盤查 · UAV＋GCS")).toBeVisible();
  await expect(externalPage.getByLabel("檢測對象作業")).toHaveCount(0);

  // 遠端取消：外部頁收到明確原因，且不提供自動重試。
  armHold(externalHold);
  await externalPage
    .getByLabel("要上傳的檔案")
    .setInputFiles([
      { name: "遠端取消.bin", mimeType: "application/octet-stream", buffer: BIG_FILE },
    ]);
  await expect.poll(() => externalHold.count, { timeout: 30_000 }).toBeGreaterThanOrEqual(2);
  await openCenter(desktopPage);
  await expect(center.getByText("遠端取消.bin")).toBeVisible({ timeout: 30_000 });
  await center.getByRole("button", { name: "取消 遠端取消.bin" }).click();
  const cancelDialog = desktopPage.getByRole("dialog");
  await expect(cancelDialog.getByText(/尚未提交的內容/)).toBeVisible();
  await cancelDialog.getByRole("button", { name: "確認取消" }).click();
  await expect(center.getByText("由檢測人員取消")).toBeVisible({ timeout: 30_000 });
  await expect(externalPage.getByText("由檢測人員取消")).toBeVisible({ timeout: 30_000 });
  const cancelledRow = externalPage.getByRole("listitem").filter({ hasText: "遠端取消.bin" });
  await expect(cancelledRow.getByRole("button", { name: /重新上傳/ })).toHaveCount(0);
  externalHold.release();
  await closeCenter(desktopPage);

  // 完成檢測警告、暫停接收、批次取消與原子完成。
  await openTestItem(desktopPage, "6.1.1", "機體盤查");
  armHold(externalHold);
  await externalPage.getByLabel("檢測項目").selectOption("6.1.1");
  await externalPage
    .getByLabel("要上傳的檔案")
    .setInputFiles([
      { name: "完成前等待.bin", mimeType: "application/octet-stream", buffer: BIG_FILE },
    ]);
  await expect.poll(() => externalHold.count, { timeout: 30_000 }).toBeGreaterThanOrEqual(2);

  const complete = toolbar(desktopPage).getByRole("button", { name: "完成檢測" });
  await expect(complete).toBeEnabled();
  await complete.click();
  const warning = desktopPage.getByRole("dialog", { name: "未完成上傳" });
  await expect(warning).toBeVisible();
  await expect(warning.getByText("完成前等待.bin")).toBeVisible();
  await expect(warning.getByText("傳輸中")).toBeVisible();

  await warning.getByRole("button", { name: "暫停接收" }).click();
  await expect(warning.getByRole("button", { name: "恢復接收" })).toBeVisible();
  await externalPage
    .getByLabel("要上傳的檔案")
    .setInputFiles([
      { name: "暫停後加入.bin", mimeType: "application/octet-stream", buffer: BIG_FILE },
    ]);
  await expect(
    externalPage.getByText("檢測人員已暫停此作業接收新的外部上傳，請稍後再試"),
  ).toBeVisible({ timeout: 30_000 });

  await warning.getByRole("button", { name: "取消未完成" }).click();
  const cancelAll = desktopPage.getByRole("dialog", { name: "取消未完成上傳？" });
  await expect(cancelAll.getByText(/尚未提交的內容/)).toBeVisible();
  await cancelAll.getByRole("button", { name: "確認取消" }).click();
  await expect
    .poll(
      async () => {
        const response = await request.get("/api/projects/upload-jobs", {
          params: { path: projectPath },
        });
        const jobs = (
          (await response.json()) as {
            jobs: Array<{ test_item_id: string; target: string; status: string }>;
          }
        ).jobs;
        return jobs.filter(
          (job) =>
            job.test_item_id === "6.1.1" &&
            job.target === "UAV" &&
            ["pending", "uploading", "ready", "verifying", "paused", "failed"].includes(job.status),
        ).length;
      },
      { timeout: 30_000 },
    )
    .toBe(0);

  await toolbar(desktopPage).getByRole("button", { name: "完成檢測" }).click();
  await expect(desktopPage.getByText("完成檢測成功，本作業已鎖定")).toBeVisible({
    timeout: 30_000,
  });
  const completed = await request.get("/api/inspection-work/work", {
    params: { path: projectPath, test_item_id: "6.1.1", target: "UAV" },
  });
  expect(completed.ok()).toBeTruthy();
  expect(((await completed.json()) as { status: string }).status).toBe("completed");

  externalHold.release();
  await incognito.close();
  await desktop.close();
});

test("Android Chrome 僅以裝置模擬驗證外部上傳頁的手機版面與選檔入口", async ({
  browser,
  request,
}) => {
  test.setTimeout(180_000);
  await seedCatalog(request, {
    groupId: "e2e.fullflow.mobile",
    groupName: "E2E 全流程手機",
    fieldId: "e2e.fullflow.mobile.client",
    fieldName: "E2E 全流程手機委託單位",
    photoGroupId: "e2e.fullflow.mobile.photos",
    requiredPhotoGroups: 1,
  });
  const standardVersionId = await seedActiveStandard(
    request,
    "e2e-external-full-flow-mobile",
    "E2E 全流程手機規範",
    [
      {
        test_item_id: "6.1.1",
        name: "機體盤查",
        targets: ["UAV"],
        purpose: "確認機體設定",
        method: "設定畫面核對",
        criteria: ["外觀無損傷"],
        criteria_logic: "AND",
      },
    ],
  );
  const projectPath = await createProject(
    request,
    standardVersionId,
    path.join(parentRoot, "mobile-projects"),
    "全流程手機專案",
  );

  const desktop = await browser.newContext();
  const desktopPage = await desktop.newPage();
  await gotoWorkspace(desktopPage, projectPath);
  const uploadUrl = await externalUploadUrl(desktopPage);

  // Playwright 的 Pixel 7 裝置設定只模擬 Android Chrome 的視窗、DPR 與
  // 觸控行為；這不是真實 Android 實機驗收。
  const android = await browser.newContext({ ...devices["Pixel 7"] });
  const androidPage = await android.newPage();
  await androidPage.goto(uploadUrl);
  await expect(androidPage.getByRole("heading", { name: "外部設備上傳" })).toBeVisible();
  expect(androidPage.viewportSize()?.width ?? 0).toBeLessThan(500);
  const horizontalOverflow = await androidPage.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(horizontalOverflow).toBeLessThanOrEqual(1);
  await expect(androidPage.getByLabel("拍照選檔")).toHaveAttribute("capture", "environment");
  await expect(androidPage.getByLabel("相簿選檔")).toHaveAttribute("multiple", "");
  await expect(androidPage.getByLabel("要上傳的檔案")).toHaveAttribute("multiple", "");
  await androidPage.getByLabel("檢測項目").selectOption("6.1.1");

  let chunks = 0;
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await androidPage.route("**/upload/api/uploads/*/chunks*", async (route) => {
    chunks += 1;
    if (chunks > 1) await gate;
    await route.continue();
  });
  await androidPage
    .getByLabel("相簿選檔")
    .setInputFiles([{ name: "手機相簿.png", mimeType: "image/png", buffer: BIG_FILE }]);
  const pauseButton = androidPage.getByRole("button", { name: "暫停 手機相簿.png" });
  await expect(pauseButton).toBeVisible();
  const box = await pauseButton.boundingBox();
  expect(box?.width ?? 0).toBeGreaterThanOrEqual(43.5);
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(43.5);
  release();

  await android.close();
  await desktop.close();
});
