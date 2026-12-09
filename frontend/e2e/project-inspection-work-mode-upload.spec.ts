import fs from "node:fs/promises";
import path from "node:path";

import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

import { createProject, gotoWorkspace, seedActiveStandard, seedCatalog } from "./seed-helpers";
import { openExternalUpload } from "./workspace-helpers";

/**
 * 票 06：模式切換保留上傳目的地。
 *
 * 外部與本機各有一個工作跨越分開／一起檢測的切換；兩者都完成到入列時
 * 固定的舊作業。切換後的新批次只提供目前啟用的作業，停用作業的素材以
 * 可理解的標示呈現，並由檢測人員明確複製到目前作業。
 */
const parentRoot = path.resolve("test-results/e2e-mode-upload");
const TEST_ITEM = "6.1.2";

test.afterAll(async () => {
  await fs.rm(parentRoot, { recursive: true, force: true });
});

async function openModeTestItem(page: Page, projectPath: string): Promise<void> {
  await gotoWorkspace(page, projectPath);
  await page
    .getByRole("navigation", { name: "專案主導覽" })
    .getByRole("button", { name: "檢測作業", exact: true })
    .click();
  const inspectionNav = page.getByRole("navigation", { name: "章節與測項導覽" });
  await inspectionNav.getByRole("button", { name: "6 無人機系統" }).click();
  await inspectionNav.getByRole("button", { name: /6\.1\.2 地面站盤查/ }).click();
  await expect(page.getByRole("heading", { name: "測項 6.1.2 地面站盤查・UAV" })).toBeVisible();
}

async function switchMode(page: Page, label: string): Promise<void> {
  // 滑桿的 radio 由樣式覆蓋，直接點 label 文字才會命中實際可點區域。
  await page.getByRole("radio", { name: label }).click({ force: true });
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "確認切換" }).click();
  await expect(dialog).toBeHidden();
}

async function materialFiles(
  request: APIRequestContext,
  projectPath: string,
  target: string,
  includeInactive = false,
): Promise<Array<{ original_filename: string }>> {
  const response = await request.get("/api/inspection-work/materials", {
    params: {
      path: projectPath,
      test_item_id: TEST_ITEM,
      target,
      ...(includeInactive ? { include_inactive: "true" } : {}),
    },
  });
  expect(response.ok()).toBeTruthy();
  return ((await response.json()) as { files: Array<{ original_filename: string }> }).files;
}

