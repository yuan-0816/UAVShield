import fs from "node:fs/promises";
import path from "node:path";

import { expect, test, type Locator, type Page } from "@playwright/test";

import { createProject, gotoWorkspace, seedActiveStandard, seedCatalog } from "./seed-helpers";

/**
 * 票 01 欄位頁籤瀏覽器驗收：
 * 1. 右欄固定依序提供素材／其他／欄位三顆頁籤，具備 tablist/tab/tabpanel 關聯與
 *    鍵盤切換；頁首不再有「管理欄位」入口。
 * 2. 欄位頁籤直接顯示測項共用欄位與情境專用欄位，沒有外層對話框或關閉按鈕；
 *    新增、改名、刪除仍走既有確認 Modal。
 * 3. 每次回到欄位頁籤都重新取得引用狀態；切換檢測對象後頁籤保留、內容換成
 *    新作業資料，不殘留上一個作業的內容。
 * 4. 三顆頁籤共用同一個面板寬度。
 */
const parentRoot = path.resolve("test-results/e2e-fields-tab");
const sharedDataRoot = path.resolve("test-results/e2e-shared-data");
const projectsRoot = path.join(parentRoot, "projects");

test.afterAll(async () => {
  await fs.rm(parentRoot, { recursive: true, force: true });
  // 還原共用目錄夾具：本檔的 seedCatalog 會補一般欄位分組。
  await fs.rm(sharedDataRoot, { recursive: true, force: true });
});

async function seedProject(request: Parameters<typeof seedActiveStandard>[0], suffix: string) {
  await seedCatalog(request, {
    groupId: "e2e.fields.general",
    groupName: "E2E 欄位一般",
    fieldId: "e2e.fields.client",
    fieldName: "E2E 欄位委託單位",
    photoGroupId: "e2e.fields.photos",
    requiredPhotoGroups: 1,
  });
  const standardVersionId = await seedActiveStandard(
    request,
    `e2e-fields-tab-${suffix}-${Date.now()}`,
    "E2E 欄位頁籤規範",
    [
      {
        test_item_id: "6.1.1",
        name: "機體盤查",
        targets: ["UAV", "GCS"],
        purpose: "檢視欄位管理",
        method: "操作欄位頁籤",
        criteria: ["欄位可管理"],
        criteria_logic: "AND",
      },
      {
        test_item_id: "6.1.2",
        name: "地面站盤查",
        targets: ["UAV", "GCS"],
        purpose: "檢視欄位頁籤切換測項",
        method: "切換測項",
        criteria: ["欄位隨作業切換"],
        criteria_logic: "AND",
      },
    ],
  );
  return createProject(request, standardVersionId, projectsRoot, `欄位頁籤專案 ${suffix}`);
}

async function openWork(page: Page, projectPath: string): Promise<void> {
  await page.setViewportSize({ width: 1600, height: 900 });
  await gotoWorkspace(page, projectPath);
  const mainNav = page.getByRole("navigation", { name: "專案主導覽" });
  await mainNav.getByRole("button", { name: "檢測作業", exact: true }).click();
  const inspectionNav = page.getByRole("navigation", { name: "章節與測項導覽" });
  await expect(inspectionNav).toBeVisible();
  await inspectionNav.getByRole("button", { name: "6 無人機系統" }).click();
  await inspectionNav.getByRole("button", { name: /機體盤查/ }).click();
  await expect(page.getByRole("heading", { name: "測項 6.1.1 機體盤查・UAV" })).toBeVisible();
}

function sidePanel(page: Page): Locator {
  return page.getByRole("complementary", { name: "素材與作業面板" });
}

async function submitCreateField(
  page: Page,
  name: string,
  checkInlineError = false,
): Promise<void> {
  const dialog = page.getByRole("dialog", { name: "新增欄位" });
  await expect(dialog).toBeVisible();
  if (checkInlineError) {
    await dialog.getByRole("button", { name: "建立" }).click();
    await expect(dialog.getByRole("alert")).toContainText("請填寫欄位名稱");
  }
  await dialog.getByLabel("欄位名稱").fill(name);
  await dialog.getByRole("button", { name: "建立" }).click();
  await expect(dialog).toHaveCount(0);
}

