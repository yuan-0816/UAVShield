import fs from "node:fs/promises";
import path from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { createProject, gotoWorkspace, seedActiveStandard, seedCatalog } from "./seed-helpers";
import { openExternalUpload } from "./workspace-helpers";

/**
 * 票 08：完成檢測的未完成上傳保護。
 *
 * 主工作區與另一個 BrowserContext 模擬的外部裝置共用同一份上傳狀態：
 * 完成按鈕保持可點，後端原子重查發現未完成上傳時回傳警告；檢測人員從
 * 工具列警告前往上傳中心取消該工作後，同一個按鈕可以成功完成檢測。
 */
const parentRoot = path.resolve("test-results/e2e-upload-guard");
const FILENAME = "等待中的外部檔.bin";
const BIG_FILE = Buffer.alloc(1536 * 1024, 9);

test.afterAll(async () => {
  await fs.rm(parentRoot, { recursive: true, force: true });
});

function toolbar(page: Page) {
  return page.getByRole("toolbar", { name: "畫布工具列" });
}

async function openInspectionWork(page: Page): Promise<void> {
  await page
    .getByRole("navigation", { name: "專案主導覽" })
    .getByRole("button", { name: "檢測作業", exact: true })
    .click();
  const inspectionNav = page.getByRole("navigation", { name: "章節與測項導覽" });
  const item = inspectionNav.getByRole("button", { name: /機體盤查/ });
  if (!(await item.isVisible().catch(() => false))) {
    await inspectionNav.getByRole("button", { name: "6 無人機系統" }).click();
  }
  await item.click();
  await expect(page.getByRole("heading", { name: "測項 6.1.1 機體盤查・UAV" })).toBeVisible();
}

test("未完成上傳阻擋完成檢測，從工具列前往上傳中心取消後可完成", async ({ browser, request }) => {
  test.setTimeout(300_000);
  await seedCatalog(request, {
    groupId: "e2e.uploadguard.general",
    groupName: "E2E 上傳保護一般",
    fieldId: "e2e.uploadguard.client",
    fieldName: "E2E 上傳保護委託單位",
    photoGroupId: "e2e.uploadguard.photos",
    requiredPhotoGroups: 1,
  });
  const standardVersionId = await seedActiveStandard(
    request,
    "e2e-upload-guard",
    "E2E 上傳保護規範",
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
    path.join(parentRoot, "projects"),
    "上傳保護專案",
  );

  // A saved, fully valid work: completion can only be blocked by uploads.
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

  // The header entry is available from the overview before entering the work.
  await openExternalUpload(desktopPage);
  const uploadUrl = await desktopPage
    .getByText(/\/upload\?token=/)
    .first()
    .textContent();
  expect(uploadUrl).toMatch(/^http:\/\/.+:\d+\/upload\?token=[0-9a-f]{64}$/);
  const qrDialog = desktopPage.getByRole("dialog", { name: "其他設備上傳" });
  await qrDialog.getByRole("button", { name: "關閉" }).click();
  await expect(qrDialog).toBeHidden();
  await openInspectionWork(desktopPage);

  const external = await browser.newContext();
  const externalPage = await external.newPage();
  let chunks = 0;
  let releaseHold: () => void = () => undefined;
  const holdGate = new Promise<void>((resolve) => {
    releaseHold = resolve;
  });
  await externalPage.route("**/upload/api/uploads/*/chunks*", async (route) => {
    chunks += 1;
    if (chunks > 1) await holdGate;
    await route.continue();
  });
  await externalPage.goto(uploadUrl ?? "");
  await expect(externalPage.getByRole("heading", { name: "外部設備上傳" })).toBeVisible();
  await externalPage.getByLabel("檢測項目").selectOption("6.1.1");
  await externalPage
    .getByLabel("要上傳的檔案")
    .setInputFiles([{ name: FILENAME, mimeType: "application/octet-stream", buffer: BIG_FILE }]);
  await expect.poll(() => chunks, { timeout: 30_000 }).toBeGreaterThanOrEqual(2);

  // The completion button stays clickable; the backend refusal opens the
  // toolbar warning instead of locking the work.
  const complete = toolbar(desktopPage).getByRole("button", { name: "完成檢測" });
  await expect(complete).toBeEnabled();
  await complete.click();
  const warning = desktopPage.getByRole("dialog", { name: "未完成上傳" });
  await expect(warning).toBeVisible();
  await expect(warning.getByText(FILENAME)).toBeVisible();
  await expect(warning.getByText("傳輸中")).toBeVisible();

  // From the warning to the project upload centre.
  await warning.getByRole("button", { name: "查看上傳中心" }).click();
  const center = desktopPage.getByRole("region", { name: "全域上傳中心" });
  await expect(center).toBeVisible();
  await expect(center.getByText(FILENAME)).toBeVisible();

  await center.getByRole("button", { name: `取消 ${FILENAME}` }).click();
  const cancelConfirm = desktopPage.locator(".ant-modal").filter({ hasText: "尚未提交的內容" });
  await expect(cancelConfirm).toBeVisible();
  await cancelConfirm.getByRole("button", { name: "確認取消" }).click();
  await expect(center.getByText("由檢測人員取消")).toBeVisible({ timeout: 30_000 });

  // Close the centre and complete through the same button.
  await desktopPage.getByRole("button", { name: "上傳中心", exact: true }).click();
  await expect(center).toBeHidden();
  await toolbar(desktopPage).getByRole("button", { name: "完成檢測" }).click();
  await expect(desktopPage.getByText("完成檢測成功，本作業已鎖定")).toBeVisible();

  releaseHold();
  await external.close();
  await desktop.close();
});
