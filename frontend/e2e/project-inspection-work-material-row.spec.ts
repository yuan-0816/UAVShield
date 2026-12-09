import fs from "node:fs/promises";
import path from "node:path";

import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

import { createProject, gotoWorkspace, seedActiveStandard, seedCatalog } from "./seed-helpers";

/**
 * 票 04：照片縮圖檢視與整列拖曳。
 *
 * 只有成功渲染的縮圖按鈕會直接開啟既有檢視器；名稱、狀態、描述與列內空白
 * 不再開啟。整列仍是可聚焦、可右鍵、可鍵盤操作與可拖曳的素材列，拖到操作
 * 節點仍建立既有圖組關聯。缺檔照片沒有縮圖目標，但仍可從選單嘗試檢視。
 */
const parentRoot = path.resolve("test-results/e2e-material-row");

/** 真實的 1x1 PNG，讓後端圖片管線實際產生縮圖與顯示副本。 */
const PNG_BYTES = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);

test.afterAll(async () => {
  await fs.rm(parentRoot, { recursive: true, force: true });
  // 本檔的 seedCatalog 會補照片組，結束後讓共用目錄回到預設。
  await fs.rm(path.resolve("test-results/e2e-shared-data/project-information/catalog.json"), {
    force: true,
  });
});

async function openInspectionWork(
  page: Page,
  request: APIRequestContext,
  names: { standardId: string; standardName: string; projectName: string },
): Promise<string> {
  await seedCatalog(request, {
    groupId: "e2e.materialrow.general",
    groupName: "E2E 素材列一般",
    fieldId: "e2e.materialrow.client",
    fieldName: "E2E 素材列委託單位",
    photoGroupId: "e2e.materialrow.photos",
    requiredPhotoGroups: 1,
  });
  const standardVersionId = await seedActiveStandard(
    request,
    names.standardId,
    names.standardName,
    [
      {
        test_item_id: "6.1.1",
        name: "機體盤查",
        targets: ["UAV"],
        purpose: "確認機體外觀與隨附文件",
        method: "目視檢查與文件核對",
        criteria: ["外觀無損傷"],
        criteria_logic: "AND",
      },
    ],
  );
  const projectPath = await createProject(
    request,
    standardVersionId,
    path.join(parentRoot, "projects"),
    names.projectName,
  );

  await gotoWorkspace(page, projectPath);
  await page
    .getByRole("navigation", { name: "專案主導覽" })
    .getByRole("button", { name: "檢測作業", exact: true })
    .click();
  const inspectionNav = page.getByRole("navigation", { name: "章節與測項導覽" });
  await inspectionNav.getByRole("button", { name: "6 無人機系統" }).click();
  await inspectionNav.getByRole("button", { name: /機體盤查/ }).click();
  await expect(page.getByRole("heading", { name: "測項 6.1.1 機體盤查・UAV" })).toBeVisible();
  return projectPath;
}

async function uploadPhoto(page: Page, fileName: string, displayName: string): Promise<void> {
  const materials = page.getByRole("region", { name: "素材區" });
  const uploadResponse = page.waitForResponse(
    (response) => response.url().includes("/api/inspection-work/materials/upload"),
    { timeout: 20_000 },
  );
  await materials.locator('input[type="file"]').first().setInputFiles({
    name: fileName,
    mimeType: "image/png",
    buffer: PNG_BYTES,
  });
  expect((await uploadResponse).ok()).toBeTruthy();
  await expect(materials.getByText(displayName, { exact: true })).toBeVisible();
}

function photoRow(page: Page, displayName = "照片_001"): ReturnType<Page["locator"]> {
  return page
    .getByRole("region", { name: "素材區" })
    .locator(".inspection-material-row")
    .filter({ hasText: displayName })
    .first();
}