/** 等一次自動存檔回應；先註冊監聽再執行動作。 */
async function saveAfter(page: Page, action: () => Promise<void>): Promise<void> {
  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === "PUT" && response.url().includes("/api/inspection-work/work"),
    { timeout: 20_000 },
  );
  await action();
  expect((await saved).ok()).toBeTruthy();
  await expect(
    page.locator(".inspection-work-header").getByText("已儲存", { exact: true }),
  ).toBeVisible();
}

test("欄位頁籤直接管理共用與情境欄位，切換作業保留頁籤並換新資料", async ({ page, request }) => {
  test.setTimeout(300_000);
  const projectPath = await seedProject(request, "workflow");
  await openWork(page, projectPath);

  const side = sidePanel(page);
  const tablist = side.getByRole("tablist", { name: "面板頁籤" });
  const tabs = tablist.getByRole("tab");
  await expect(tabs).toHaveCount(3);
  expect(await tabs.allTextContents()).toEqual(["素材", "其他", "欄位"]);

  const materials = side.getByRole("tab", { name: "素材" });
  const other = side.getByRole("tab", { name: "其他" });
  const fields = side.getByRole("tab", { name: "欄位" });
  await expect(materials).toHaveAttribute("aria-selected", "true");
  await expect(materials).toHaveAttribute("tabindex", "0");
  await expect(other).toHaveAttribute("aria-selected", "false");
  await expect(fields).toHaveAttribute("aria-selected", "false");
  await expect(fields).toHaveAttribute("tabindex", "-1");

  // 每顆頁籤以 aria-controls 對應自己的 tabpanel，panel 再以 aria-labelledby
  // 指回頁籤 id。
  const fieldsId = await fields.getAttribute("id");
  const fieldsPanelId = await fields.getAttribute("aria-controls");
  expect(fieldsId).not.toBeNull();
  expect(fieldsPanelId).not.toBeNull();
  const fieldsPanelDom = page.locator(`#${fieldsPanelId as string}`);
  await expect(fieldsPanelDom).toHaveAttribute("role", "tabpanel");
  await expect(fieldsPanelDom).toHaveAttribute("aria-labelledby", fieldsId as string);
  await expect(fieldsPanelDom).toHaveAttribute("hidden");

  // APG 鍵盤切換：左右循環、Home/End 跳到第一／最後一顆並一起移動焦點。
  await materials.focus();
  await page.keyboard.press("ArrowLeft");
  await expect(fields).toHaveAttribute("aria-selected", "true");
  await expect(fields).toBeFocused();
  await page.keyboard.press("Home");
  await expect(materials).toHaveAttribute("aria-selected", "true");
  await expect(materials).toBeFocused();

  // 頁首不再有「管理欄位」選單入口；單一來源的作業也沒有其他「更多」項目。
  await expect(page.getByRole("button", { name: "作業更多操作" })).toHaveCount(0);
  await expect(page.getByRole("menuitem", { name: "管理欄位" })).toHaveCount(0);

  // 進入欄位頁籤：直接是 tabpanel，不是外層 dialog，也沒有關閉按鈕。
  await fields.click();
  const panel = side.getByRole("tabpanel", { name: "欄位" });
  await expect(panel).toBeVisible();
  await expect(panel).toHaveAttribute("aria-labelledby", fieldsId as string);
  await expect(page.getByRole("dialog", { name: "管理欄位" })).toHaveCount(0);
  await expect(panel.getByRole("button", { name: "關閉" })).toHaveCount(0);
  await expect(panel.getByRole("heading", { name: "測項共用欄位" })).toBeVisible();
  await expect(panel.getByText("尚無測項共用欄位")).toBeVisible();

  // 新增測項共用欄位仍使用確認 Modal。
  await panel.getByRole("button", { name: "新增測項共用欄位" }).click();
  await submitCreateField(page, "受測設備型號", true);
  await expect(panel.getByLabel("欄位值：受測設備型號")).toBeVisible();
  await expect(panel.getByText("未被引用")).toBeVisible();

  // 離開欄位頁籤，在畫布加入共用步驟並插入該欄位引用；此時欄位清單快取仍是
  // 「未被引用」。
  await other.click();
  await expect(side.getByRole("tabpanel", { name: "欄位" })).toHaveCount(0);

  const createStep = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().includes("/api/inspection-work/common-step"),
    { timeout: 20_000 },
  );
  await page.getByRole("button", { name: /新增共用步驟/ }).click();
  expect((await createStep).ok()).toBeTruthy();

  const stepNode = page.locator(".inspection-canvas-node--step");
  await expect(stepNode).toHaveCount(1);
  await page
    .getByRole("toolbar", { name: "畫布工具列" })
    .getByRole("button", { name: "顯示全部" })
    .click();
  const stepText = stepNode.getByLabel("操作內容");
  await stepText.click();
  await stepText.press("End");
  await stepNode.getByRole("button", { name: "插入欄位" }).click();
  await saveAfter(page, async () => {
    await page.getByRole("menuitem", { name: "受測設備型號" }).click();
  });

  // 重新進入欄位頁籤會重新取得引用狀態：同一個欄位從未被引用變成已引用 1 處。
  const refetched = page.waitForResponse(
    (response) =>
      response.request().method() === "GET" &&
      response.url().includes("/api/inspection-work/fields"),
    { timeout: 20_000 },
  );
  await fields.click();
  expect((await refetched).ok()).toBeTruthy();
  await expect(panel.getByText("已引用 1 處")).toBeVisible();
  await expect(panel.getByText("UAV・共用步驟 1")).toBeVisible();

  // 重新命名仍使用既有 Modal，引用位置同步顯示新名稱。
  const modelRow = panel.getByRole("listitem").filter({ hasText: "受測設備型號" });
  await modelRow.getByRole("button", { name: "重新命名" }).click();
  const rename = page.getByRole("dialog", { name: "重新命名欄位" });
  await rename.getByLabel("欄位名稱").fill("設備型號");
  await rename.getByRole("button", { name: "儲存名稱" }).click();
  await expect(rename).toHaveCount(0);
  await expect(panel.getByLabel("欄位值：設備型號")).toBeVisible();
  await expect(page.getByRole("button", { name: /欄位引用：設備型號/ })).toBeVisible();
  await saveAfter(page, async () => {
    await panel.getByLabel("欄位值：設備型號").fill("DJI M300");
    await panel.getByLabel("欄位值：設備型號").press("Tab");
  });

  // 有引用的欄位不可刪除。
  const renamedRow = panel.getByRole("listitem").filter({ hasText: "設備型號" });
  await expect(renamedRow.getByRole("button", { name: "刪除" })).toBeDisabled();

  // 未被引用但有值的欄位：刪除前顯示既有確認 Modal。
  await panel.getByRole("button", { name: "新增測項共用欄位" }).click();
  await submitCreateField(page, "備用欄位");
  const backupRow = panel.getByRole("listitem").filter({ hasText: "備用欄位" });
  await saveAfter(page, async () => {
    await backupRow.getByLabel("欄位值：備用欄位").fill("SN-001");
    await backupRow.getByLabel("欄位值：備用欄位").press("Tab");
  });
  await backupRow.getByRole("button", { name: "刪除" }).click();
  const deleteDialog = page.getByRole("dialog", { name: "刪除欄位" });
  await expect(deleteDialog).toContainText("仍有欄位值，刪除後值將永久移除");
  await deleteDialog.getByRole("button", { name: "刪除" }).click();
  await expect(panel.getByLabel("欄位值：備用欄位")).toHaveCount(0);

  // 情境專用欄位仍依情境分組呈現，建立也使用確認 Modal。
  const createScenario = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().includes("/api/inspection-work/scenario") &&
      !response.url().includes("scenario-"),
    { timeout: 20_000 },
  );
  await page
    .getByRole("toolbar", { name: "畫布工具列" })
    .getByRole("button", { name: "新增情境" })
    .click();
  expect((await createScenario).ok()).toBeTruthy();
  // 新增情境屬於畫布命令；欄位頁籤在每次進入時重新取得欄位與引用狀態，
  // 因此離開再回來就會看到新的情境區塊。
  await other.click();
  const scenarioFields = page.waitForResponse(
    (response) =>
      response.request().method() === "GET" &&
      response.url().includes("/api/inspection-work/fields"),
    { timeout: 20_000 },
  );
  await fields.click();
  expect((await scenarioFields).ok()).toBeTruthy();
  await expect(panel.getByRole("heading", { name: "未命名情境 情境專用欄位" })).toBeVisible();
  await panel.getByRole("button", { name: "新增情境專用欄位" }).click();
  await submitCreateField(page, "介面名稱");
  await expect(panel.getByLabel("欄位值：介面名稱")).toBeVisible();

  // 切換檢測對象：頁籤保持在欄位，內容換成新作業（沒有剛才的欄位），
  // 再切回 UAV 時原本的欄位仍在。
  await page.locator("label.ant-radio-button-wrapper").filter({ hasText: /^GCS$/ }).click();
  await expect(page.getByRole("heading", { name: "測項 6.1.1 機體盤查・GCS" })).toBeVisible();
  await expect(fields).toHaveAttribute("aria-selected", "true");
  const gcsPanel = side.getByRole("tabpanel", { name: "欄位" });
  await expect(gcsPanel.getByRole("heading", { name: "測項共用欄位" })).toBeVisible();
  // 測項共用欄位定義由同一測項的所有對象共用，值則跟著作業切換。
  await expect(gcsPanel.getByLabel("欄位值：設備型號")).toHaveValue("");
  // 情境專用欄位只屬於 UAV 的情境，不會跟著過來。
  await expect(gcsPanel.getByLabel("欄位值：介面名稱")).toHaveCount(0);

  await page.locator("label.ant-radio-button-wrapper").filter({ hasText: /^UAV$/ }).click();
  await expect(page.getByRole("heading", { name: "測項 6.1.1 機體盤查・UAV" })).toBeVisible();
  await expect(fields).toHaveAttribute("aria-selected", "true");
  await expect(
    side.getByRole("tabpanel", { name: "欄位" }).getByLabel("欄位值：設備型號"),
  ).toHaveValue("DJI M300");

  // 切換測項也保留欄位頁籤，內容換成新測項自己的欄位（沒有上一個測項的定義）。
  const inspectionNav = page.getByRole("navigation", { name: "章節與測項導覽" });
  await inspectionNav.getByRole("button", { name: /地面站盤查/ }).click();
  await expect(page.getByRole("heading", { name: "測項 6.1.2 地面站盤查・UAV" })).toBeVisible();
  await expect(fields).toHaveAttribute("aria-selected", "true");
  const nextPanel = side.getByRole("tabpanel", { name: "欄位" });
  await expect(nextPanel.getByText("尚無測項共用欄位")).toBeVisible();
  await expect(nextPanel.getByLabel("欄位值：設備型號")).toHaveCount(0);
});

