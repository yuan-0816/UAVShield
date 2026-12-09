import fs from "node:fs/promises";
import path from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { createProject, gotoWorkspace, seedActiveStandard, seedCatalog } from "./seed-helpers";
import { openExternalUpload } from "./workspace-helpers";

/**
 * 票 07：專案頁首的全域上傳中心。
 *
 * 主工作區與另一個 BrowserContext 模擬的外部裝置共用同一份上傳狀態：
 * 中心在切換測項後仍顯示所有來源與即時進度，檢測人員可遠端取消，外部頁
 * 立即看到原因；長檔名不擠壓版面，完成紀錄可以清除。
 */
const parentRoot = path.resolve("test-results/e2e-upload-center");
const LONG_FILENAME =
  "2026-12-09_UAV_飛控系統機身序號與韌體版本確認照片_原始檔_不可壓縮_完整名稱.bin";
const BIG_FILE = Buffer.alloc(1536 * 1024, 7);

test.afterAll(async () => {
  await fs.rm(parentRoot, { recursive: true, force: true });
});

async function openCenter(page: Page): Promise<void> {
  await page.getByRole("button", { name: "上傳中心", exact: true }).click();
  await expect(page.getByRole("region", { name: "全域上傳中心" })).toBeVisible();
}

async function openTestItem(page: Page, testItemId: string): Promise<void> {
  await page
    .getByRole("navigation", { name: "專案主導覽" })
    .getByRole("button", { name: "檢測作業", exact: true })
    .click();
  const inspectionNav = page.getByRole("navigation", { name: "章節與測項導覽" });
  const item = inspectionNav.getByRole("button", { name: new RegExp(testItemId) });
  // The chapter keeps its expanded state between visits; only expand it when
  // the requested test item is not on screen, never toggle it closed.
  if (!(await item.isVisible().catch(() => false))) {
    await inspectionNav.getByRole("button", { name: "6 無人機系統" }).click();
  }
  await item.click();
}