test("照片列只有縮圖開啟檢視器，列內文字與空白不開啟，右鍵與鍵盤仍可檢視並可整列拖入節點", async ({
  page,
  request,
}) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1600, height: 900 });
  await openInspectionWork(page, request, {
    standardId: "e2e-material-row",
    standardName: "E2E 素材列規範",
    projectName: "素材列互動專案",
  });
  await uploadPhoto(page, "列互動照片.png", "照片_001");

  const row = photoRow(page);
  await expect(row).toBeVisible();

  // 縮圖是真正的按鈕，帶可存取名稱。
  const thumb = row.getByRole("button", { name: "檢視照片 照片_001" });
  await expect(thumb).toBeVisible();
  await expect(row.locator("img")).toHaveAttribute("draggable", "false");

  await thumb.click();
  const viewer = page.getByRole("dialog", { name: "照片_001" });
  await expect(viewer).toBeVisible();
  // 檢視器使用顯示副本（預設變體），不是縮圖。
  await expect(viewer.locator("img").first()).not.toHaveAttribute("src", /variant=thumb/);
  await page.keyboard.press("Escape");
  await expect(viewer).not.toBeVisible();

  // 名稱、狀態、描述與列內空白都不開啟檢視器。
  await row.getByText("照片_001", { exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await row.getByText("未使用", { exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await row.getByText("尚未填寫描述", { exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const rowBox = await row.boundingBox();
  expect(rowBox).not.toBeNull();
  await page.mouse.click(
    (rowBox?.x ?? 0) + (rowBox?.width ?? 0) - 8,
    (rowBox?.y ?? 0) + (rowBox?.height ?? 0) / 2,
  );
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // 右鍵選單的檢視仍可用。
  await row.click({ button: "right" });
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitem", { name: "檢視" })).toBeVisible();
  await menu.getByRole("menuitem", { name: "檢視" }).click();
  await expect(page.getByRole("dialog", { name: "照片_001" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // 鍵盤：列可聚焦，Shift+F10 開啟同一份選單，Enter 執行檢視。
  await row.focus();
  await expect(row).toBeFocused();
  await page.keyboard.press("Shift+F10");
  const keyboardView = page.getByRole("menu").getByRole("menuitem", { name: "檢視" });
  await expect(keyboardView).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "照片_001" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // 建立操作節點與圖組，從列內非縮圖位置拖入仍建立既有圖組關聯。
  const toolbar = page.getByRole("toolbar", { name: "畫布工具列" });
  await toolbar.getByRole("button", { name: "新增情境" }).click();
  const scenario = page.locator(".inspection-canvas-scenario");
  await expect(scenario).toHaveCount(1);
  await scenario.getByRole("button", { name: "新增第一個步驟" }).click();
  const operation = page.locator(".inspection-canvas-node--operation");
  await expect(operation).toHaveCount(1);
  await toolbar.getByRole("button", { name: "顯示全部" }).click();
  await operation.getByRole("button", { name: "新增圖組" }).click();
  const dropZone = operation.locator(".inspection-figure__drop");
  await expect(dropZone).toHaveCount(1);
  await expect(operation.locator(".inspection-figure__image")).toHaveCount(0);

  await row.scrollIntoViewIfNeeded();
  await dropZone.scrollIntoViewIfNeeded();
  await row.dragTo(dropZone, { sourcePosition: { x: 120, y: 20 } });
  await expect(operation.locator(".inspection-figure__image")).toHaveCount(1);

  // 整列任一位置都可拖曳：直接從縮圖按鈕本身開始拖曳，仍傳遞同一份素材身分。
  await operation.getByRole("button", { name: "新增圖組" }).click();
  const dropZones = operation.locator(".inspection-figure__drop");
  await expect(dropZones).toHaveCount(2);
  await toolbar.getByRole("button", { name: "顯示全部" }).click();
  await row.scrollIntoViewIfNeeded();
  await dropZones.nth(1).scrollIntoViewIfNeeded();
  // thumb 是縮圖按鈕本身；此拖曳起點就在可點擊的縮圖上。
  await thumb.dragTo(dropZones.nth(1));
  await expect(operation.locator(".inspection-figure__image")).toHaveCount(2);
});

test("缺檔照片沒有縮圖點擊目標，列仍可聚焦拖曳且選單檢視可嘗試開啟", async ({ page, request }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1600, height: 900 });
  const projectPath = await openInspectionWork(page, request, {
    standardId: "e2e-material-row-missing",
    standardName: "E2E 素材列缺檔規範",
    projectName: "素材列缺檔專案",
  });
  await uploadPhoto(page, "列互動照片.png", "照片_001");
  // 移除第一張照片檔後再上傳第二張，第二張留在磁碟作為正常檢視的對照。
  const photosDir = path.join(projectPath, "inspection-materials", "6.1.1", "UAV", "photos");
  await fs.rm(photosDir, { recursive: true, force: true });
  await uploadPhoto(page, "留存照片.png", "照片_002");
  const materials = page.getByRole("region", { name: "素材區" });
  const scanResponse = page.waitForResponse(
    (response) => response.url().includes("/api/inspection-work/materials/scan"),
    { timeout: 20_000 },
  );
  await materials.getByRole("button", { name: "重新整理" }).click();
  expect((await scanResponse).ok()).toBeTruthy();

  const row = photoRow(page);
  await expect(row.getByText("檔案遺失", { exact: true })).toBeVisible();
  // 同一份清單仍有正常縮圖按鈕，缺檔列則沒有直接點擊目標。
  await expect(
    photoRow(page, "照片_002").getByRole("button", { name: "檢視照片 照片_002" }),
  ).toBeVisible();
  await expect(row.locator("img")).toHaveCount(0);
  await expect(row.getByRole("button")).toHaveCount(0);
  // 列本身仍可聚焦與拖曳。
  await expect(row).toHaveAttribute("tabindex", "0");
  await expect(row).toHaveAttribute("draggable", "true");

  await row.click({ button: "right" });
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitem", { name: "檢視" })).toBeVisible();
  await menu.getByRole("menuitem", { name: "檢視" }).click();
  const viewer = page.getByRole("dialog", { name: "照片_001" });
  await expect(viewer).toBeVisible();
  await expect(viewer.getByText("素材檔案遺失，無法預覽")).toBeVisible();
});