test("素材、其他與欄位三顆頁籤共用同一個面板寬度", async ({ page, request }) => {
  test.setTimeout(180_000);
  const projectPath = await seedProject(request, "width");
  await openWork(page, projectPath);

  const layout = page.locator(".workbench-layout-a");
  const side = sidePanel(page);
  const handle = page.getByRole("separator", { name: "調整素材面板寬度" });
  await expect(handle).toBeVisible();
  const handleBox = await handle.boundingBox();
  expect(handleBox).not.toBeNull();
  const startX = (handleBox?.x ?? 0) + (handleBox?.width ?? 0) / 2;
  const startY = (handleBox?.y ?? 0) + (handleBox?.height ?? 0) / 2;

  // 往左拖 100px：面板變寬 100px。
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX - 100, startY, { steps: 8 });
  await page.mouse.up();
  await expect
    .poll(() =>
      layout.evaluate((element) => element.style.getPropertyValue("--material-panel-width")),
    )
    .not.toBe("360px");

  const materialsWidth = (await side.boundingBox())?.width ?? 0;
  expect(materialsWidth).toBeGreaterThan(400);

  for (const name of ["其他", "欄位", "素材"]) {
    await side.getByRole("tab", { name }).click();
    await expect
      .poll(async () => (await side.boundingBox())?.width ?? 0)
      .toBeCloseTo(materialsWidth, 0);
  }
});