test("上傳中心彙整本機與外部裝置，跨測項顯示即時進度並可遠端取消與清除紀錄", async ({
  browser,
  request,
}) => {
  test.setTimeout(300_000);
  await seedCatalog(request, {
    groupId: "e2e.uploadcenter.general",
    groupName: "E2E 上傳中心一般",
    fieldId: "e2e.uploadcenter.client",
    fieldName: "E2E 上傳中心委託單位",
    photoGroupId: "e2e.uploadcenter.photos",
    requiredPhotoGroups: 1,
  });
  const standardVersionId = await seedActiveStandard(
    request,
    "e2e-upload-center",
    "E2E 上傳中心規範",
    [
      {
        test_item_id: "6.1.1",
        name: "機體盤查",
        targets: ["UAV"],
        purpose: "確認機體設定",
        method: "設定畫面核對",
        criteria: ["設定符合規範"],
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
    "上傳中心專案",
  );

  const desktop = await browser.newContext({ viewport: { width: 1600, height: 900 } });
  const desktopPage = await desktop.newPage();
  await gotoWorkspace(desktopPage, projectPath);

  await openExternalUpload(desktopPage);
  const uploadUrl = await desktopPage
    .getByText(/\/upload\?token=/)
    .first()
    .textContent();
  expect(uploadUrl).toMatch(/^http:\/\/.+:\d+\/upload\?token=[0-9a-f]{64}$/);
  const qrDialog = desktopPage.getByRole("dialog", { name: "其他設備上傳" });
  await qrDialog.getByRole("button", { name: "關閉" }).click();
  await expect(qrDialog).toBeHidden();

  const external = await browser.newContext();
  const externalPage = await external.newPage();

  let chunks = 0;
  let holdAfter = 1;
  let releaseHold: () => void = () => undefined;
  let holdGate = new Promise<void>((resolve) => {
    releaseHold = resolve;
  });
  await externalPage.route("**/upload/api/uploads/*/chunks*", async (route) => {
    chunks += 1;
    if (chunks > holdAfter) await holdGate;
    await route.continue();
  });

  await externalPage.goto(uploadUrl ?? "");
  await expect(externalPage.getByRole("heading", { name: "外部設備上傳" })).toBeVisible();
  await externalPage.getByLabel("檢測項目").selectOption("6.1.1");
  await externalPage
    .getByLabel("要上傳的檔案")
    .setInputFiles([
      { name: LONG_FILENAME, mimeType: "application/octet-stream", buffer: BIG_FILE },
    ]);

  // 第一個區塊已確認，第二個被攔住：中心應顯示外部來源與即時進度。
  await expect.poll(() => chunks, { timeout: 30_000 }).toBeGreaterThanOrEqual(2);
  await openCenter(desktopPage);
  const center = desktopPage.getByRole("region", { name: "全域上傳中心" });
  await expect(center.getByRole("listitem")).toHaveCount(1);
  await expect(center.getByText("裝置 1")).toBeVisible();
  await expect(center.getByText("6.1.1 機體盤查 · UAV")).toBeVisible();
  await expect(center.getByText(/傳輸中 \d+%/)).toBeVisible();

  // 長檔名單行省略，title 保留完整名稱。
  const longName = center.getByLabel(LONG_FILENAME, { exact: true });
  await expect(longName).toBeVisible();
  await expect(longName).toHaveAttribute("title", LONG_FILENAME);

  // 切換測項：入口與工作都還在，工作仍屬原本的 6.1.1。
  await openTestItem(desktopPage, "6\\.1\\.2");
  await expect(
    desktopPage.getByRole("heading", { name: "測項 6.1.2 地面站盤查・UAV" }),
  ).toBeVisible();
  await openCenter(desktopPage);
  await expect(center.getByText("裝置 1")).toBeVisible();
  await expect(center.getByText("6.1.1 機體盤查 · UAV")).toBeVisible();

  // 放行後外部頁完成，中心以同一份狀態顯示成功。
  releaseHold();
  await expect(externalPage.getByText(/已上傳/)).toBeVisible({ timeout: 60_000 });
  await expect(center.getByText("成功")).toBeVisible({ timeout: 30_000 });

  // 清除已完成紀錄：列表清空，徽章消失。
  await center.getByRole("button", { name: "清除已完成紀錄" }).click();
  await expect(center.getByText("目前沒有上傳工作")).toBeVisible();

  // 第二個檔案由檢測人員遠端取消。
  chunks = 0;
  holdAfter = 0;
  holdGate = new Promise<void>((resolve) => {
    releaseHold = resolve;
  });
  await openTestItem(desktopPage, "6\\.1\\.1");
  await openCenter(desktopPage);
  await externalPage.getByLabel("檢測項目").selectOption("6.1.1");
  await externalPage
    .getByLabel("要上傳的檔案")
    .setInputFiles([
      { name: "遠端取消.bin", mimeType: "application/octet-stream", buffer: BIG_FILE },
    ]);
  await expect(center.getByText("遠端取消.bin")).toBeVisible({ timeout: 30_000 });

  await center.getByRole("button", { name: "取消 遠端取消.bin" }).click();
  const confirm = desktopPage.getByRole("dialog");
  await expect(confirm.getByText(/尚未提交的內容/)).toBeVisible();
  await confirm.getByRole("button", { name: "確認取消" }).click();

  // 外部頁在輪詢後顯示明確原因，且不提供自動重試。
  await expect(externalPage.getByText("由檢測人員取消")).toBeVisible({ timeout: 30_000 });
  const cancelledRow = externalPage.getByRole("listitem").filter({ hasText: "遠端取消.bin" });
  await expect(cancelledRow.getByRole("button", { name: /重新上傳/ })).toHaveCount(0);

  // 取消只清除未提交內容：第一個檔案仍是已登錄素材。
  const materials = await request.get("/api/inspection-work/materials", {
    params: { path: projectPath, test_item_id: "6.1.1", target: "UAV" },
  });
  expect(materials.ok()).toBeTruthy();
  expect(((await materials.json()) as { files: unknown[] }).files).toHaveLength(1);

  // 已取消紀錄可被清除，列表回到空。
  await expect(center.getByRole("listitem")).toHaveCount(1);
  await center.getByRole("button", { name: "清除已完成紀錄" }).click();
  await expect(center.getByText("目前沒有上傳工作")).toBeVisible();

  releaseHold();
  await external.close();
  await desktop.close();
});