test("外部與本機工作跨越模式切換後仍完成到原目的地，停用素材可明確複製", async ({
  browser,
  request,
}) => {
  test.setTimeout(300_000);
  await seedCatalog(request, {
    groupId: "e2e.modeupload.general",
    groupName: "E2E 模式切換一般",
    fieldId: "e2e.modeupload.client",
    fieldName: "E2E 模式切換委託單位",
    photoGroupId: "e2e.modeupload.photos",
    requiredPhotoGroups: 1,
  });
  const standardVersionId = await seedActiveStandard(
    request,
    "e2e-mode-upload",
    "E2E 模式切換規範",
    [
      {
        test_item_id: TEST_ITEM,
        name: "地面站盤查",
        targets: ["UAV", "GCS"],
        purpose: "確認地面站與機體設定",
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
    "模式切換上傳專案",
  );

  const desktop = await browser.newContext({ viewport: { width: 1600, height: 900 } });
  const desktopPage = await desktop.newPage();
  await gotoWorkspace(desktopPage, projectPath);

  // 取得外部上傳連結，外部頁使用獨立 BrowserContext 模擬另一台裝置。
  await openExternalUpload(desktopPage);
  const uploadUrl = await desktopPage
    .getByText(/\/upload\?token=/)
    .first()
    .textContent();
  expect(uploadUrl).toMatch(/^http:\/\/.+:\d+\/upload\?token=[0-9a-f]{64}$/);
  const qrDialog = desktopPage.getByRole("dialog", { name: "其他設備上傳" });
  await qrDialog.getByRole("button", { name: "關閉" }).click();
  await expect(qrDialog).toBeHidden();

  await openModeTestItem(desktopPage, projectPath);

  const external = await browser.newContext();
  const externalPage = await external.newPage();

  // 外部工作在分開檢測時入列，並在第一個區塊被攔住。
  let held = 0;
  let releaseExternal: () => void = () => undefined;
  const externalGate = new Promise<void>((resolve) => {
    releaseExternal = resolve;
  });
  await externalPage.route("**/upload/api/uploads/*/chunks*", async (route) => {
    held += 1;
    await externalGate;
    await route.continue();
  });

  await externalPage.goto(uploadUrl ?? "");
  await expect(externalPage.getByRole("heading", { name: "外部設備上傳" })).toBeVisible();
  await externalPage.getByLabel("檢測項目").selectOption(TEST_ITEM);
  await expect(externalPage.getByLabel("檢測對象作業")).toBeVisible();
  await externalPage.getByLabel("檢測對象作業").selectOption("UAV");
  await expect(externalPage.getByText("6.1.2 地面站盤查 · UAV")).toBeVisible();

  await externalPage
    .getByLabel("要上傳的檔案")
    .setInputFiles([
      { name: "外部切換前.bin", mimeType: "application/octet-stream", buffer: Buffer.alloc(10, 1) },
    ]);
  await expect(externalPage.getByText("外部切換前.bin", { exact: true })).toBeVisible();
  await expect.poll(() => held, { timeout: 30_000 }).toBeGreaterThanOrEqual(1);

  // 切換到一起去檢測：外部工作仍以 UAV 為固定目的地。
  await switchMode(desktopPage, "UAV＋GCS 共同檢測");
  await expect(
    desktopPage.getByRole("heading", { name: "測項 6.1.2 地面站盤查・UAV＋GCS" }),
  ).toBeVisible();

  releaseExternal();
  await expect(externalPage.getByText(/已上傳/)).toBeVisible({ timeout: 60_000 });
  await expect
    .poll(async () => (await materialFiles(request, projectPath, "UAV", true)).length, {
      timeout: 30_000,
    })
    .toBe(1);
  expect(await materialFiles(request, projectPath, "UAV_GCS")).toHaveLength(0);

  // 外部頁重新載入後，新批次只提供目前啟用的 UAV＋GCS。
  await externalPage.reload();
  await externalPage.getByLabel("檢測項目").selectOption(TEST_ITEM);
  await expect(externalPage.getByText("6.1.2 地面站盤查 · UAV＋GCS")).toBeVisible();
  await expect(externalPage.getByLabel("檢測對象作業")).toHaveCount(0);

  // 切回分開檢測，準備由本機入口在 UAV 入列一個工作。
  await switchMode(desktopPage, "UAV 與 GCS 分開檢測");
  await expect(
    desktopPage.getByRole("heading", { name: "測項 6.1.2 地面站盤查・UAV" }),
  ).toBeVisible();

  const materials = desktopPage.getByRole("region", { name: "素材區" });
  let releaseLocal: () => void = () => undefined;
  const localGate = new Promise<void>((resolve) => {
    releaseLocal = resolve;
  });
  let localHeld = 0;
  await desktopPage.route("**/api/inspection-work/material-uploads/*/chunks*", async (route) => {
    localHeld += 1;
    await localGate;
    await route.continue();
  });

  await materials
    .locator('input[type="file"]')
    .first()
    .setInputFiles({
      name: "本機切換前.bin",
      mimeType: "application/octet-stream",
      buffer: Buffer.alloc(10, 2),
    });
  await expect(materials.getByText("本機切換前.bin", { exact: true })).toBeVisible();
  await expect.poll(() => localHeld, { timeout: 30_000 }).toBeGreaterThanOrEqual(1);

  // 再切換到一起檢測：工作仍在背景傳輸並保持 UAV 目的地。
  await switchMode(desktopPage, "UAV＋GCS 共同檢測");
  await expect(
    desktopPage.getByRole("heading", { name: "測項 6.1.2 地面站盤查・UAV＋GCS" }),
  ).toBeVisible();
  releaseLocal();
  await expect
    .poll(async () => (await materialFiles(request, projectPath, "UAV", true)).length, {
      timeout: 60_000,
    })
    .toBe(2);
  expect(await materialFiles(request, projectPath, "UAV_GCS")).toHaveLength(0);

  // 停用作業以清楚標示呈現，且不被誤顯示為目前作業。
  const disabled = materials.getByRole("region", { name: "已停用作業的素材" });
  await expect(disabled).toBeVisible();
  await expect(disabled.getByRole("heading", { name: "UAV（已停用）" })).toBeVisible();
  const localRow = disabled.locator("li").filter({ hasText: "本機切換前.bin" });
  await expect(localRow).toBeVisible({ timeout: 15_000 });
  await expect(localRow.getByRole("button", { name: /複製/ })).toBeVisible();

  // 明確複製到目前作業：建立新素材，來源保留。
  await localRow.getByRole("button", { name: /複製/ }).click();
  await expect
    .poll(async () => (await materialFiles(request, projectPath, "UAV_GCS")).length, {
      timeout: 30_000,
    })
    .toBe(1);
  expect(await materialFiles(request, projectPath, "UAV_GCS")).toEqual([
    expect.objectContaining({ original_filename: "本機切換前.bin" }),
  ]);
  expect(await materialFiles(request, projectPath, "UAV", true)).toHaveLength(2);
  await materials.getByRole("button", { name: /^檔案室/ }).click();
  await expect(
    materials.getByRole("list", { name: "檔案室" }).getByText("檔案_001", { exact: true }),
  ).toBeVisible();

  await desktop.close();
  await external.close();
});
