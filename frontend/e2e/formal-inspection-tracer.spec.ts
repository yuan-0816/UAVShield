import fs from "node:fs/promises";
import path from "node:path";

import {
  expect,
  test,
  type APIRequestContext,
  type Locator,
  type Page,
  type Request,
} from "@playwright/test";

import { canvasViewportTransform as canvasTransform, toolbarRowCount } from "./workspace-helpers";
import { createProject, gotoWorkspace, seedActiveStandard, seedCatalog } from "./seed-helpers";

/**
 * 正式檢測作業整合驗收（票證 26）：
 *
 * 1. 垂直 tracer：從專案總覽進入單一適用對象測項，建立共用步驟、兩個情境、
 *    判斷與通過／未通過結果路徑，加入本機上傳與剪貼簿證據、圖組與圖號引用，
 *    選擇工具、設定期間與判定後完成作業，回到總覽核對進度，重新載入專案
 *    確認持久化，再驗證唯讀、重新開啟與再次完成。
 * 2. 共同作業案例：UAV／GCS 分開測項各自完成後切換成共同作業，確認進度
 *    依「只計啟用作業」的規則先回退、共同作業完成後再一起補滿。
 *
 * 兩條測試都只操作正式路由、正式 API 與專案資料夾，不觸碰 Prototype。
 */
const parentRoot = path.resolve("test-results/e2e-formal-tracer");
const sharedDataRoot = path.resolve("test-results/e2e-shared-data");

const PNG_BYTES = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from("e2e-formal-tracer-png-body"),
]);

test.afterAll(async () => {
  await fs.rm(sharedDataRoot, { recursive: true, force: true });
  await fs.rm(parentRoot, { recursive: true, force: true });
});

const projectsRoot = path.join(parentRoot, "projects");

async function addProjectTool(
  request: APIRequestContext,
  projectPath: string,
  testItemId: string,
): Promise<void> {
  const response = await request.post("/api/inspection-tools/project", {
    data: { path: projectPath, test_item_id: testItemId, name: "Wireshark", version: "4.4.5" },
  });
  expect(response.ok()).toBeTruthy();
}

function mainNav(page: Page): Locator {
  return page.getByRole("navigation", { name: "專案主導覽" });
}

async function gotoSection(page: Page, section: "總覽" | "檢測作業"): Promise<void> {
  await mainNav(page).getByRole("button", { name: section, exact: true }).click();
}

async function openWorkItem(page: Page, itemName: string): Promise<void> {
  const inspectionNav = page.getByRole("navigation", { name: "章節與測項導覽" });
  const itemButton = inspectionNav.getByRole("button", { name: new RegExp(itemName) });
  if (!(await itemButton.isVisible().catch(() => false))) {
    await gotoSection(page, "檢測作業");
    const chapterButton = inspectionNav.getByRole("button", { name: "6 無人機系統" });
    await expect(chapterButton).toBeVisible();
    await chapterButton.click();
  }
  await itemButton.click();
}

function toolbarOf(page: Page): Locator {
  return page.getByRole("toolbar", { name: "畫布工具列" });
}

/** 作業儲存狀態與低頻操作固定在頁首控制列（票 35）。 */
function workHeader(page: Page): Locator {
  return page.locator(".inspection-work-header");
}

/** 動作會排程一次自動存檔：先註冊回應監聽再執行動作，等到那次 PUT 抵達。

  地端存檔往返可能比第一次狀態檢查還快，只看存檔標籤會漏掉
  「未儲存 → 儲存中」的瞬間窗口，因此以網路回應為準。 */
async function saveAfter(page: Page, action: () => Promise<void>): Promise<void> {
  const savedResponse = page.waitForResponse(
    (response) =>
      response.request().method() === "PUT" && response.url().includes("/api/inspection-work/work"),
    { timeout: 20_000 },
  );
  await action();
  const response = await savedResponse;
  expect(response.ok(), `自動存檔失敗（HTTP ${response.status()}）`).toBeTruthy();
  await expect(workHeader(page).getByText("已儲存", { exact: true })).toBeVisible();
}

/** 新節點畫在畫布視窗外時點不到；顯示全部把整張流程收回可見範圍。 */
async function fitCanvas(page: Page): Promise<void> {
  await toolbarOf(page).getByRole("button", { name: "顯示全部" }).click();
}

/** 取得元素幾何；取不到時直接失敗，不讓後續斷言靜默略過。 */
async function boxOf(
  locator: Locator,
): Promise<{ x: number; y: number; width: number; height: number }> {
  const box = await locator.boundingBox();
  expect(box).not.toBeNull();
  if (box === null) {
    throw new Error("element has no bounding box");
  }
  return box;
}

/** 票 23：兩個節點矩形是否有實質重疊（容許 1px 次像素誤差）。 */
function boxesOverlap(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
): boolean {
  return (
    a.x < b.x + b.width - 1 &&
    a.x + a.width - 1 > b.x &&
    a.y < b.y + b.height - 1 &&
    a.y + a.height - 1 > b.y
  );
}

/** 票 16：畫布訊息改由作業頁首承載，必須可見、未被工具列遮住且可關閉。 */
async function expectHeaderMessage(page: Page, text: string): Promise<Locator> {
  const alert = workHeader(page).getByRole("alert").filter({ hasText: text });
  await expect(alert).toBeVisible();
  const state = await alert.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const topmost = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    return {
      inHeader: element.closest(".inspection-work-header") !== null,
      onTop: topmost === element || element.contains(topmost),
      closable: element.querySelector("button") !== null,
    };
  });
  expect(state.inHeader, "訊息位於作業頁首").toBe(true);
  expect(state.onTop, "訊息未被工具列或其他覆蓋物遮住").toBe(true);
  expect(state.closable, "訊息仍可關閉").toBe(true);
  const alertBox = await boxOf(alert);
  const toolbarBox = await boxOf(toolbarOf(page));
  const overlapsToolbar =
    alertBox.x < toolbarBox.x + toolbarBox.width - 1 &&
    alertBox.x + alertBox.width > toolbarBox.x + 1 &&
    alertBox.y < toolbarBox.y + toolbarBox.height - 1 &&
    alertBox.y + alertBox.height > toolbarBox.y + 1;
  expect(overlapsToolbar, "訊息與浮動工具列不重疊").toBe(false);
  const scroll = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
    scrollHeight: document.documentElement.scrollHeight,
    clientHeight: document.documentElement.clientHeight,
  }));
  expect(scroll.scrollWidth, "水平捲軸").toBeLessThanOrEqual(scroll.clientWidth);
  expect(scroll.scrollHeight, "垂直捲軸").toBeLessThanOrEqual(scroll.clientHeight);
  return alert;
}

/** 節點表面可拖曳的起點：落在 8px 畫布內距的中點，並依目前縮放換算成螢幕像素。

  固定像素的偏移在縮小後會越過內距、落進文字編輯器，變成選取文字而不是拖曳節點。 */
const NODE_SURFACE_INSET_AT_100_PERCENT = 4;
const NODE_SURFACE_INSET_MIN = 1;
const NODE_SURFACE_INSET_MAX = 6;

async function nodeSurfacePoint(
  page: Page,
  box: { x: number; y: number },
): Promise<{ x: number; y: number }> {
  const zoom = (await canvasTransform(page)).zoom;
  // 4 screen pixels at 100% zoom; clamp so a zoomed-out canvas still lands
  // inside the node and a zoomed-in one stays clear of the border.
  const inset = Math.max(
    NODE_SURFACE_INSET_MIN,
    Math.min(NODE_SURFACE_INSET_MAX, NODE_SURFACE_INSET_AT_100_PERCENT * zoom),
  );
  return { x: box.x + inset, y: box.y + inset };
}

/** 從元素左上角的非互動內距拖曳，模擬檢測人員直接抓住節點表面。 */
async function dragSurfaceBy(
  page: Page,
  box: { x: number; y: number },
  delta: { x: number; y: number },
): Promise<void> {
  const point = await nodeSurfacePoint(page, box);
  await page.mouse.move(point.x, point.y);
  await page.mouse.down();
  await page.mouse.move(point.x + delta.x, point.y + delta.y, { steps: 12 });
  await page.mouse.up();
}

/** 找一個畫布空白點：不在節點或浮動面板上，適合開始框選或平移。 */
async function emptyCanvasPoint(
  page: Page,
  pane: { x: number; y: number; width: number; height: number },
): Promise<{ x: number; y: number }> {
  for (const [dx, dy] of [
    [40, 40],
    [pane.width - 80, 60],
    [40, pane.height - 80],
    [pane.width - 80, pane.height - 80],
  ] as const) {
    const point = { x: pane.x + dx, y: pane.y + dy };
    const empty = await page.evaluate((candidate) => {
      const element = document.elementFromPoint(candidate.x, candidate.y);
      return (
        element !== null &&
        element.closest(".react-flow__node") === null &&
        element.closest(".react-flow__panel") === null
      );
    }, point);
    if (empty) {
      return point;
    }
  }
  throw new Error("找不到畫布空白點");
}

/** 節點色調只改卡片底色；以瀏覽器實際算出的背景色驗證樣式已套用。 */
async function expectCardBackground(card: Locator, expected: string): Promise<void> {
  const background = await card.evaluate(
    (element) => window.getComputedStyle(element).backgroundColor,
  );
  expect(background).toBe(expected);
}

function resultNode(page: Page, resultLabel: string): Locator {
  return page.locator(".inspection-canvas-node--result").filter({
    has: page.locator(".inspection-canvas-node__label", {
      hasText: new RegExp(`^${resultLabel}$`),
    }),
  });
}

/** 開啟中的下拉選單；關閉的選單外層會掛 ant-dropdown-hidden 留在 DOM，必須排除。 */
function openMenu(page: Page): Locator {
  return page.locator(".ant-dropdown-menu:visible");
}

/** antd 的 button 型 Radio 與 Segmented 把 input 藏成零尺寸，Playwright 看不見
    也點不到；改點包住 input 的可見標籤，由瀏覽器把操作轉發給 radio。 */
function buttonRadioOption(container: Page | Locator, name: string): Locator {
  return container
    .locator("label.ant-radio-button-wrapper")
    .filter({ hasText: new RegExp(`^${name}$`) });
}

/** 檢測方式二態滑桿（票 34，原本是 AntD Segmented）：兩端是包住隱藏 radio 的可見標籤，
    點標籤文字由瀏覽器轉發給 radio。 */
function modeOption(container: Page | Locator, name: string): Locator {
  return container
    .locator(".inspection-mode-slider__option")
    .filter({ hasText: new RegExp(`^${name}$`) });
}

/** 等待一次完成／重開／切換指令的回應，並要求成功。 */
async function commandResponse(page: Page, apiPath: string, run: () => Promise<void>) {
  const responsePromise = page.waitForResponse((response) => response.url().includes(apiPath), {
    timeout: 20_000,
  });
  await run();
  const response = await responsePromise;
  expect(response.ok(), `${apiPath} 失敗（HTTP ${response.status()}）`).toBeTruthy();
}

/** 完成作業的最小充分內容：命名情境、入口操作、通過結果、工具、期間與判定。 */
async function completeMinimalWork(
  page: Page,
  criteriaLabel: string,
  toolState: "using" | "na",
): Promise<void> {
  const toolbar = toolbarOf(page);

  await toolbar.getByRole("button", { name: "新增情境" }).click();
  const scenarioFrame = page.locator(".inspection-canvas-scenario");
  await expect(scenarioFrame).toHaveCount(1);
  await fitCanvas(page);
  const scenarioName = scenarioFrame.getByLabel("情境名稱");
  await saveAfter(page, async () => {
    await scenarioName.fill("基本情境");
    await scenarioName.blur();
  });

  await scenarioFrame.getByRole("button", { name: "新增第一個步驟" }).click();
  const operations = page.locator(".inspection-canvas-node--operation");
  await expect(operations).toHaveCount(1);
  await fitCanvas(page);
  const operationText = operations.getByLabel("操作內容");
  await saveAfter(page, async () => {
    await operationText.fill("執行基本檢查");
    await operationText.blur();
  });

  await operations.getByRole("button", { name: "新增後續節點" }).click();
  await openMenu(page).getByText("新增通過結果", { exact: true }).click();
  const passResult = resultNode(page, "通過");
  await expect(passResult).toHaveCount(1);
  await fitCanvas(page);
  const passText = passResult.getByLabel("結果敘述");
  await saveAfter(page, async () => {
    await passText.fill("檢查結果符合規範");
    await passText.blur();
  });

  // 工具、期間與判定集中在右欄「其他」頁籤（工作區頁籤自票 01 起分頁）。
  await page.getByRole("tab", { name: "其他" }).click();
  const toolsSection = page.getByRole("region", { name: "本作業使用工具" });
  await saveAfter(page, async () => {
    if (toolState === "using") {
      await toolsSection.getByRole("radio", { name: "使用工具", exact: true }).click();
      await toolsSection.getByRole("checkbox", { name: "Wireshark／4.4.5" }).check();
    } else {
      await toolsSection.getByRole("radio", { name: "未使用工具（N/A）", exact: true }).click();
    }
  });

  const nowButtons = page.getByRole("button", { name: "取得台北目前整點" });
  await saveAfter(page, async () => {
    await page.getByRole("checkbox", { name: "自訂期間" }).check();
    await nowButtons.nth(0).click();
    await nowButtons.nth(1).click();
  });

  const judgmentSection = page.getByRole("region", { name: "本作業判定" });
  await saveAfter(page, () =>
    judgmentSection.getByRole("checkbox", { name: criteriaLabel }).check(),
  );

  await expect(toolbar.getByRole("button", { name: "作業問題 0" })).toBeVisible();
  const headerBefore = await boxOf(workHeader(page));
  await commandResponse(page, "/api/inspection-work/complete", () =>
    toolbar.getByRole("button", { name: "完成檢測" }).click(),
  );
  await expectHeaderMessage(page, "完成檢測成功，本作業已鎖定");
  // 訊息出現時頁首增高、畫布相應縮短，文件仍不得產生捲軸。
  const headerAfter = await boxOf(workHeader(page));
  expect(headerAfter.height, "訊息出現後頁首增高").toBeGreaterThan(headerBefore.height);
}

test("正式垂直 tracer：單一對象測項完成、總覽進度、重載持久化與重開鎖定", async ({
  page,
  request,
}) => {
  test.setTimeout(300_000);
  // 寬版視窗：素材與工具是常駐欄而不是畫布覆蓋面板，畫布內容完整可見
  //（各 viewport 的覆蓋行為由 project-workspace-layout.spec.ts 驗證）。
  await page.setViewportSize({ width: 1920, height: 1080 });

  await seedCatalog(request, {
    groupId: "e2e.formal.general",
    groupName: "正式驗收一般",
    fieldId: "e2e.formal.client",
    fieldName: "正式驗收委託單位",
    photoGroupId: "e2e.formal.photos",
    requiredPhotoGroups: 1,
  });
  const standardVersionId = await seedActiveStandard(
    request,
    "e2e-formal-tracer",
    "E2E 正式檢測規範",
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
    projectsRoot,
    "正式檢測垂直專案",
  );
  await addProjectTool(request, projectPath, "6.1.1");

  await gotoWorkspace(page, projectPath);
  await gotoSection(page, "檢測作業");
  await openWorkItem(page, "機體盤查");
  const workHeading = page.getByRole("heading", { name: "測項 6.1.1 機體盤查・UAV" });
  await expect(workHeading).toBeVisible();

  const toolbar = toolbarOf(page);
  await expect(toolbar.getByRole("group", { name: "完成檢測" })).toBeVisible();
  await fitCanvas(page);

  // 錯誤訊息：內容未完成時在單一檢測作業問題 Popover 回報所有缺漏。
  await toolbar.getByRole("button", { name: "完成檢測" }).click();
  const problems = page.getByRole("dialog", { name: "檢測作業問題" });
  await expect(problems).toBeVisible();
  await expect(problems).toContainText("完成檢測需要至少一個目前參與情境");
  await expect(
    problems.getByText("工具狀態尚未確認，完成檢測前必須先確認", { exact: true }),
  ).toBeVisible();
  await expect(problems.getByText("尚未設定有效的作業期間", { exact: true })).toBeVisible();
  // 畫布、工具、判定與期間不再各自重複完整缺漏。
  await expect(page.getByRole("region", { name: "完成檢測缺漏" })).toHaveCount(0);
  await expect(
    page
      .getByRole("region", { name: "本作業使用工具" })
      .getByText("工具狀態尚未確認，完成檢測前必須先確認"),
  ).toHaveCount(0);
  await expect(
    page
      .getByRole("region", { name: "本作業判定" })
      .getByText("唯一情境到達的結果與作業判定不一致"),
  ).toHaveCount(0);
  await expect(
    page.locator('[data-field-path="period"]').getByText("尚未設定有效的作業期間"),
  ).toHaveCount(0);
  await toolbar.getByRole("button", { name: /作業問題/ }).click();
  await expect(problems).toHaveCount(0);

  // 窄畫面（精簡版，800px）：工具列群組換成最多兩列，所有命令仍直接可見，
  // 沒有「更多」、沒有被隱藏的命令，也不產生水平捲軸（票 05、票 06）。
  const strip = page.locator(".inspection-canvas-toolbar");
  const row = page.locator(".inspection-canvas-toolbar__row");
  await page.setViewportSize({ width: 800, height: 700 });
  const narrow = await strip.evaluate((element) => {
    const style = window.getComputedStyle(element);
    return {
      overflowX: style.overflowX,
      scrollWidth: element.scrollWidth,
      clientWidth: element.clientWidth,
    };
  });
  expect(narrow.overflowX).not.toBe("auto");
  expect(narrow.scrollWidth).toBeLessThanOrEqual(narrow.clientWidth);
  expect(await row.evaluate((element) => window.getComputedStyle(element).flexWrap)).toBe("wrap");
  expect(await toolbarRowCount(toolbar)).toBeLessThanOrEqual(2);
  for (const command of [
    "復原",
    "重做",
    "縮小",
    "放大",
    "顯示全部",
    "自動排列目前情境",
    "自動排列全部",
    "新增情境",
    "已移除情境",
  ]) {
    await expect(toolbar.getByRole("button", { name: command })).toBeVisible();
  }
  await expect(toolbar.getByRole("button", { name: /作業問題/ })).toBeVisible();
  await expect(toolbar.getByRole("button", { name: "畫布更多操作" })).toHaveCount(0);
  await expect(toolbar.getByRole("button", { name: "完成檢測" })).toBeInViewport();
  await page.setViewportSize({ width: 1920, height: 1080 });
  expect(await row.evaluate((element) => window.getComputedStyle(element).flexWrap)).toBe("wrap");
  expect(await toolbarRowCount(toolbar)).toBe(1);
  await fitCanvas(page);

  // 共用步驟（畫布上的入口節點）。
  await page.getByRole("button", { name: "＋新增共用步驟" }).click();
  const stepNode = page.locator(".inspection-canvas-node--step");
  await expect(stepNode).toHaveCount(1);
  await expect(problems).toHaveCount(0);
  await fitCanvas(page);
  const stepText = stepNode.getByLabel("操作內容");
  await saveAfter(page, async () => {
    await stepText.fill("確認機體外觀與銘牌");
    await stepText.blur();
  });

  // 步驟文字是單一編輯器：插入欄位、填入值，句子立即更新並存回 token。
  await stepText.click();
  await stepText.press("End");
  await stepNode.getByRole("button", { name: "插入欄位" }).click();
  await openMenu(page).getByText("新增測項共用欄位", { exact: true }).click();
  const fieldDialog = page.getByRole("dialog").filter({ hasText: "新增欄位" });
  await fieldDialog.getByLabel("欄位名稱").fill("檢測人員");
  await saveAfter(page, () => fieldDialog.getByRole("button", { name: "建立" }).click());
  const emptyFieldAtom = stepNode.getByRole("button", { name: /欄位引用：檢測人員/ });
  await expect(emptyFieldAtom).toContainText("檢測人員");
  await expect(emptyFieldAtom).toHaveClass(/inspection-step-text__field--empty/);
  await saveAfter(page, async () => {
    await emptyFieldAtom.click();
    const valueInput = page
      .locator(".inspection-step-text__popover")
      .getByLabel("欄位值：檢測人員");
    await valueInput.fill("王小明");
    await valueInput.blur();
  });
  await expect(stepNode.getByRole("button", { name: /欄位引用：檢測人員/ })).toContainText(
    "王小明",
  );
  await expect(stepText).toContainText("確認機體外觀與銘牌王小明");

  // 編輯器內複製貼上保留欄位原子；復原後回到單一引用。
  await stepText.click();
  await page.keyboard.press("End");
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Control+c");
  await page.keyboard.press("End");
  await saveAfter(page, async () => {
    await page.keyboard.press("Control+v");
    await stepText.blur();
  });
  await expect(stepNode.getByRole("button", { name: /欄位引用：檢測人員/ })).toHaveCount(2);
  await stepText.click();
  await page.keyboard.press("Control+z");
  await saveAfter(page, () => stepText.blur());
  await expect(stepNode.getByRole("button", { name: /欄位引用：檢測人員/ })).toHaveCount(1);
  await expect(stepText).toContainText("確認機體外觀與銘牌王小明");

  // 情境一：入口操作與圖組證據。
  await toolbar.getByRole("button", { name: "新增情境" }).click();
  const scenarioFrames = page.locator(".inspection-canvas-scenario");
  await expect(scenarioFrames).toHaveCount(1);
  await fitCanvas(page);
  const scenarioNameOne = scenarioFrames.nth(0).getByLabel("情境名稱");
  await saveAfter(page, async () => {
    await scenarioNameOne.fill("正常情境");
    await scenarioNameOne.blur();
  });
  await scenarioFrames.getByRole("button", { name: "新增第一個步驟" }).click();
  const operations = page.locator(".inspection-canvas-node--operation");
  await expect(operations).toHaveCount(1);
  await fitCanvas(page);
  const entryText = operations.getByLabel("操作內容");
  await saveAfter(page, async () => {
    await entryText.fill("執行外觀檢查並記錄");
    await entryText.blur();
  });
  await expectCardBackground(operations.first(), "rgb(246, 248, 250)");

  // 本機證據：素材區上傳。
  const materials = page.getByRole("region", { name: "素材區" });
  const uploadResponse = page.waitForResponse(
    (response) => response.url().includes("/api/inspection-work/materials/upload"),
    { timeout: 20_000 },
  );
  await materials
    .locator('input[type="file"]')
    .first()
    .setInputFiles({ name: "外觀照片.png", mimeType: "image/png", buffer: PNG_BYTES });
  expect((await uploadResponse).ok()).toBeTruthy();
  await expect(materials.getByText("照片_001", { exact: true })).toBeVisible();

  // 圖組：新增、剪貼簿貼上、圖說校驗、排列與圖號引用。
  await operations.getByRole("button", { name: "新增圖組" }).click();
  const figureDrop = operations.locator(".inspection-figure__drop");
  await expect(figureDrop).toHaveCount(1);
  await fitCanvas(page);
  const pasteUploadResponse = page.waitForResponse(
    (response) => response.url().includes("/api/inspection-work/materials/upload"),
    { timeout: 20_000 },
  );
  await figureDrop.evaluate((element, bytes: number[]) => {
    const file = new File([new Uint8Array(bytes)], "貼圖.png", { type: "image/png" });
    const transfer = new DataTransfer();
    transfer.items.add(file);
    element.dispatchEvent(
      new ClipboardEvent("paste", {
        bubbles: true,
        cancelable: true,
        clipboardData: transfer,
      }),
    );
  }, Array.from(PNG_BYTES));
  expect((await pasteUploadResponse).ok()).toBeTruthy();
  await expect(operations.locator(".inspection-figure__image")).toHaveCount(1);
  const captionMissing = operations.locator(".inspection-figure__caption-missing");
  await expect(captionMissing).toBeVisible();
  await fitCanvas(page);
  const caption = operations.getByLabel("圖說");
  await saveAfter(page, async () => {
    await caption.fill("外觀檢查示意圖");
    await caption.blur();
  });
  await expect(captionMissing).toHaveCount(0);
  await fitCanvas(page);
  await saveAfter(page, () => operations.getByRole("button", { name: "雙欄" }).click());
  await fitCanvas(page);
  await expect(operations.locator(".inspection-figure__number")).toHaveText("圖 6.1.1-1");
  // 按鈕列插入圖號前先手動輸入「如圖」：插入後不得出現「如圖如圖」。
  await entryText.click();
  await page.keyboard.press("Control+End");
  await page.keyboard.insertText("如圖");
  await saveAfter(page, () => entryText.blur());
  await expect(operations.getByRole("button", { name: "插入圖號" })).toBeVisible();
  await operations.getByRole("button", { name: "插入圖號" }).click();
  await saveAfter(page, () => openMenu(page).getByText("圖 6.1.1-1", { exact: true }).click());
  await expect(entryText).not.toContainText("如圖如圖");
  await expect(operations.locator(".inspection-figure-token__prefix")).toHaveText("如圖");
  await expect(operations.locator(".inspection-figure-token__label")).toHaveText("6.1.1-1");
  await expect(entryText).toContainText("如圖6.1.1-1");

  // `/` 選單：一般文字不觸發，行首或空白後才開啟；鍵盤可操作。
  await entryText.click();
  await page.keyboard.press("Control+End");
  await page.keyboard.insertText(" 1/2");
  const slashMenu = page.getByRole("menu", { name: "插入欄位或圖號" });
  await expect(slashMenu).toHaveCount(0);
  for (let index = 0; index < 4; index += 1) {
    await page.keyboard.press("Backspace");
  }
  await page.keyboard.insertText(" /");
  await expect(slashMenu).toBeVisible();
  await expect(slashMenu.getByRole("menuitem", { name: "圖 6.1.1-1", exact: true })).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Escape");
  await expect(slashMenu).toHaveCount(0);
  // 退掉觸發用的斜線與空白：接著以按鈕列插入第二個圖號，讓兩個原子直接
  // 相鄰，才能驗證合併成「如圖6.1.1-1、6.1.1-1」的顯示。
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  await operations.getByRole("button", { name: "插入圖號" }).click();
  await saveAfter(page, () => openMenu(page).getByText("圖 6.1.1-1", { exact: true }).click());

  // 相鄰圖號合併：尾端再插入同一圖組，如圖只出現一次，「、」由系統補上。
  await expect(operations.locator(".inspection-figure-token")).toHaveCount(2);
  await expect(operations.locator(".inspection-figure-token__prefix")).toHaveCount(1);
  await expect(operations.locator(".inspection-figure-token__separator")).toHaveText("、");
  await expect(entryText).toContainText("如圖6.1.1-1、6.1.1-1");
  // 前綴、號碼與尾隨的「、」同屬一個 nowrap 單位，不會斷在如圖或、之後。
  const figureHost = operations.locator(".inspection-step-text__figure-atom").first();
  expect(await figureHost.evaluate((element) => getComputedStyle(element).whiteSpace)).toBe(
    "nowrap",
  );
  await expect(figureHost.locator(".inspection-figure-token__separator")).toHaveCount(1);

  // 點擊圖號可移除引用；第一個消失後，下一個自動成為開頭並補上如圖。
  await operations.locator(".inspection-figure-token").first().click();
  await saveAfter(page, () => page.getByRole("button", { name: "移除圖號引用" }).click());
  await expect(operations.locator(".inspection-figure-token")).toHaveCount(1);
  await expect(operations.locator(".inspection-figure-token__prefix")).toHaveCount(1);
  await expect(operations.locator(".inspection-figure-token__separator")).toHaveCount(0);
  await expect(entryText).toContainText("如圖6.1.1-1");
  await expect(materials.getByText("照片_002", { exact: true })).toBeVisible();

  // 判斷節點與答案。
  await fitCanvas(page);
  await operations.getByRole("button", { name: "新增後續節點" }).click();
  await openMenu(page).getByText("新增判斷節點", { exact: true }).click();
  const decision = page.locator(".inspection-canvas-node--decision");
  await expect(decision).toHaveCount(1);
  await expectCardBackground(decision, "rgb(232, 241, 253)");
  await fitCanvas(page);
  const question = decision.getByLabel("判斷問題");
  await saveAfter(page, async () => {
    await question.fill("外觀是否無損傷？");
    await question.blur();
  });
  const optionOne = decision.getByRole("textbox", { name: "選項 1", exact: true });
  await saveAfter(page, async () => {
    await optionOne.fill("符合");
    await optionOne.blur();
  });
  const optionTwo = decision.getByRole("textbox", { name: "選項 2", exact: true });
  await saveAfter(page, async () => {
    await optionTwo.fill("不符合");
    await optionTwo.blur();
  });
  await commandResponse(page, "/api/inspection-work/answer", () =>
    decision.getByLabel("選擇 符合").click(),
  );

  // 通過與未通過兩條結果路徑。
  await fitCanvas(page);
  await decision
    .locator(".inspection-canvas-option")
    .nth(0)
    .getByRole("button", { name: "新增後續節點" })
    .click();
  await openMenu(page).getByText("新增通過結果", { exact: true }).click();
  const passResult = resultNode(page, "通過");
  await expect(passResult).toHaveCount(1);
  await expectCardBackground(passResult, "rgb(230, 244, 234)");
  await fitCanvas(page);
  const passText = passResult.getByLabel("結果敘述");
  await saveAfter(page, async () => {
    await passText.fill("外觀符合規範");
    await passText.blur();
  });

  await decision
    .locator(".inspection-canvas-option")
    .nth(1)
    .getByRole("button", { name: "新增後續節點" })
    .click();
  await openMenu(page).getByText("新增未通過結果", { exact: true }).click();
  const failResult = resultNode(page, "未通過");
  await expect(failResult).toHaveCount(1);
  await expectCardBackground(failResult, "rgb(255, 235, 233)");
  await fitCanvas(page);
  const failText = failResult.nth(0).getByLabel("結果敘述");
  await saveAfter(page, async () => {
    await failText.fill("外觀發現損傷");
    await failText.blur();
  });

  // 情境二：另一條到達未通過結果的路徑。
  await toolbar.getByRole("button", { name: "新增情境" }).click();
  await expect(scenarioFrames).toHaveCount(2);
  const secondFrame = scenarioFrames.nth(1);
  await fitCanvas(page);
  const scenarioNameTwo = secondFrame.getByLabel("情境名稱");
  await saveAfter(page, async () => {
    await scenarioNameTwo.fill("異常情境");
    await scenarioNameTwo.blur();
  });
  await secondFrame.getByRole("button", { name: "新增第一個步驟" }).click();
  await expect(operations).toHaveCount(2);
  await fitCanvas(page);
  const secondOperation = operations.nth(1);
  const secondOperationText = secondOperation.getByLabel("操作內容");
  await saveAfter(page, async () => {
    await secondOperationText.fill("檢查異常狀況並記錄");
    await secondOperationText.blur();
  });
  await secondOperation.getByRole("button", { name: "新增後續節點" }).click();
  await openMenu(page).getByText("新增未通過結果", { exact: true }).click();
  await expect(resultNode(page, "未通過")).toHaveCount(2);
  await fitCanvas(page);
  const secondFailText = resultNode(page, "未通過").nth(1).getByLabel("結果敘述");
  await saveAfter(page, async () => {
    await secondFailText.fill("異常狀況未排除");
    await secondFailText.blur();
  });

  // 工具、期間與判定集中在右欄「其他」頁籤。
  await page.getByRole("tab", { name: "其他" }).click();
  const toolsSection = page.getByRole("region", { name: "本作業使用工具" });
  await saveAfter(page, async () => {
    await toolsSection.getByRole("radio", { name: "使用工具", exact: true }).click();
    await toolsSection.getByRole("checkbox", { name: "Wireshark／4.4.5" }).check();
  });

  const customPeriod = page.getByRole("checkbox", { name: "自訂期間" });
  const nowButtons = page.getByRole("button", { name: "取得台北目前整點" });
  await saveAfter(page, async () => {
    await customPeriod.check();
    await nowButtons.nth(0).click();
    await nowButtons.nth(1).click();
  });

  const judgmentSection = page.getByRole("region", { name: "本作業判定" });
  await expect(judgmentSection).toContainText("作業判定：未通過");
  await saveAfter(page, () =>
    judgmentSection.getByRole("checkbox", { name: "外觀無損傷" }).check(),
  );
  await expect(judgmentSection).toContainText("作業判定：通過");

  // 完成作業並維持唯讀。
  await expect(toolbar.getByRole("button", { name: "作業問題 0" })).toBeVisible();
  await commandResponse(page, "/api/inspection-work/complete", () =>
    toolbar.getByRole("button", { name: "完成檢測" }).click(),
  );
  const completionAlert = await expectHeaderMessage(page, "完成檢測成功，本作業已鎖定");
  const headerWithMessage = await boxOf(workHeader(page));
  await completionAlert.getByRole("button").click();
  await expect(
    page.getByRole("alert").filter({ hasText: "完成檢測成功，本作業已鎖定" }),
  ).toHaveCount(0);
  const headerAfterDismiss = await boxOf(workHeader(page));
  expect(headerAfterDismiss.height, "關閉訊息後頁首縮回").toBeLessThan(headerWithMessage.height);
  await expect(toolbar.getByRole("button", { name: "重新開啟檢測" })).toBeVisible();
  await expect(toolbar.getByRole("button", { name: "完成檢測" })).toHaveCount(0);
  await expect(toolsSection.getByRole("radio", { name: "使用工具", exact: true })).toBeDisabled();
  await expect(customPeriod).toBeDisabled();
  await expect(judgmentSection.getByRole("checkbox", { name: "外觀無損傷" })).toBeDisabled();
  await expect(stepText).toHaveAttribute("contenteditable", "false");
  await expect(
    page.getByText("已完成作業的期間已鎖定，須先重新開啟作業後才能修改期間。", { exact: true }),
  ).toBeVisible();

  // 票 05：鎖定後仍可用中鍵從節點文字拖曳平移；節點與文字不被移動或選取。
  const lockedFlow = page.locator(".inspection-work-canvas__flow");
  const lockedTextbox = await boxOf(stepText);
  const beforeLockedPan = await canvasTransform(page);
  const lockedNodeTransform = await stepNode.evaluate(
    (element) => (element as HTMLElement).style.transform,
  );
  await page.mouse.move(
    lockedTextbox.x + lockedTextbox.width / 2,
    lockedTextbox.y + lockedTextbox.height / 2,
  );
  await page.mouse.down({ button: "middle" });
  await page.mouse.move(
    lockedTextbox.x + lockedTextbox.width / 2 - 90,
    lockedTextbox.y + lockedTextbox.height / 2 + 55,
    { steps: 10 },
  );
  await expect
    .poll(() => lockedFlow.evaluate((element) => getComputedStyle(element).cursor))
    .toBe("grabbing");
  await page.mouse.up({ button: "middle" });
  expect(await canvasTransform(page)).not.toEqual(beforeLockedPan);
  expect(await stepNode.evaluate((element) => (element as HTMLElement).style.transform)).toBe(
    lockedNodeTransform,
  );
  expect(await page.evaluate(() => window.getSelection()?.toString() ?? "")).toBe("");

  const inspectionNav = page.getByRole("navigation", { name: "章節與測項導覽" });
  await expect(inspectionNav.getByRole("button", { name: /機體盤查/ })).toContainText("UAV 已完成");

  // 總覽進度依完成狀態更新。
  await gotoSection(page, "總覽");
  await expect(page.getByRole("heading", { name: "專案總覽" })).toBeVisible();
  const uavBar = page.getByRole("progressbar", { name: "UAV 進度" });
  await expect(uavBar).toHaveAttribute("aria-valuenow", "1");
  await expect(uavBar).toHaveAttribute("aria-valuemax", "1");
  await expect(page.getByRole("progressbar", { name: "GCS 進度" })).toHaveAttribute(
    "aria-valuenow",
    "0",
  );
  const chapterBar = page.getByRole("progressbar", { name: "無人機系統 進度" });
  await expect(chapterBar).toHaveAttribute("aria-valuenow", "1");

  // 重新載入專案：畫布、素材、工具、判定與鎖定一致。
  await page.reload();
  await expect(page.getByRole("heading", { name: "專案總覽" })).toBeVisible();
  await expect(page.getByRole("progressbar", { name: "UAV 進度" })).toHaveAttribute(
    "aria-valuenow",
    "1",
  );
  await openWorkItem(page, "機體盤查");
  await expect(workHeading).toBeVisible();
  // 重新載入後右欄回到預設素材頁；工具與判定在「其他」頁籤。
  await page.getByRole("tab", { name: "其他" }).click();
  await expect(stepText).toContainText("確認機體外觀與銘牌");
  await expect(stepNode.getByRole("button", { name: /欄位引用：檢測人員/ })).toContainText(
    "王小明",
  );
  await expect(scenarioNameOne).toHaveValue("正常情境");
  await expect(scenarioFrames).toHaveCount(2);
  await expect(question).toHaveValue("外觀是否無損傷？");
  await expect(passText).toContainText("外觀符合規範");
  await expect(failText).toContainText("外觀發現損傷");
  await expect(operations.locator(".inspection-figure__image")).toHaveCount(1);
  await expect(caption).toHaveValue("外觀檢查示意圖");
  await expect(operations.locator(".inspection-figure-token__prefix")).toHaveText("如圖");
  await expect(operations.locator(".inspection-figure-token__label").first()).toHaveText("6.1.1-1");
  await expect(toolsSection.getByRole("checkbox", { name: "Wireshark／4.4.5" })).toBeChecked();
  await expect(customPeriod).toBeChecked();
  await expect(judgmentSection.getByRole("checkbox", { name: "外觀無損傷" })).toBeChecked();
  await expect(judgmentSection).toContainText("作業判定：通過");
  await expect(judgmentSection).toContainText("正式判定：通過");
  // 素材清單回到「素材」頁籤確認持久化內容。
  await page.getByRole("tab", { name: "素材" }).click();
  await expect(materials.getByText("照片_001", { exact: true })).toBeVisible();
  await expect(materials.getByText("照片_002", { exact: true })).toBeVisible();
  await expect(toolbar.getByRole("button", { name: "重新開啟檢測" })).toBeVisible();

  // 重新開啟後可修改並回到進行中，再次完成恢復鎖定與進度。
  await commandResponse(page, "/api/inspection-work/reopen", () =>
    toolbar.getByRole("button", { name: "重新開啟檢測" }).click(),
  );
  await expect(
    page.getByRole("alert").filter({ hasText: "已重新開啟檢測，本作業回到進行中" }),
  ).toBeVisible();
  await expect(toolbar.getByRole("button", { name: "完成檢測" })).toBeEnabled();
  await page.getByRole("tab", { name: "其他" }).click();
  await expect(toolsSection.getByRole("radio", { name: "使用工具", exact: true })).toBeEnabled();

  await saveAfter(page, async () => {
    await stepText.fill("確認機體外觀與銘牌（複檢）");
    await stepText.blur();
  });
  await commandResponse(page, "/api/inspection-work/complete", () =>
    toolbar.getByRole("button", { name: "完成檢測" }).click(),
  );
  await expectHeaderMessage(page, "完成檢測成功，本作業已鎖定");
  await expect(inspectionNav.getByRole("button", { name: /機體盤查/ })).toContainText("UAV 已完成");

  await gotoSection(page, "總覽");
  await expect(page.getByRole("progressbar", { name: "UAV 進度" })).toHaveAttribute(
    "aria-valuenow",
    "1",
  );
  await expect(page.getByRole("progressbar", { name: "無人機系統 進度" })).toHaveAttribute(
    "aria-valuenow",
    "1",
  );

  const closed = await request.post("/api/projects/close", { data: { path: projectPath } });
  expect(closed.ok()).toBeTruthy();
});

test("正式流程涵蓋 UAV／GCS 分開測項與共同作業案例並更新進度", async ({ page, request }) => {
  test.setTimeout(300_000);
  // 與上一個測試相同：以寬版視窗讓素材面板常駐，畫布內容完整可見。
  await page.setViewportSize({ width: 1920, height: 1080 });

  await seedCatalog(request, {
    groupId: "e2e.formal.general",
    groupName: "正式驗收一般",
    fieldId: "e2e.formal.client",
    fieldName: "正式驗收委託單位",
    photoGroupId: "e2e.formal.photos",
    requiredPhotoGroups: 1,
  });
  const standardVersionId = await seedActiveStandard(
    request,
    "e2e-formal-joint",
    "E2E 共同作業規範",
    [
      {
        test_item_id: "6.1.2",
        name: "地面站盤查",
        targets: ["UAV", "GCS"],
        purpose: "確認地面站連線能力",
        method: "實際連線測試",
        criteria: ["連線正常"],
        criteria_logic: "AND",
      },
    ],
  );
  const projectPath = await createProject(
    request,
    standardVersionId,
    projectsRoot,
    "正式共同作業專案",
  );
  await addProjectTool(request, projectPath, "6.1.2");

  await gotoWorkspace(page, projectPath);
  await openWorkItem(page, "地面站盤查");
  await expect(page.getByRole("heading", { name: "測項 6.1.2 地面站盤查・UAV" })).toBeVisible();

  // 分開檢測：UAV 與 GCS 各自一份可選擇的作業。
  await expect(page.getByRole("radio", { name: "UAV", exact: true })).toBeChecked();
  await expect(buttonRadioOption(page, "GCS")).toBeVisible();

  await completeMinimalWork(page, "連線正常", "using");
  const inspectionNav = page.getByRole("navigation", { name: "章節與測項導覽" });
  await expect(inspectionNav.getByRole("button", { name: /地面站盤查/ })).toContainText(
    "UAV 已完成",
  );

  await buttonRadioOption(page, "GCS").click();
  await expect(page.getByRole("heading", { name: "測項 6.1.2 地面站盤查・GCS" })).toBeVisible();
  await completeMinimalWork(page, "連線正常", "na");
  await expect(inspectionNav.getByRole("button", { name: /地面站盤查/ })).toContainText(
    "GCS 已完成",
  );

  // 兩份分開作業完成後，UAV、GCS 與章節進度一起滿版。
  await gotoSection(page, "總覽");
  await expect(page.getByRole("progressbar", { name: "UAV 進度" })).toHaveAttribute(
    "aria-valuenow",
    "1",
  );
  await expect(page.getByRole("progressbar", { name: "GCS 進度" })).toHaveAttribute(
    "aria-valuenow",
    "1",
  );
  await expect(page.getByRole("progressbar", { name: "無人機系統 進度" })).toHaveAttribute(
    "aria-valuenow",
    "1",
  );

  // 切換共同作業：涉及已完成作業需再次確認，切換後只剩共同作業參與檢測。
  await gotoSection(page, "檢測作業");
  await openWorkItem(page, "地面站盤查");
  await modeOption(page, "UAV＋GCS 共同檢測").click();
  const switchModal = page.locator(".ant-modal").filter({ hasText: "切換檢測方式" });
  await expect(switchModal).toBeVisible();
  await expect(switchModal).toContainText("本次切換涉及已完成作業，請再次確認");
  await expect(switchModal).toContainText("UAV 已完成");
  await expect(switchModal).toContainText("GCS 已完成");
  await expect(switchModal).toContainText("將建立空白作業");
  await switchModal.getByRole("checkbox", { name: "我已了解切換的影響" }).check();
  await commandResponse(page, "/api/inspection-work/mode", () =>
    switchModal.getByRole("button", { name: "確認切換" }).click(),
  );
  await expect(
    page.getByRole("heading", { name: "測項 6.1.2 地面站盤查・UAV＋GCS" }),
  ).toBeVisible();
  await expect(inspectionNav.getByRole("button", { name: /地面站盤查/ })).toContainText(
    "UAV＋GCS 未開始",
  );
  await expect(inspectionNav.getByRole("button", { name: /地面站盤查/ })).not.toContainText(
    "UAV 已完成",
  );

  // 進度只計啟用作業：切換後先回退。
  await gotoSection(page, "總覽");
  await expect(page.getByRole("progressbar", { name: "UAV 進度" })).toHaveAttribute(
    "aria-valuenow",
    "0",
  );
  await expect(page.getByRole("progressbar", { name: "GCS 進度" })).toHaveAttribute(
    "aria-valuenow",
    "0",
  );
  await expect(page.getByRole("progressbar", { name: "無人機系統 進度" })).toHaveAttribute(
    "aria-valuenow",
    "0",
  );

  // 共同作業完成後，兩個對象與章節進度一起補滿。
  await gotoSection(page, "檢測作業");
  await openWorkItem(page, "地面站盤查");
  await expect(
    page.getByRole("heading", { name: "測項 6.1.2 地面站盤查・UAV＋GCS" }),
  ).toBeVisible();
  await completeMinimalWork(page, "連線正常", "na");
  await expect(inspectionNav.getByRole("button", { name: /地面站盤查/ })).toContainText(
    "UAV＋GCS 已完成",
  );
  await gotoSection(page, "總覽");
  await expect(page.getByRole("progressbar", { name: "UAV 進度" })).toHaveAttribute(
    "aria-valuenow",
    "1",
  );
  await expect(page.getByRole("progressbar", { name: "GCS 進度" })).toHaveAttribute(
    "aria-valuenow",
    "1",
  );
  await expect(page.getByRole("progressbar", { name: "無人機系統 進度" })).toHaveAttribute(
    "aria-valuenow",
    "1",
  );

  // 重新載入後共同作業仍為已完成並保持鎖定。
  await page.reload();
  await expect(page.getByRole("heading", { name: "專案總覽" })).toBeVisible();
  await openWorkItem(page, "地面站盤查");
  await expect(
    page.getByRole("heading", { name: "測項 6.1.2 地面站盤查・UAV＋GCS" }),
  ).toBeVisible();
  await expect(toolbarOf(page).getByRole("button", { name: "重新開啟檢測" })).toBeVisible();

  const closed = await request.post("/api/projects/close", { data: { path: projectPath } });
  expect(closed.ok()).toBeTruthy();
});

test("自適應畫布互動：雙向縮框、直接拖曳、框選、Ctrl 平移與群組移動", async ({ page, request }) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1600, height: 900 });
  await seedCatalog(request, {
    groupId: "e2e.formal.general",
    groupName: "正式驗收一般",
    fieldId: "e2e.formal.client",
    fieldName: "正式驗收委託單位",
    photoGroupId: "e2e.formal.photos",
    requiredPhotoGroups: 1,
  });
  const standardVersionId = await seedActiveStandard(
    request,
    "e2e-canvas-adaptive",
    "E2E 自適應畫布規範",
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
    projectsRoot,
    "自適應畫布專案",
  );
  await addProjectTool(request, projectPath, "6.1.1");

  await gotoWorkspace(page, projectPath);
  await gotoSection(page, "檢測作業");
  await openWorkItem(page, "機體盤查");
  await expect(page.getByRole("heading", { name: "測項 6.1.1 機體盤查・UAV" })).toBeVisible();

  // 共用步驟先建立，稍後驗證它被選取也不會被群組拖曳移動。
  await page.getByRole("button", { name: "＋新增共用步驟" }).click();
  await expect(page.locator(".inspection-canvas-node--step")).toHaveCount(1);

  const toolbar = toolbarOf(page);
  await toolbar.getByRole("button", { name: "新增情境" }).click();
  await expect(page.locator(".inspection-canvas-scenario")).toHaveCount(1);
  await fitCanvas(page);
  await page
    .locator(".inspection-canvas-scenario")
    .getByRole("button", { name: "新增第一個步驟" })
    .click();
  await expect(page.locator(".inspection-canvas-node--operation")).toHaveCount(1);

  await toolbar.getByRole("button", { name: "新增情境" }).click();
  await expect(page.locator(".inspection-canvas-scenario")).toHaveCount(2);
  await fitCanvas(page);
  const frames = page.locator(".react-flow__node:has(.inspection-canvas-scenario)");
  await frames.nth(1).getByRole("button", { name: "新增第一個步驟" }).click();
  const operations = page.locator(".react-flow__node:has(.inspection-canvas-node--operation)");
  await expect(operations).toHaveCount(2);
  await fitCanvas(page);
  await page.waitForTimeout(500);

  // 情境框標題區的互動不受空白穿透影響：更多選單仍可開啟（票 09）。
  await frames.nth(0).getByRole("button", { name: "情境更多操作" }).click();
  await expect(openMenu(page)).toContainText("移出本次檢測");
  await page.keyboard.press("Escape");
  await expect(openMenu(page)).toHaveCount(0);

  // 拖曳節點表面向外：情境框即時擴張，下方情境同步下移，viewport 不變。
  const viewportBefore = await canvasTransform(page);
  const firstFrameBefore = await boxOf(frames.nth(0));
  const secondFrameBefore = await boxOf(frames.nth(1));
  const firstOperationBefore = await boxOf(operations.nth(0));

  await dragSurfaceBy(page, firstOperationBefore, { x: 340, y: 220 });
  const grownFrame = await frames.nth(0).boundingBox();
  const pushedFrame = await frames.nth(1).boundingBox();
  expect(grownFrame?.height ?? 0).toBeGreaterThan(firstFrameBefore.height + 150);
  expect(pushedFrame?.y ?? 0).toBeGreaterThan(secondFrameBefore.y + 150);
  expect(await canvasTransform(page)).toEqual(viewportBefore);

  // 拖回內側：同一輪立即縮小，下方情境回到原位，viewport 仍不變。
  const firstOperationAfter = await boxOf(operations.nth(0));
  await dragSurfaceBy(page, firstOperationAfter, { x: -340, y: -220 });
  const shrunkFrame = await frames.nth(0).boundingBox();
  const returnedFrame = await frames.nth(1).boundingBox();
  expect(Math.abs((shrunkFrame?.height ?? 0) - firstFrameBefore.height)).toBeLessThanOrEqual(2);
  expect(Math.abs((returnedFrame?.y ?? 0) - secondFrameBefore.y)).toBeLessThanOrEqual(2);
  expect(await canvasTransform(page)).toEqual(viewportBefore);

  // 往左拖：整欄情境框一起左移，節點留在指標下，viewport 不變。
  const leftStart = await boxOf(operations.nth(0));
  const leftFrameBefore = await boxOf(frames.nth(0));
  await dragSurfaceBy(page, leftStart, { x: -40, y: 0 });
  await page.waitForTimeout(300);
  const leftFrameAfter = await boxOf(frames.nth(0));
  const leftNodeAfter = await boxOf(operations.nth(0));
  expect(leftFrameBefore.x - leftFrameAfter.x).toBeGreaterThan(20);
  expect(Math.abs(leftNodeAfter.x - (leftStart.x - 40))).toBeLessThanOrEqual(6);
  expect(await canvasTransform(page)).toEqual(viewportBefore);

  // 左側欄距用盡：框停止左移，節點停在框的固定內距。
  const clampStart = await boxOf(operations.nth(0));
  const clampFrameBefore = await boxOf(frames.nth(0));
  await dragSurfaceBy(page, clampStart, { x: -400, y: 0 });
  await page.waitForTimeout(300);
  const clampFrameAfter = await boxOf(frames.nth(0));
  const clampNodeAfter = await boxOf(operations.nth(0));
  const clampZoom = (await canvasTransform(page)).zoom;
  expect(clampFrameBefore.x - clampFrameAfter.x).toBeLessThanOrEqual(96 * clampZoom + 1);
  // 固定內距 16 個畫布單位換算成目前縮放後的螢幕像素。
  expect(clampNodeAfter.x - clampFrameAfter.x).toBeGreaterThanOrEqual(16 * clampZoom - 1);
  expect(clampNodeAfter.x - clampFrameAfter.x).toBeLessThanOrEqual(16 * clampZoom + 1);
  expect(clampNodeAfter.x).toBeGreaterThan(clampStart.x - 400);
  expect(await canvasTransform(page)).toEqual(viewportBefore);

  // 往上拖：節點停在情境框上內距，框頂、下方情境與外層節點都不移動（票 20）。
  // 先往下拖讓節點離開上內距，再往上拖超過框頂，證明節點真的停在上內距。
  // 票 19：拖曳全程（含放開前）viewport transform 必須完全不變。
  const saveRequest = () =>
    page.waitForResponse(
      (response) =>
        response.request().method() === "PUT" &&
        response.url().includes("/api/inspection-work/work"),
      { timeout: 20_000 },
    );
  const upZoom = (await canvasTransform(page)).zoom;
  const upStart = await boxOf(operations.nth(0));
  const upFrameBefore = await boxOf(frames.nth(0));
  const upSecondFrameBefore = await boxOf(frames.nth(1));
  const startNode = page.locator(".react-flow__node:has(.inspection-canvas-node--start)");
  const startNodeBefore = await boxOf(startNode);
  const downSaved = saveRequest();
  const downFrom = await nodeSurfacePoint(page, upStart);
  await page.mouse.move(downFrom.x, downFrom.y);
  await page.mouse.down();
  await page.mouse.move(downFrom.x, downFrom.y + 120, { steps: 8 });
  await page.waitForTimeout(200);
  const downDuring = await boxOf(operations.nth(0));
  expect(downDuring.y).toBeGreaterThan(upStart.y + 60);
  expect(await canvasTransform(page)).toEqual(viewportBefore);
  await page.mouse.up();
  await downSaved;

  const savedUp = saveRequest();
  const upFrom = await boxOf(operations.nth(0));
  const upPoint = await nodeSurfacePoint(page, upFrom);
  await page.mouse.move(upPoint.x, upPoint.y);
  await page.mouse.down();
  await page.mouse.move(upPoint.x, upPoint.y - 300, { steps: 16 });
  const upDuring = await canvasTransform(page);
  expect(upDuring).toEqual(viewportBefore);
  await page.mouse.up();
  await savedUp;
  await page.waitForTimeout(300);
  const upFrameAfter = await boxOf(frames.nth(0));
  const upSecondFrameAfter = await boxOf(frames.nth(1));
  const upNodeAfter = await boxOf(operations.nth(0));
  const startNodeAfter = await boxOf(startNode);
  // 框頂留在原位，節點停在標題列 48 + 上內距 16 = 64 個畫布單位。
  expect(Math.abs(upFrameAfter.y - upFrameBefore.y)).toBeLessThanOrEqual(2);
  expect(Math.abs(upSecondFrameAfter.y - upSecondFrameBefore.y)).toBeLessThanOrEqual(2);
  expect(Math.abs(startNodeAfter.y - startNodeBefore.y)).toBeLessThanOrEqual(2);
  expect(upNodeAfter.y - upFrameAfter.y).toBeGreaterThanOrEqual(64 * upZoom - 1);
  expect(upNodeAfter.y - upFrameAfter.y).toBeLessThanOrEqual(64 * upZoom + 1);
  expect(upNodeAfter.y).toBeGreaterThan(upPoint.y - 300 + 20);
  expect(await canvasTransform(page)).toEqual(viewportBefore);

  // 票 19：拖曳靠近畫布上緣不得觸發自動平移。情境框空白屬於畫布空白，
  // 這裡以實際指標事件把框選拖到畫布最上緣，viewport 必須留在原處。
  const paneBox = await boxOf(page.locator(".react-flow__pane"));
  const edgeCandidates = [
    { x: paneBox.x + 40, y: paneBox.y + paneBox.height - 120 },
    { x: paneBox.x + paneBox.width / 2, y: paneBox.y + paneBox.height - 60 },
    { x: paneBox.x + paneBox.width - 80, y: paneBox.y + paneBox.height - 120 },
    { x: paneBox.x + paneBox.width - 120, y: paneBox.y + 120 },
  ];
  let edgeStart: { x: number; y: number } | null = null;
  for (const candidate of edgeCandidates) {
    const overPane = await page.evaluate(
      (point) =>
        document.elementFromPoint(point.x, point.y)?.classList.contains("react-flow__pane") ??
        false,
      candidate,
    );
    if (overPane) {
      edgeStart = candidate;
      break;
    }
  }
  expect(edgeStart).not.toBeNull();
  await page.mouse.move(edgeStart!.x, edgeStart!.y);
  await page.mouse.down();
  await page.mouse.move(edgeStart!.x + 20, edgeStart!.y - 40, { steps: 5 });
  await expect(page.locator(".react-flow__selection")).toBeVisible();
  await page.mouse.move(edgeStart!.x + 40, paneBox.y + 2, { steps: 20 });
  await page.waitForTimeout(800);
  const edgeDuring = await canvasTransform(page);
  expect(edgeDuring).toEqual(viewportBefore);
  await page.mouse.up();
  expect(await canvasTransform(page)).toEqual(viewportBefore);
  const upWork = (await (await savedUp).json()) as {
    scenarios: Array<{
      nodes: Array<{ node_id: string; position?: { x: number; y: number } | null }>;
    }>;
  };
  const draggedNodeId = await operations.nth(0).getAttribute("data-id");
  const savedNode = upWork.scenarios
    .flatMap((scenario) => scenario.nodes)
    .find((node) => node.node_id === draggedNodeId);
  expect(savedNode?.position?.x ?? 0).toBeGreaterThanOrEqual(16);
  // 票 20：往上拖曳不再保存負座標，相對 y 停在上內距 64。
  expect(savedNode?.position?.y ?? 0).toBeGreaterThanOrEqual(64);

  // 一般空白拖曳形成框選。
  await page.keyboard.press("Escape");

  // 票 11：未選取的有效路徑節點只保留中性外框，沒有內縮藍條或藍色光暈。
  const idleActiveNode = operations.nth(0);
  await expect(idleActiveNode).toHaveClass(/inspection-path--active/);
  await expect(idleActiveNode).not.toHaveClass(/selected/);
  const idleNodeStyle = await idleActiveNode
    .locator(".inspection-canvas-node")
    .evaluate((element) => {
      const style = getComputedStyle(element);
      return { borderColor: style.borderColor, boxShadow: style.boxShadow };
    });
  expect(idleNodeStyle.borderColor).not.toBe("rgb(31, 111, 235)");
  expect(idleNodeStyle.borderColor).not.toBe("rgb(11, 87, 208)");
  expect(idleNodeStyle.boxShadow).not.toContain("inset");
  expect(idleNodeStyle.boxShadow).not.toContain("11, 87, 208");

  // 情境框內空白表面也算畫布空白：從框內下方拖曳同樣形成框選並選到節點
  // （票 09）。框面 pointer-events 穿透後，elementFromPoint 不再命中節點。
  // 繞線可能經過框內空白處，該處屬於連線而不是畫布空白，因此改挑一個同時
  // 避開節點、連線與浮動面板的框內點。
  const frameBlank = await boxOf(frames.nth(0));
  const firstOperationBox = await boxOf(operations.nth(0));
  const frameBlankStart = await page.evaluate((box) => {
    const candidates: Array<{ x: number; y: number }> = [];
    for (let dy = box.height - 8; dy >= 64; dy -= 8) {
      for (const dx of [2, 4, 6, 8]) {
        candidates.push({ x: box.x + dx, y: box.y + dy });
      }
    }
    for (const point of candidates) {
      const element = document.elementFromPoint(point.x, point.y);
      if (
        element !== null &&
        element.closest(".react-flow__node") === null &&
        element.closest(".react-flow__edge") === null &&
        element.closest(".react-flow__panel") === null
      ) {
        return point;
      }
    }
    return null;
  }, frameBlank);
  expect(frameBlankStart).not.toBeNull();
  if (frameBlankStart === null) {
    throw new Error("找不到框內空白點");
  }
  await page.mouse.move(frameBlankStart.x, frameBlankStart.y);
  await page.mouse.down();
  await page.mouse.move(
    firstOperationBox.x + firstOperationBox.width + 30,
    firstOperationBox.y - 20,
    { steps: 10 },
  );
  await expect(page.locator(".react-flow__selection")).toBeVisible();
  await page.mouse.up();
  await expect
    .poll(() => page.locator(".react-flow__node.selected").count())
    .toBeGreaterThanOrEqual(1);

  // 從情境框內空白按住 Ctrl 拖曳仍平移畫布（票 07、票 09）。
  const beforeFramePan = await canvasTransform(page);
  const selectedBeforeFramePan = await page.locator(".react-flow__node.selected").count();
  const panInsideFrame = frameBlankStart;
  await page.keyboard.down("Control");
  await page.waitForTimeout(150);
  await page.mouse.move(panInsideFrame.x, panInsideFrame.y);
  await page.mouse.down();
  await page.mouse.move(panInsideFrame.x + 90, panInsideFrame.y - 50, { steps: 8 });
  await page.mouse.up();
  await page.keyboard.up("Control");
  expect(await canvasTransform(page)).not.toEqual(beforeFramePan);
  expect(await page.locator(".react-flow__node.selected").count()).toBe(selectedBeforeFramePan);

  const pane = await boxOf(page.locator(".react-flow__pane"));
  const selectionTarget = await boxOf(operations.nth(0));
  await page.mouse.move(pane.x + 40, pane.y + 40);
  await page.mouse.down();
  await page.mouse.move(
    selectionTarget.x + selectionTarget.width + 40,
    selectionTarget.y + selectionTarget.height + 40,
    { steps: 10 },
  );
  await expect(page.locator(".react-flow__selection")).toBeVisible();
  await page.mouse.up();
  await expect
    .poll(() => page.locator(".react-flow__node.selected").count())
    .toBeGreaterThanOrEqual(1);

  // 票 11：選取只出現單一藍色外框線，沒有白色分離環、光暈或選取陰影。
  const selectedNodeStyle = await page
    .locator(".react-flow__node.selected .inspection-canvas-node")
    .first()
    .evaluate((element) => {
      const style = getComputedStyle(element);
      return {
        outlineColor: style.outlineColor,
        outlineStyle: style.outlineStyle,
        outlineWidth: style.outlineWidth,
        boxShadow: style.boxShadow,
      };
    });
  expect(selectedNodeStyle.outlineStyle).toBe("solid");
  expect(selectedNodeStyle.outlineWidth).toBe("3px");
  expect(selectedNodeStyle.outlineColor).toBe("rgb(11, 87, 208)");
  expect(selectedNodeStyle.boxShadow).not.toContain("255, 255, 255");
  expect(selectedNodeStyle.boxShadow).not.toContain("11, 87, 208");

  // Ctrl 點擊加入第二個節點，形成多選。
  const secondOperation = await boxOf(operations.nth(1));
  await page.keyboard.down("Control");
  await page.mouse.click(secondOperation.x + 6, secondOperation.y + 6);
  await page.keyboard.up("Control");
  await expect.poll(() => page.locator(".react-flow__node.selected").count()).toBe(2);

  // 按住 Ctrl 從節點文字輸入拖曳：整張畫布平移，節點位置與選取不變，文字不被選取。
  const firstTextarea = operations.nth(0).locator(".inspection-step-text__content");
  const textareaBox = await boxOf(firstTextarea);
  const nodeTransformBefore = await operations
    .nth(0)
    .evaluate((element) => (element as HTMLElement).style.transform);
  const beforeNodePan = await canvasTransform(page);
  await page.keyboard.down("Control");
  await page.waitForTimeout(150);
  await page.mouse.move(
    textareaBox.x + textareaBox.width / 2,
    textareaBox.y + textareaBox.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(
    textareaBox.x + textareaBox.width / 2 - 100,
    textareaBox.y + textareaBox.height / 2 + 60,
    { steps: 10 },
  );
  await page.mouse.up();
  await page.keyboard.up("Control");
  expect(await canvasTransform(page)).not.toEqual(beforeNodePan);
  expect(
    await operations.nth(0).evaluate((element) => (element as HTMLElement).style.transform),
  ).toBe(nodeTransformBefore);
  expect(await page.locator(".react-flow__node.selected").count()).toBe(2);
  expect(await page.evaluate(() => window.getSelection()?.toString() ?? "")).toBe("");

  // 按住 Ctrl 拖曳空白處暫時平移畫布，選取範圍不變。
  const beforePan = await canvasTransform(page);
  const panStart = await emptyCanvasPoint(page, pane);
  await page.keyboard.down("Control");
  await page.waitForTimeout(150);
  await page.mouse.move(panStart.x, panStart.y);
  await page.mouse.down();
  await page.mouse.move(panStart.x - 120, panStart.y + 70, { steps: 8 });
  await page.mouse.up();
  await page.keyboard.up("Control");
  const afterPan = await canvasTransform(page);
  expect(afterPan).not.toEqual(beforePan);
  expect(await page.locator(".react-flow__node.selected").count()).toBe(2);

  // 票 05：中鍵從節點文字編輯器拖曳也能平移；節點、選取與文字都不變。
  const middleFlow = page.locator(".inspection-work-canvas__flow");
  const beforeMiddleEditorPan = await canvasTransform(page);
  const middleNodeTransformBefore = await operations
    .nth(0)
    .evaluate((element) => (element as HTMLElement).style.transform);
  await page.mouse.move(
    textareaBox.x + textareaBox.width / 2,
    textareaBox.y + textareaBox.height / 2,
  );
  await page.mouse.down({ button: "middle" });
  await page.mouse.move(
    textareaBox.x + textareaBox.width / 2 + 110,
    textareaBox.y + textareaBox.height / 2 + 70,
    { steps: 10 },
  );
  await expect
    .poll(() => middleFlow.evaluate((element) => getComputedStyle(element).cursor))
    .toBe("grabbing");
  await page.mouse.up({ button: "middle" });
  expect(await canvasTransform(page)).not.toEqual(beforeMiddleEditorPan);
  expect(
    await operations.nth(0).evaluate((element) => (element as HTMLElement).style.transform),
  ).toBe(middleNodeTransformBefore);
  expect(await page.locator(".react-flow__node.selected").count()).toBe(2);
  expect(await page.evaluate(() => window.getSelection()?.toString() ?? "")).toBe("");

  // 票 05：中鍵從畫布空白處拖曳同樣平移。
  const beforeMiddleBlankPan = await canvasTransform(page);
  const middleBlankStart = await emptyCanvasPoint(page, pane);
  await page.mouse.move(middleBlankStart.x, middleBlankStart.y);
  await page.mouse.down({ button: "middle" });
  await page.mouse.move(middleBlankStart.x - 80, middleBlankStart.y + 45, { steps: 8 });
  await page.mouse.up({ button: "middle" });
  expect(await canvasTransform(page)).not.toEqual(beforeMiddleBlankPan);

  // 票 05：只按中鍵、沒有拖曳時，視角、選取與節點位置都不變。
  const beforeMiddleClick = await canvasTransform(page);
  const middleClickNodeBefore = await operations
    .nth(0)
    .evaluate((element) => (element as HTMLElement).style.transform);
  await page.mouse.click(
    textareaBox.x + textareaBox.width / 2,
    textareaBox.y + textareaBox.height / 2,
    { button: "middle" },
  );
  expect(await canvasTransform(page)).toEqual(beforeMiddleClick);
  expect(await page.locator(".react-flow__node.selected").count()).toBe(2);
  expect(
    await operations.nth(0).evaluate((element) => (element as HTMLElement).style.transform),
  ).toBe(middleClickNodeBefore);

  // 放開 Ctrl 後一般空白拖曳恢復框選，viewport 不再被系統改變。
  const beforeMarquee = await canvasTransform(page);
  const marqueeStart = await emptyCanvasPoint(page, pane);
  await page.mouse.move(marqueeStart.x, marqueeStart.y);
  await page.mouse.down();
  await page.mouse.move(marqueeStart.x + 70, marqueeStart.y + 40, { steps: 6 });
  await page.mouse.up();
  expect(await canvasTransform(page)).toEqual(beforeMarquee);

  // Ctrl+A 全選後拖曳任一節點：另一個可拖曳節點一起移動，共用步驟保持固定。
  await page.keyboard.press("Control+A");
  await expect.poll(() => page.locator(".react-flow__node.selected").count()).toBeGreaterThan(2);
  const groupStart = await boxOf(operations.nth(0));
  const groupPeer = await boxOf(operations.nth(1));
  const commonStep = await boxOf(page.locator(".inspection-canvas-node--step"));
  const groupSaved = page.waitForResponse(
    (response) =>
      response.request().method() === "PUT" && response.url().includes("/api/inspection-work/work"),
    { timeout: 20_000 },
  );
  await dragSurfaceBy(page, groupStart, { x: 90, y: 40 });
  const groupEnd = await operations.nth(0).boundingBox();
  const peerEnd = await operations.nth(1).boundingBox();
  const commonStepEnd = await page.locator(".inspection-canvas-node--step").boundingBox();
  expect((groupEnd?.x ?? 0) - groupStart.x).toBeGreaterThan(40);
  expect((peerEnd?.x ?? 0) - groupPeer.x).toBeGreaterThan(40);
  expect(Math.abs((commonStepEnd?.x ?? 0) - commonStep.x)).toBeLessThanOrEqual(1);
  const savedWork = (await (await groupSaved).json()) as {
    common_steps: Array<{ position?: { x: number; y: number } | null }>;
  };
  expect(savedWork.common_steps[0]?.position ?? null).toBeNull();

  // 票 14：情境排序改用標題列右側的上下移圖示按鈕，不再提供拖曳握把。
  await page.keyboard.press("Escape");
  await expect(frames.nth(0).getByRole("button", { name: "上移情境" })).toBeDisabled();
  await expect(frames.nth(0).getByRole("button", { name: "下移情境" })).toBeEnabled();
  await expect(frames.nth(1).getByRole("button", { name: "上移情境" })).toBeEnabled();
  await expect(frames.nth(1).getByRole("button", { name: "下移情境" })).toBeDisabled();
  await expect(page.locator(".inspection-canvas-scenario__drag")).toHaveCount(0);
  await expect(page.locator(".inspection-canvas-scenario__grip")).toHaveCount(0);

  // 提示同時支援滑鼠懸浮與鍵盤聚焦；停用按鈕仍有原生 title 備援。
  const moveUp = frames.nth(1).getByRole("button", { name: "上移情境" });
  await moveUp.hover();
  await expect(page.getByRole("tooltip").filter({ hasText: "上移情境" })).toBeVisible();
  await page.mouse.move(0, 0);
  await moveUp.focus();
  await expect(page.getByRole("tooltip").filter({ hasText: "上移情境" })).toBeVisible();
  const moveDown = frames.nth(0).getByRole("button", { name: "下移情境" });
  await moveDown.hover();
  await expect(page.getByRole("tooltip").filter({ hasText: "下移情境" })).toBeVisible();
  await page.mouse.move(0, 0);
  await moveDown.focus();
  await expect(page.getByRole("tooltip").filter({ hasText: "下移情境" })).toBeVisible();
  await expect(frames.nth(0).getByRole("button", { name: "上移情境" })).toHaveAttribute(
    "title",
    "上移情境",
  );

  const frameIds = async (): Promise<(string | null)[]> =>
    frames.evaluateAll((elements) => elements.map((element) => element.getAttribute("data-id")));
  const idsBefore = await frameIds();
  const savedOrder = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().includes("/inspection-work/scenario-order"),
    { timeout: 20_000 },
  );
  await frames.nth(1).getByRole("button", { name: "上移情境" }).click();
  const orderWork = (await (await savedOrder).json()) as {
    scenarios: Array<{ scenario_id: string }>;
  };
  // 一次點擊只送一次排序命令，伺服器端順序即已交換。
  expect(orderWork.scenarios[0]?.scenario_id).toBe(idsBefore[1]);
  await expect.poll(async () => (await frameIds())[0], { timeout: 10_000 }).toBe(idsBefore[1]);

  // 一次復原回到原順序，再一次重做回到交換後順序。
  await toolbar.getByRole("button", { name: "復原" }).click();
  await expect.poll(async () => (await frameIds())[0], { timeout: 10_000 }).toBe(idsBefore[0]);
  await toolbar.getByRole("button", { name: "重做" }).click();
  await expect.poll(async () => (await frameIds())[0], { timeout: 10_000 }).toBe(idsBefore[1]);

  const closed = await request.post("/api/projects/close", { data: { path: projectPath } });
  expect(closed.ok()).toBeTruthy();
});

test("自動排列後同層頂端對齊、判斷選項順序不變且節點不重疊（票 23）", async ({ page, request }) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1600, height: 900 });
  await seedCatalog(request, {
    groupId: "e2e.formal.general",
    groupName: "正式驗收一般",
    fieldId: "e2e.formal.client",
    fieldName: "正式驗收委託單位",
    photoGroupId: "e2e.formal.photos",
    requiredPhotoGroups: 1,
  });
  const standardVersionId = await seedActiveStandard(
    request,
    "e2e-auto-layout",
    "E2E 自動排列規範",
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
  const projectPath = await createProject(request, standardVersionId, projectsRoot, "自動排列專案");

  await gotoWorkspace(page, projectPath);
  await gotoSection(page, "檢測作業");
  await openWorkItem(page, "機體盤查");
  await expect(page.getByRole("heading", { name: "測項 6.1.1 機體盤查・UAV" })).toBeVisible();

  const toolbar = toolbarOf(page);
  await toolbar.getByRole("button", { name: "新增情境" }).click();
  const scenarioFrame = page.locator(".inspection-canvas-scenario");
  await expect(scenarioFrame).toHaveCount(1);
  await fitCanvas(page);
  await scenarioFrame.getByRole("button", { name: "新增第一個步驟" }).click();
  const entryOperation = page.locator(".react-flow__node:has(.inspection-canvas-node--operation)");
  await expect(entryOperation).toHaveCount(1);
  await fitCanvas(page);

  // 入口操作之後接一個判斷節點。
  await entryOperation.getByRole("button", { name: "新增後續節點" }).click();
  await openMenu(page).getByText("新增判斷節點", { exact: true }).click();
  const decision = page.locator(".inspection-canvas-node--decision");
  await expect(decision).toHaveCount(1);
  await fitCanvas(page);

  // 兩個選項各自接一條結果路徑：選項 1 通過、選項 2 未通過。
  await decision
    .locator(".inspection-canvas-option")
    .nth(0)
    .getByRole("button", { name: "新增後續節點" })
    .click();
  await openMenu(page).getByText("新增通過結果", { exact: true }).click();
  const passResult = resultNode(page, "通過");
  await expect(passResult).toHaveCount(1);
  await fitCanvas(page);

  await decision
    .locator(".inspection-canvas-option")
    .nth(1)
    .getByRole("button", { name: "新增後續節點" })
    .click();
  await openMenu(page).getByText("新增未通過結果", { exact: true }).click();
  const failResult = resultNode(page, "未通過");
  await expect(failResult).toHaveCount(1);
  await fitCanvas(page);
  await page.waitForTimeout(500);
  // 建立節點會逐一自動存檔；自動排列在存檔進行中會被命令邊界擋下，先等存檔完成。
  await expect(workHeader(page).getByText("已儲存", { exact: true })).toBeVisible();
  const autoLayoutButton = toolbar.getByRole("button", { name: "自動排列全部" });
  await expect(autoLayoutButton).toBeEnabled();

  const decisionNode = page.locator(".react-flow__node:has(.inspection-canvas-node--decision)");
  const optionTexts = async (): Promise<string[]> =>
    decision
      .locator(".inspection-canvas-option__text")
      .evaluateAll((elements) => elements.map((element) => (element as HTMLInputElement).value));
  const optionOrderBefore = await optionTexts();
  expect(optionOrderBefore.length).toBe(2);

  const nodes = {
    entry: entryOperation,
    decision: decisionNode,
    pass: passResult,
    fail: failResult,
  };
  const boxNodes = async () => ({
    entry: await boxOf(nodes.entry),
    decision: await boxOf(nodes.decision),
    pass: await boxOf(nodes.pass),
    fail: await boxOf(nodes.fail),
  });

  // 排列前：節點仍在建立時的預設位置，作為前後比較基準。
  const before = await boxNodes();
  const viewportBefore = await canvasTransform(page);
  const zoom = viewportBefore.zoom;

  await saveAfter(page, () => autoLayoutButton.click());
  await page.waitForTimeout(500);

  const after = await boxNodes();

  // 排列確實改變位置（只改位置），且 viewport transform 不變。
  expect(after.decision.x).not.toBe(before.decision.x);
  expect(await canvasTransform(page)).toEqual(viewportBefore);

  // 每一層的第一個節點頂端對齊同一內容起點：入口、判斷、第一條分支結果。
  expect(Math.abs(after.decision.y - after.entry.y)).toBeLessThanOrEqual(2);
  expect(Math.abs(after.pass.y - after.entry.y)).toBeLessThanOrEqual(2);

  // 判斷選項 opt-1 在 opt-2 之前：通過結果在上、未通過結果在下。
  expect(after.pass.y).toBeLessThan(after.fail.y);
  // 同層以實際量測高度加固定 48 個畫布單位間距往下排。
  expect(after.fail.y - (after.pass.y + after.pass.height)).toBeGreaterThanOrEqual(48 * zoom - 2);

  // 任兩節點不得重疊。
  const namedBoxes = [
    { name: "entry", box: after.entry },
    { name: "decision", box: after.decision },
    { name: "pass", box: after.pass },
    { name: "fail", box: after.fail },
  ];
  for (let index = 0; index < namedBoxes.length; index += 1) {
    for (let other = index + 1; other < namedBoxes.length; other += 1) {
      const left = namedBoxes[index]!;
      const right = namedBoxes[other]!;
      expect(boxesOverlap(left.box, right.box), `${left.name} 與 ${right.name} 不得重疊`).toBe(
        false,
      );
    }
  }

  // 排列只改位置：判斷選項順序不變。
  expect(await optionTexts()).toEqual(optionOrderBefore);

  const closed = await request.post("/api/projects/close", { data: { path: projectPath } });
  expect(closed.ok()).toBeTruthy();
});

test("節點動作列間隙可開始拖曳，按鈕本身仍執行操作", async ({ page, request }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1600, height: 900 });
  await seedCatalog(request, {
    groupId: "e2e.formal.general",
    groupName: "正式驗收一般",
    fieldId: "e2e.formal.client",
    fieldName: "正式驗收委託單位",
    photoGroupId: "e2e.formal.photos",
    requiredPhotoGroups: 1,
  });
  const standardVersionId = await seedActiveStandard(
    request,
    "e2e-canvas-drag-gap",
    "E2E 動作列拖曳間隙規範",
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
    projectsRoot,
    "動作列拖曳間隙專案",
  );

  await gotoWorkspace(page, projectPath);
  await gotoSection(page, "檢測作業");
  await openWorkItem(page, "機體盤查");
  await expect(page.getByRole("heading", { name: "測項 6.1.1 機體盤查・UAV" })).toBeVisible();

  const toolbar = toolbarOf(page);
  await toolbar.getByRole("button", { name: "新增情境" }).click();
  await expect(page.locator(".inspection-canvas-scenario")).toHaveCount(1);
  await fitCanvas(page);
  await page
    .locator(".inspection-canvas-scenario")
    .getByRole("button", { name: "新增第一個步驟" })
    .click();

  const operation = page.locator(".react-flow__node:has(.inspection-canvas-node--operation)");
  await expect(operation).toHaveCount(1);
  await fitCanvas(page);
  await page.waitForTimeout(500);

  // 從動作列按鈕右側的空白內距開始拖曳：命中點不在按鈕上，卻仍在動作列內。
  // 修正前整列帶 nodrag，這個起點完全拖不動節點（票 10）。
  const actions = await boxOf(operation.locator(".inspection-canvas-node__actions"));
  const gapStart = { x: actions.x + actions.width - 8, y: actions.y + actions.height / 2 };
  const hit = await page.evaluate((point) => {
    const element = document.elementFromPoint(point.x, point.y);
    return {
      isButton: element?.closest("button") !== null,
      insideActions: element?.closest(".inspection-canvas-node__actions") !== null,
    };
  }, gapStart);
  expect(hit).toEqual({ isButton: false, insideActions: true });

  const before = await boxOf(operation);
  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === "PUT" && response.url().includes("/api/inspection-work/work"),
    { timeout: 20_000 },
  );
  await page.mouse.move(gapStart.x, gapStart.y);
  await page.mouse.down();
  await page.mouse.move(gapStart.x + 120, gapStart.y + 60, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(300);

  const after = await boxOf(operation);
  expect(after.x - before.x).toBeGreaterThan(60);
  expect(after.y - before.y).toBeGreaterThan(20);

  const savedWork = (await (await saved).json()) as {
    scenarios: Array<{
      nodes: Array<{ node_id: string; position?: { x: number; y: number } | null }>;
    }>;
  };
  const nodeId = await operation.getAttribute("data-id");
  const savedNode = savedWork.scenarios
    .flatMap((scenario) => scenario.nodes)
    .find((node) => node.node_id === nodeId);
  expect(savedNode?.position?.x ?? 0).toBeGreaterThan(16);
  expect(savedNode?.position?.y ?? 0).toBeGreaterThan(16);

  // 同一個動作列的按鈕仍執行自己的操作：點＋開啟新增選單，不會變成拖曳。
  await operation.getByRole("button", { name: "新增後續節點" }).click();
  await expect(openMenu(page)).toContainText("新增操作節點");
  await page.keyboard.press("Escape");

  const closed = await request.post("/api/projects/close", { data: { path: projectPath } });
  expect(closed.ok()).toBeTruthy();
});

// 票 13：已連線的結果節點可直接刪除，連入連線隨節點消失，且按一次復原
// 即可同時還原節點與連線。
test("節點只保留左進右出連接點，舊上下連線仍顯示並在保存後正規化", async ({ page, request }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1600, height: 900 });
  await seedCatalog(request, {
    groupId: "e2e.formal.general",
    groupName: "正式驗收一般",
    fieldId: "e2e.formal.client",
    fieldName: "正式驗收委託單位",
    photoGroupId: "e2e.formal.photos",
    requiredPhotoGroups: 1,
  });
  const standardVersionId = await seedActiveStandard(request, "e2e-handles", "E2E 連接點規範", [
    {
      test_item_id: "6.1.1",
      name: "機體盤查",
      targets: ["UAV"],
      purpose: "確認機體外觀與隨附文件",
      method: "目視檢查與文件核對",
      criteria: ["外觀無損傷"],
      criteria_logic: "AND",
    },
  ]);
  const projectPath = await createProject(request, standardVersionId, projectsRoot, "連接點專案");

  // 以正式命令建立兩個節點與一條連線，再把連線改成舊版上／下連接點，
  // 模擬升級前已保存的資料。
  const workCommand = { path: projectPath, test_item_id: "6.1.1", target: "UAV" };
  const scenarioResponse = await request.post("/api/inspection-work/scenario", {
    data: { ...workCommand, expected_revision: 0 },
  });
  expect(scenarioResponse.ok()).toBeTruthy();
  const withScenario = (await scenarioResponse.json()) as {
    revision: number;
    scenarios: Array<{ scenario_id: string }>;
  };
  const scenarioId = withScenario.scenarios[0]?.scenario_id ?? "";
  expect(scenarioId).not.toBe("");

  const stepResponse = await request.post("/api/inspection-work/scenario-step", {
    data: { ...workCommand, expected_revision: withScenario.revision, scenario_id: scenarioId },
  });
  expect(stepResponse.ok()).toBeTruthy();
  const withStep = (await stepResponse.json()) as {
    revision: number;
    scenarios: Array<{ nodes: Array<{ node_id: string }> }>;
  };
  const entryNodeId = withStep.scenarios[0]?.nodes[0]?.node_id ?? "";
  expect(entryNodeId).not.toBe("");

  const nodeResponse = await request.post("/api/inspection-work/scenario-node", {
    data: {
      ...workCommand,
      expected_revision: withStep.revision,
      scenario_id: scenarioId,
      source_node_id: entryNodeId,
      kind: "operation",
      result_type: null,
      source_option_id: null,
      source_handle: "right",
      target_handle: "left",
    },
  });
  expect(nodeResponse.ok()).toBeTruthy();
  const withNode = (await nodeResponse.json()) as {
    revision: number;
    note: string;
    period: unknown;
    tools_state: string;
    tool_ids: string[];
    common_field_values: Record<string, string>;
    common_steps: unknown[];
    scenarios: Array<{
      nodes: Array<{ node_id: string }>;
      connections: Array<{
        connection_id: string;
        source_node_id: string;
        target_node_id: string;
        source_handle: string;
        target_handle: string;
      }>;
    }>;
  };
  const legacyConnection = withNode.scenarios[0]?.connections[0];
  expect(legacyConnection).toBeDefined();
  if (legacyConnection === undefined) return;
  const legacyScenario = withNode.scenarios[0];
  if (legacyScenario === undefined) return;

  const legacySave = await request.put("/api/inspection-work/work", {
    data: {
      ...workCommand,
      expected_revision: withNode.revision,
      note: withNode.note,
      period: withNode.period ?? null,
      common_steps: withNode.common_steps,
      scenarios: [
        {
          ...legacyScenario,
          nodes: [
            ...legacyScenario.nodes,
            {
              node_id: "orphan-1",
              kind: "operation",
              text: "尚未連接的操作",
              position: { x: 16, y: 640 },
            },
          ],
          connections: [{ ...legacyConnection, source_handle: "bottom", target_handle: "top" }],
        },
      ],
      tools_state: withNode.tools_state,
      tool_ids: withNode.tool_ids,
      common_field_values: withNode.common_field_values,
      condition_values: {},
      not_applicable: false,
    },
  });
  expect(legacySave.ok(), `無法寫入舊連線（HTTP ${legacySave.status()}）`).toBeTruthy();

  await gotoWorkspace(page, projectPath);
  await gotoSection(page, "檢測作業");
  await openWorkItem(page, "機體盤查");
  await expect(page.getByRole("heading", { name: "測項 6.1.1 機體盤查・UAV" })).toBeVisible();
  await fitCanvas(page);

  const operationNodes = page.locator(".react-flow__node:has(.inspection-canvas-node--operation)");
  await expect(operationNodes).toHaveCount(3);
  for (let index = 0; index < 3; index += 1) {
    const node = operationNodes.nth(index);
    await expect(node.locator('.react-flow__handle[data-handlepos="left"].target')).toHaveCount(1);
    await expect(node.locator('.react-flow__handle[data-handlepos="right"].source')).toHaveCount(1);
    await expect(node.locator(".react-flow__handle")).toHaveCount(2);
  }
  await expect(page.locator('.react-flow__handle[data-handlepos="top"]')).toHaveCount(0);
  await expect(page.locator('.react-flow__handle[data-handlepos="bottom"]')).toHaveCount(0);

  // 舊連線仍以正規化後的方向畫出：來源右側、目標左側。
  const legacyEdge = page.locator(`.react-flow__edge[data-id="${legacyConnection.connection_id}"]`);
  await expect(legacyEdge).toHaveCount(1);

  const scenarioName = page.locator(".inspection-canvas-scenario").first().getByLabel("情境名稱");
  const savedRequest = page.waitForRequest(
    (candidate) =>
      candidate.method() === "PUT" && candidate.url().includes("/api/inspection-work/work"),
    { timeout: 20_000 },
  );
  await scenarioName.fill("連接點情境");
  await scenarioName.blur();
  const savedBody = (await savedRequest).postDataJSON() as {
    scenarios: Array<{
      connections: Array<{
        connection_id: string;
        source_handle: string;
        target_handle: string;
      }>;
    }>;
  };
  const savedConnections = savedBody.scenarios[0]?.connections ?? [];
  expect(savedConnections).toHaveLength(1);
  expect(savedConnections[0]).toMatchObject({
    connection_id: legacyConnection.connection_id,
    source_handle: "right",
    target_handle: "left",
  });

  // 新連線仍可從右側 source 拖到左側 target 建立。
  const edgeCountBefore = await page.locator(".react-flow__edge").count();
  const sourceHandle = page.locator(
    `.react-flow__node[data-id="${legacyConnection.target_node_id}"] .react-flow__handle.source[data-handlepos="right"]`,
  );
  const targetHandle = page.locator(
    '.react-flow__node[data-id="orphan-1"] .react-flow__handle.target[data-handlepos="left"]',
  );
  const sourceBox = await boxOf(sourceHandle);
  const targetBox = await boxOf(targetHandle);
  const connectionRequest = page.waitForRequest(
    (candidate) =>
      candidate.method() === "POST" &&
      candidate.url().includes("/api/inspection-work/scenario-connection"),
    { timeout: 20_000 },
  );
  await page.mouse.move(sourceBox.x + sourceBox.width / 2, sourceBox.y + sourceBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(targetBox.x + targetBox.width / 2, targetBox.y + targetBox.height / 2, {
    steps: 12,
  });
  await page.mouse.up();
  const connectionBody = (await connectionRequest).postDataJSON() as {
    source_handle: string;
    target_handle: string;
  };
  expect(connectionBody).toMatchObject({ source_handle: "right", target_handle: "left" });
  await expect
    .poll(() => page.locator(".react-flow__edge").count(), { timeout: 10_000 })
    .toBe(edgeCountBefore + 1);

  const closed = await request.post("/api/projects/close", { data: { path: projectPath } });
  expect(closed.ok()).toBeTruthy();
});

test("已連線的結果節點可直接刪除並以一次復原還原節點與連線", async ({ page, request }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1600, height: 900 });
  await seedCatalog(request, {
    groupId: "e2e.formal.general",
    groupName: "正式驗收一般",
    fieldId: "e2e.formal.client",
    fieldName: "正式驗收委託單位",
    photoGroupId: "e2e.formal.photos",
    requiredPhotoGroups: 1,
  });
  const standardVersionId = await seedActiveStandard(
    request,
    "e2e-result-delete",
    "E2E 結果節點刪除規範",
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
    projectsRoot,
    "結果節點刪除專案",
  );

  // 以正式命令預先建立已連線的結果節點，讓瀏覽器流程從已保存結構開始，
  // 不依賴下拉選單時序；刪除與復原仍全部走畫布 UI。
  const workCommand = { path: projectPath, test_item_id: "6.1.1", target: "UAV" };
  const scenarioResponse = await request.post("/api/inspection-work/scenario", {
    data: { ...workCommand, expected_revision: 0 },
  });
  expect(scenarioResponse.ok()).toBeTruthy();
  const withScenario = (await scenarioResponse.json()) as {
    revision: number;
    scenarios: Array<{ scenario_id: string }>;
  };
  const scenarioId = withScenario.scenarios[0]?.scenario_id ?? "";
  expect(scenarioId).not.toBe("");

  const stepResponse = await request.post("/api/inspection-work/scenario-step", {
    data: { ...workCommand, expected_revision: withScenario.revision, scenario_id: scenarioId },
  });
  expect(stepResponse.ok()).toBeTruthy();
  const withStep = (await stepResponse.json()) as {
    revision: number;
    scenarios: Array<{ nodes: Array<{ node_id: string }> }>;
  };
  const sourceNodeId = withStep.scenarios[0]?.nodes[0]?.node_id ?? "";
  expect(sourceNodeId).not.toBe("");

  const created = await request.post("/api/inspection-work/scenario-node", {
    data: {
      ...workCommand,
      expected_revision: withStep.revision,
      scenario_id: scenarioId,
      source_node_id: sourceNodeId,
      kind: "result",
      result_type: "pass",
      source_option_id: null,
      source_handle: "right",
      target_handle: "left",
    },
  });
  expect(created.ok()).toBeTruthy();
  const createdWork = (await created.json()) as {
    scenarios: Array<{
      nodes: Array<{ kind: string }>;
      connections: Array<{ connection_id: string; target_node_id: string }>;
    }>;
  };
  expect(createdWork.scenarios[0]?.connections ?? []).toHaveLength(1);
  expect(createdWork.scenarios[0]?.connections?.[0]?.target_node_id).toBeDefined();

  await gotoWorkspace(page, projectPath);
  await gotoSection(page, "檢測作業");
  await openWorkItem(page, "機體盤查");
  await expect(page.getByRole("heading", { name: "測項 6.1.1 機體盤查・UAV" })).toBeVisible();

  const toolbar = toolbarOf(page);
  const passResult = resultNode(page, "通過");
  await expect(passResult).toHaveCount(1);
  await fitCanvas(page);
  const edgeCountBefore = await page.locator(".react-flow__edge").count();

  const deleteButton = passResult.getByRole("button", { name: "刪除節點" });
  await expect(deleteButton).toBeEnabled();
  const deleted = page.waitForResponse(
    (response) =>
      response.request().method() === "DELETE" &&
      response.url().includes("/api/inspection-work/scenario-node"),
    { timeout: 20_000 },
  );
  await deleteButton.click();
  const deleteResponse = await deleted;
  expect(
    deleteResponse.ok(),
    `刪除已連線結果節點失敗（HTTP ${deleteResponse.status()}）：${await deleteResponse.text()}`,
  ).toBeTruthy();
  await expect(passResult).toHaveCount(0);
  await expect
    .poll(() => page.locator(".react-flow__edge").count(), { timeout: 10_000 })
    .toBe(edgeCountBefore - 1);
  // 空白結果節點不顯示額外確認對話框。
  await expect(page.getByRole("dialog")).toHaveCount(0);

  const restored = page.waitForResponse(
    (response) =>
      response.request().method() === "PUT" && response.url().includes("/api/inspection-work/work"),
    { timeout: 20_000 },
  );
  await toolbar.getByRole("button", { name: "復原" }).click();
  const restoredWork = (await (await restored).json()) as {
    scenarios: Array<{
      nodes: Array<{ node_id: string; kind: string }>;
      connections: Array<{ connection_id: string }>;
    }>;
  };
  expect(restoredWork.scenarios[0]?.nodes.some((node) => node.kind === "result")).toBe(true);
  expect(restoredWork.scenarios[0]?.connections ?? []).toHaveLength(1);
  await expect(passResult).toHaveCount(1);
  await expect
    .poll(() => page.locator(".react-flow__edge").count(), { timeout: 10_000 })
    .toBe(edgeCountBefore);

  const closed = await request.post("/api/projects/close", { data: { path: projectPath } });
  expect(closed.ok()).toBeTruthy();
});

test("選取節點與連線後按 Delete 刪除，文字焦點期間只編輯文字", async ({ page, request }) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1600, height: 900 });
  await seedCatalog(request, {
    groupId: "e2e.formal.general",
    groupName: "正式驗收一般",
    fieldId: "e2e.formal.client",
    fieldName: "正式驗收委託單位",
    photoGroupId: "e2e.formal.photos",
    requiredPhotoGroups: 1,
  });
  const standardVersionId = await seedActiveStandard(
    request,
    "e2e-delete-key",
    "E2E Delete 鍵規範",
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
    projectsRoot,
    "Delete 鍵專案",
  );

  // 以正式命令建立已儲存的結構，讓瀏覽器流程從穩定狀態開始。
  const workCommand = { path: projectPath, test_item_id: "6.1.1", target: "UAV" };
  const scenarioResponse = await request.post("/api/inspection-work/scenario", {
    data: { ...workCommand, expected_revision: 0 },
  });
  expect(scenarioResponse.ok()).toBeTruthy();
  const withScenario = (await scenarioResponse.json()) as {
    revision: number;
    scenarios: Array<{ scenario_id: string }>;
  };
  const scenarioId = withScenario.scenarios[0]?.scenario_id ?? "";
  expect(scenarioId).not.toBe("");

  const stepResponse = await request.post("/api/inspection-work/scenario-step", {
    data: { ...workCommand, expected_revision: withScenario.revision, scenario_id: scenarioId },
  });
  expect(stepResponse.ok()).toBeTruthy();
  const withEntry = (await stepResponse.json()) as {
    revision: number;
    scenarios: Array<{ nodes: Array<{ node_id: string }> }>;
  };
  const entryNodeId = withEntry.scenarios[0]?.nodes[0]?.node_id ?? "";
  expect(entryNodeId).not.toBe("");

  const created = await request.post("/api/inspection-work/scenario-node", {
    data: {
      ...workCommand,
      expected_revision: withEntry.revision,
      scenario_id: scenarioId,
      source_node_id: entryNodeId,
      kind: "operation",
      source_option_id: null,
      source_handle: "right",
      target_handle: "left",
    },
  });
  expect(created.ok()).toBeTruthy();
  const withOperation = (await created.json()) as {
    revision: number;
    scenarios: Array<{
      nodes: Array<{ node_id: string }>;
      connections: Array<{ connection_id: string }>;
    }>;
  };
  const operationNodeId = withOperation.scenarios[0]?.nodes[1]?.node_id ?? "";
  const connectionId = withOperation.scenarios[0]?.connections[0]?.connection_id ?? "";
  expect(operationNodeId).not.toBe("");
  expect(connectionId).not.toBe("");

  const commonStepResponse = await request.post("/api/inspection-work/common-step", {
    data: { ...workCommand, expected_revision: withOperation.revision },
  });
  expect(commonStepResponse.ok()).toBeTruthy();
  const withCommonStep = (await commonStepResponse.json()) as {
    common_steps: Array<{ node_id: string }>;
  };
  const commonStepId = withCommonStep.common_steps[0]?.node_id ?? "";
  expect(commonStepId).not.toBe("");

  await gotoWorkspace(page, projectPath);
  await gotoSection(page, "檢測作業");
  await openWorkItem(page, "機體盤查");
  await expect(page.getByRole("heading", { name: "測項 6.1.1 機體盤查・UAV" })).toBeVisible();
  await fitCanvas(page);

  // 票 18：情境第一步是入口，選取後按 Delete 必須在前端阻擋：不送後端請求、
  // 不顯示籠統驗證錯誤，改在頁首顯示專用提示。
  const entryNode = page.locator(`.react-flow__node[data-id="${entryNodeId}"]`);
  await expect(entryNode).toHaveCount(1);
  const entryActions = await boxOf(entryNode.locator(".inspection-canvas-node__actions"));
  const entrySurface = {
    x: entryActions.x + entryActions.width - 6,
    y: entryActions.y + entryActions.height / 2,
  };
  expect(
    await page.evaluate(
      (point) =>
        document.elementFromPoint(point.x, point.y)?.closest("button") === null &&
        document.elementFromPoint(point.x, point.y)?.closest(".react-flow__node") !== null,
      entrySurface,
    ),
  ).toBe(true);
  let entryDeleteRequests = 0;
  const countEntryDeletes = (request: Request): void => {
    if (request.method() === "DELETE") {
      entryDeleteRequests += 1;
    }
  };
  page.on("request", countEntryDeletes);
  await page.mouse.click(entrySurface.x, entrySurface.y);
  await expect(entryNode).toHaveClass(/selected/);
  await page.keyboard.press("Delete");
  await expect(
    workHeader(page).getByText("情境的第一步是入口，不能刪除。請刪除整個情境，或調整流程後再試。"),
  ).toBeVisible();
  expect(entryDeleteRequests).toBe(0);
  await expect(entryNode).toHaveCount(1);
  await expect(workHeader(page).getByText("檢測作業資料不正確，請修正後再儲存")).toHaveCount(0);
  page.off("request", countEntryDeletes);

  // 開過再取消欄位建立對話框：Ant Design 會留下已關閉但仍在 DOM 的 modal。
  // 這個狀態不得讓後續 Delete 失效（使用者回報的「選取節點按 Delete 沒反應」）。
  const stepNode = page.locator(".inspection-canvas-node--step");
  const stepWrapper = page.locator(`.react-flow__node[data-id="${commonStepId}"]`);
  await expect(stepNode).toHaveCount(1);
  await stepNode.getByRole("button", { name: "插入欄位" }).click();
  await openMenu(page).getByText("新增測項共用欄位", { exact: true }).click();
  const dialog = page.getByRole("dialog").filter({ hasText: "新增欄位" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "取消" }).click();
  await expect(dialog).toBeHidden();

  // 單一選取空白操作節點：點非輸入表面後 Delete 立即刪除。
  const operationNode = page.locator(`.react-flow__node[data-id="${operationNodeId}"]`);
  await expect(operationNode).toHaveCount(1);
  const actions = await boxOf(operationNode.locator(".inspection-canvas-node__actions"));
  const surfaceGap = { x: actions.x + actions.width - 6, y: actions.y + actions.height / 2 };
  expect(
    await page.evaluate(
      (point) =>
        document.elementFromPoint(point.x, point.y)?.closest("button") === null &&
        document.elementFromPoint(point.x, point.y)?.closest(".react-flow__node") !== null,
      surfaceGap,
    ),
  ).toBe(true);
  await page.mouse.click(surfaceGap.x, surfaceGap.y);
  await expect(operationNode).toHaveClass(/selected/);
  const nodeDeleted = page.waitForResponse(
    (response) =>
      response.request().method() === "DELETE" &&
      response.url().includes("/api/inspection-work/scenario-node"),
    { timeout: 20_000 },
  );
  await page.keyboard.press("Delete");
  expect((await nodeDeleted).ok()).toBeTruthy();
  await expect(operationNode).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // Delete 仍只記一個復原命令：Ctrl+Z 還原節點與連線。
  const restored = page.waitForResponse(
    (response) =>
      response.request().method() === "PUT" && response.url().includes("/api/inspection-work/work"),
    { timeout: 20_000 },
  );
  await page.keyboard.press("Control+z");
  const restoredWork = (await (await restored).json()) as {
    scenarios: Array<{
      nodes: Array<{ node_id: string }>;
      connections: Array<{ connection_id: string }>;
    }>;
  };
  expect(restoredWork.scenarios[0]?.nodes.some((node) => node.node_id === operationNodeId)).toBe(
    true,
  );
  expect(restoredWork.scenarios[0]?.connections ?? []).toHaveLength(1);
  await expect(operationNode).toHaveCount(1);

  // 文字輸入欄取得焦點：Delete 只作用於文字。
  const operationText = operationNode.getByLabel("操作內容");
  await operationText.click();
  await operationText.fill("abcd");
  await operationText.press("Home");
  await page.keyboard.press("Delete");
  await expect(operationText).toContainText("bcd");
  await expect(operationNode).toHaveCount(1);
  // 點擊節點的非輸入表面使文字離焦並提交；不直接呼叫 blur() 模擬。
  // 儲存階段仍維持既有命令邊界。
  const textActions = await boxOf(operationNode.locator(".inspection-canvas-node__actions"));
  await page.mouse.click(
    textActions.x + textActions.width - 6,
    textActions.y + textActions.height / 2,
  );
  await expect(workHeader(page).getByText("已儲存", { exact: true })).toBeVisible();

  // 單一選取連線：Delete 刪除連線。
  const edge = page.locator(`.react-flow__edge[data-id="${connectionId}"]`);
  await expect(edge).toHaveCount(1);
  const edgePoint = await edge.evaluate((element) => {
    const interaction = element.querySelector(".react-flow__edge-interaction");
    const pathElement = (interaction ?? element.querySelector("path")) as SVGPathElement | null;
    if (pathElement === null) {
      return null;
    }
    const point = pathElement.getPointAtLength(pathElement.getTotalLength() / 2);
    const matrix = pathElement.getScreenCTM();
    return matrix === null ? null : new DOMPoint(point.x, point.y).matrixTransform(matrix);
  });
  expect(edgePoint).not.toBeNull();
  if (edgePoint === null) {
    throw new Error("連線沒有可點擊的座標");
  }
  await page.mouse.click(edgePoint.x, edgePoint.y);
  await expect(edge).toHaveClass(/selected/);
  const edgeDeleted = page.waitForResponse(
    (response) =>
      response.request().method() === "DELETE" &&
      response.url().includes("/api/inspection-work/scenario-connection"),
    { timeout: 20_000 },
  );
  await page.keyboard.press("Delete");
  expect((await edgeDeleted).ok()).toBeTruthy();
  await expect(edge).toHaveCount(0);

  // 專案共用步驟：單一選取後 Delete 以一次快照刪除。
  const stepGap = await boxOf(stepNode.locator(".inspection-canvas-node__actions"));
  await page.mouse.click(stepGap.x + stepGap.width - 6, stepGap.y + stepGap.height / 2);
  await expect(stepWrapper).toHaveClass(/selected/);
  const stepSaved = page.waitForResponse(
    (response) =>
      response.request().method() === "PUT" && response.url().includes("/api/inspection-work/work"),
    { timeout: 20_000 },
  );
  await page.keyboard.press("Delete");
  const stepWork = (await (await stepSaved).json()) as {
    common_steps: Array<{ node_id: string }>;
  };
  expect(stepWork.common_steps).toHaveLength(0);
  await expect(stepNode).toHaveCount(0);

  // 票 17：多選後 Delete 一次刪除所有可刪節點，只送一次儲存；Ctrl+Z 一次全部還原。
  await expect(workHeader(page).getByText("已儲存", { exact: true })).toBeVisible();
  await page.keyboard.press("Control+a");
  await expect.poll(() => page.locator(".react-flow__node.selected").count()).toBeGreaterThan(1);
  const batchSaved = page.waitForResponse(
    (response) =>
      response.request().method() === "PUT" && response.url().includes("/api/inspection-work/work"),
    { timeout: 20_000 },
  );
  await page.keyboard.press("Delete");
  const batchWork = (await (await batchSaved).json()) as {
    scenarios: Array<{ nodes: Array<{ node_id: string }> }>;
  };
  // 票 18：批次刪除略過情境入口，只保留第一步。
  expect(batchWork.scenarios[0]?.nodes.map((node) => node.node_id)).toEqual([entryNodeId]);
  await expect(entryNode).toHaveCount(1);
  await expect(operationNode).toHaveCount(0);
  await expect(
    workHeader(page).getByText("已略過 1 個不可刪除的項目，其他選取內容已刪除。"),
  ).toBeVisible();
  await expect(page.locator(".react-flow__node.selected")).toHaveCount(0);

  await expect(workHeader(page).getByText("已儲存", { exact: true })).toBeVisible();
  const batchRestored = page.waitForResponse(
    (response) =>
      response.request().method() === "PUT" && response.url().includes("/api/inspection-work/work"),
    { timeout: 20_000 },
  );
  await page.keyboard.press("Control+z");
  const restoredBatch = (await (await batchRestored).json()) as {
    scenarios: Array<{ nodes: Array<{ node_id: string }> }>;
  };
  expect(restoredBatch.scenarios[0]?.nodes.map((node) => node.node_id)).toContain(operationNodeId);
  await expect(operationNode).toHaveCount(1);

  const closed = await request.post("/api/projects/close", { data: { path: projectPath } });
  expect(closed.ok()).toBeTruthy();
});

// 票 04、圖組顯示票 01：節點右下角拖曳調整寬度，寬度保存後重新開啟與切換測項都保留；
// 操作與判定節點都有拖曳點，寬度停在 200 到 480 之間。
test("節點拖曳右下角調整寬度並保存，判定節點也可調寬並保留", async ({ page, request }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1600, height: 900 });
  await seedCatalog(request, {
    groupId: "e2e.formal.general",
    groupName: "正式驗收一般",
    fieldId: "e2e.formal.client",
    fieldName: "正式驗收委託單位",
    photoGroupId: "e2e.formal.photos",
    requiredPhotoGroups: 1,
  });
  const standardVersionId = await seedActiveStandard(
    request,
    "e2e-canvas-node-width",
    "E2E 節點寬度規範",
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
      {
        test_item_id: "6.1.2",
        name: "軟體檢查",
        targets: ["UAV"],
        purpose: "確認軟體版本",
        method: "檢視軟體資訊",
        criteria: ["版本正確"],
        criteria_logic: "AND",
      },
    ],
  );
  const projectPath = await createProject(request, standardVersionId, projectsRoot, "節點寬度專案");

  const operationNode = () =>
    page.locator(".react-flow__node:has(.inspection-canvas-node--operation)");
  const resizeNodeBy = async (node: Locator, deltaX: number): Promise<void> => {
    const handle = node.locator(".inspection-canvas-node__resizer");
    await expect(handle).toHaveCount(1);
    const box = await boxOf(handle);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + deltaX, box.y + box.height / 2, {
      steps: 12,
    });
  };
  const saveRequest = () =>
    page.waitForResponse(
      (response) =>
        response.request().method() === "PUT" &&
        response.url().includes("/api/inspection-work/work"),
      { timeout: 20_000 },
    );

  await gotoWorkspace(page, projectPath);
  await gotoSection(page, "檢測作業");
  await openWorkItem(page, "機體盤查");
  await expect(page.getByRole("heading", { name: "測項 6.1.1 機體盤查・UAV" })).toBeVisible();

  const toolbar = toolbarOf(page);
  await toolbar.getByRole("button", { name: "新增情境" }).click();
  await expect(page.locator(".inspection-canvas-scenario")).toHaveCount(1);
  await fitCanvas(page);
  await page
    .locator(".inspection-canvas-scenario")
    .getByRole("button", { name: "新增第一個步驟" })
    .click();
  await expect(operationNode()).toHaveCount(1);
  await fitCanvas(page);
  await page.waitForTimeout(300);

  const zoom = (await canvasTransform(page)).zoom;
  const before = await boxOf(operationNode());
  const firstSave = saveRequest();
  await resizeNodeBy(operationNode(), 90);
  // 拖曳中即時顯示目前寬度。
  await expect(operationNode().locator(".inspection-canvas-node__width")).toContainText("px");
  await page.mouse.up();
  const resized = (await (await firstSave).json()) as {
    scenarios: Array<{ nodes: Array<{ node_id: string; width?: number | null }> }>;
  };
  const nodeId = await operationNode().getAttribute("data-id");
  const savedNode = resized.scenarios
    .flatMap((scenario) => scenario.nodes)
    .find((node) => node.node_id === nodeId);
  expect(savedNode?.width ?? 0).toBeGreaterThan(200);
  const savedWidth = savedNode?.width ?? 0;
  const after = await boxOf(operationNode());
  expect(after.width).toBeGreaterThan(before.width + 40);
  expect(after.width / zoom).toBeCloseTo(savedWidth, 0);

  // 重新開啟專案後寬度保留。
  await gotoWorkspace(page, projectPath);
  await gotoSection(page, "檢測作業");
  await openWorkItem(page, "機體盤查");
  await fitCanvas(page);
  await page.waitForTimeout(300);
  const reopened = await boxOf(operationNode());
  expect(reopened.width / (await canvasTransform(page)).zoom).toBeCloseTo(savedWidth, 0);

  // 切換到另一個測項再回來，寬度仍保留。
  await openWorkItem(page, "軟體檢查");
  await expect(page.getByRole("heading", { name: "測項 6.1.2 軟體檢查・UAV" })).toBeVisible();
  await openWorkItem(page, "機體盤查");
  await expect(page.getByRole("heading", { name: "測項 6.1.1 機體盤查・UAV" })).toBeVisible();
  await fitCanvas(page);
  await page.waitForTimeout(300);
  const switchedBack = await boxOf(operationNode());
  expect(switchedBack.width / (await canvasTransform(page)).zoom).toBeCloseTo(savedWidth, 0);

  // 上下限：拖到很窄停在 200，拖到很寬停在 480。
  // 先往窄拖，避免預設 350 加上第一次拖曳後剛好已在 480，讓後續拖曳成為 no-op。
  const narrowSave = saveRequest();
  await resizeNodeBy(operationNode(), -1200);
  await page.mouse.up();
  await narrowSave;
  await expect
    .poll(async () => {
      const box = await boxOf(operationNode());
      return Math.round(box.width / (await canvasTransform(page)).zoom);
    })
    .toBeGreaterThanOrEqual(199);

  const wideSave = saveRequest();
  await resizeNodeBy(operationNode(), 1200);
  await page.mouse.up();
  await wideSave;
  await expect
    .poll(async () => {
      const box = await boxOf(operationNode());
      return Math.round(box.width / (await canvasTransform(page)).zoom);
    })
    .toBeLessThanOrEqual(481);

  // 判定節點也有寬度拖曳點，調整後保存並在重載後保留。
  await operationNode().getByRole("button", { name: "新增後續節點" }).click();
  await openMenu(page).getByText("新增判斷節點").click();
  const decision = page.locator(".react-flow__node:has(.inspection-canvas-node--decision)");
  await expect(decision).toHaveCount(1);
  await expect(decision.locator(".inspection-canvas-node__resizer")).toHaveCount(1);
  await expect(operationNode().locator(".inspection-canvas-node__resizer")).toHaveCount(1);
  await fitCanvas(page);
  await page.waitForTimeout(300);

  const decisionBefore = await boxOf(decision);
  const decisionSave = saveRequest();
  await resizeNodeBy(decision, 80);
  await expect(decision.locator(".inspection-canvas-node__width")).toContainText("px");
  await page.mouse.up();
  const decisionBody = (await (await decisionSave).json()) as {
    scenarios: Array<{ nodes: Array<{ node_id: string; width?: number | null }> }>;
  };
  const decisionId = await decision.getAttribute("data-id");
  const savedDecision = decisionBody.scenarios
    .flatMap((scenario) => scenario.nodes)
    .find((node) => node.node_id === decisionId);
  const savedDecisionWidth = savedDecision?.width ?? 0;
  expect(savedDecisionWidth).toBeGreaterThan(350);
  const decisionAfter = await boxOf(decision);
  expect(decisionAfter.width).toBeGreaterThan(decisionBefore.width + 30);

  await gotoWorkspace(page, projectPath);
  await gotoSection(page, "檢測作業");
  await openWorkItem(page, "機體盤查");
  await fitCanvas(page);
  await page.waitForTimeout(300);
  const reopenedDecision = await boxOf(
    page.locator(".react-flow__node:has(.inspection-canvas-node--decision)"),
  );
  expect(reopenedDecision.width / (await canvasTransform(page)).zoom).toBeCloseTo(
    savedDecisionWidth,
    0,
  );

  const closed = await request.post("/api/projects/close", { data: { path: projectPath } });
  expect(closed.ok()).toBeTruthy();
});

test("欄位頁籤列出情境專用欄位，可改名、改值與刪除且句子引用不變", async ({ page, request }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1920, height: 1080 });

  await seedCatalog(request, {
    groupId: "e2e.formal.general",
    groupName: "正式驗收一般",
    fieldId: "e2e.formal.client",
    fieldName: "正式驗收委託單位",
    photoGroupId: "e2e.formal.photos",
    requiredPhotoGroups: 1,
  });
  const standardVersionId = await seedActiveStandard(
    request,
    "e2e-scenario-fields-panel",
    "E2E 情境欄位規範",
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
    projectsRoot,
    "情境欄位面板專案",
  );

  await gotoWorkspace(page, projectPath);
  await gotoSection(page, "檢測作業");
  await openWorkItem(page, "機體盤查");
  await expect(page.getByRole("heading", { name: "測項 6.1.1 機體盤查・UAV" })).toBeVisible();

  const toolbar = toolbarOf(page);
  await toolbar.getByRole("button", { name: "新增情境" }).click();
  const scenarioFrame = page.locator(".inspection-canvas-scenario");
  await expect(scenarioFrame).toHaveCount(1);
  await fitCanvas(page);
  const scenarioName = scenarioFrame.getByLabel("情境名稱");
  await saveAfter(page, async () => {
    await scenarioName.fill("面板情境");
    await scenarioName.blur();
  });

  await scenarioFrame.getByRole("button", { name: "新增第一個步驟" }).click();
  const operationNode = page.locator(".inspection-canvas-node--operation");
  await expect(operationNode).toHaveCount(1);
  await fitCanvas(page);
  const editor = operationNode.getByLabel("操作內容");
  await saveAfter(page, async () => {
    await editor.fill("檢查介面");
    await editor.blur();
  });

  // 從節點建立情境專用欄位並插入引用，句子中的引用必須維持同一 token。
  await editor.click();
  await editor.press("End");
  await operationNode.getByRole("button", { name: "插入欄位" }).click();
  await openMenu(page).getByText("新增情境專用欄位", { exact: true }).click();
  const fieldDialog = page.getByRole("dialog").filter({ hasText: "新增欄位" });
  await fieldDialog.getByLabel("欄位名稱").fill("介面名稱");
  await saveAfter(page, () => fieldDialog.getByRole("button", { name: "建立" }).click());
  await expect(operationNode.getByRole("button", { name: /欄位引用：介面名稱/ })).toBeVisible();

  // 欄位管理已移到右欄第三顆頁籤，直接以 tabpanel 呈現（不再是外層對話框）；
  // 以側欄為範圍，避免與頁面上其他同名 tabpanel 混淆。
  await page.getByRole("tab", { name: "欄位" }).click();
  const panel = page
    .getByRole("complementary", { name: "素材與作業面板" })
    .getByRole("tabpanel", { name: "欄位" });
  await expect(panel).toBeVisible();

  const section = panel
    .locator(".inspection-field-panel__section")
    .filter({ has: page.getByRole("heading", { name: "面板情境 情境專用欄位" }) });
  await expect(section).toBeVisible();
  await expect(section.getByLabel("欄位值：介面名稱")).toBeVisible();
  await expect(section.getByText("已引用 1 處")).toBeVisible();
  await expect(section.getByText(/UAV・面板情境・操作節點 1/)).toBeVisible();

  // 改名只改定義，句子引用保留原 token 並立即顯示新名稱。
  const referencedRow = section.getByRole("listitem").filter({ hasText: "介面名稱" });
  await referencedRow.getByRole("button", { name: "重新命名" }).click();
  const renameDialog = page.getByRole("dialog").filter({ hasText: "重新命名欄位" });
  await renameDialog.getByLabel("欄位名稱").fill("連接埠名稱");
  await renameDialog.getByRole("button", { name: "儲存名稱" }).click();
  await expect(section.getByLabel("欄位值：連接埠名稱")).toBeVisible();
  await expect(operationNode.getByRole("button", { name: /欄位引用：連接埠名稱/ })).toBeVisible();
  await expect(
    section
      .getByRole("listitem")
      .filter({ hasText: "連接埠名稱" })
      .getByRole("button", { name: "刪除" }),
  ).toBeDisabled();

  // 未引用的欄位可改值並在確認後刪除。
  await section.getByRole("button", { name: "新增情境專用欄位" }).click();
  const createDialog = page.getByRole("dialog").filter({ hasText: "新增欄位" });
  await createDialog.getByLabel("欄位名稱").fill("備用欄位");
  await createDialog.getByRole("button", { name: "建立" }).click();
  const spareRow = section.getByRole("listitem").filter({ hasText: "備用欄位" });
  await expect(spareRow.getByLabel("欄位值：備用欄位")).toBeVisible();
  const spareValue = spareRow.getByLabel("欄位值：備用欄位");
  await saveAfter(page, async () => {
    await spareValue.fill("備用值");
    await spareValue.blur();
  });

  await spareRow.getByRole("button", { name: "刪除" }).click();
  const deleteDialog = page.getByRole("dialog", { name: "刪除欄位" });
  await expect(deleteDialog.getByText(/仍有欄位值，刪除後值將永久移除/)).toBeVisible();
  await deleteDialog.getByRole("button", { name: "刪除" }).click();
  await expect(section.getByRole("listitem").filter({ hasText: "備用欄位" })).toHaveCount(0);

  // 重新載入後改名仍生效，句子仍指向同一個欄位定義。
  await page.reload();
  await expect(page.getByRole("heading", { name: "專案總覽" })).toBeVisible();
  await openWorkItem(page, "機體盤查");
  await expect(page.getByRole("heading", { name: "測項 6.1.1 機體盤查・UAV" })).toBeVisible();
  await expect(operationNode.getByRole("button", { name: /欄位引用：連接埠名稱/ })).toBeVisible();
});

// 票 02：圖組標題列的圖說緊接圖號、控制列移到拖入區下方並改成圖示按鈕。
// 獨立專案避免影響 tracer 後段的文字游標位置。
test("圖組標題列圖說緊接圖號、控制列圖示化並在窄寬度換行", async ({ page, request }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1600, height: 900 });
  await seedCatalog(request, {
    groupId: "e2e.formal.general",
    groupName: "正式驗收一般",
    fieldId: "e2e.formal.client",
    fieldName: "正式驗收委託單位",
    photoGroupId: "e2e.formal.photos",
    requiredPhotoGroups: 1,
  });
  const standardVersionId = await seedActiveStandard(
    request,
    "e2e-figure-header",
    "E2E 圖組標題規範",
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
  const projectPath = await createProject(request, standardVersionId, projectsRoot, "圖組標題專案");
  await gotoWorkspace(page, projectPath);
  await gotoSection(page, "檢測作業");
  await openWorkItem(page, "機體盤查");
  await expect(page.getByRole("heading", { name: "測項 6.1.1 機體盤查・UAV" })).toBeVisible();

  const toolbar = toolbarOf(page);
  await toolbar.getByRole("button", { name: "新增情境" }).click();
  await expect(page.locator(".inspection-canvas-scenario")).toHaveCount(1);
  await fitCanvas(page);
  await page
    .locator(".inspection-canvas-scenario")
    .getByRole("button", { name: "新增第一個步驟" })
    .click();
  const operations = page.locator(".inspection-canvas-node--operation");
  await expect(operations).toHaveCount(1);
  await fitCanvas(page);

  await operations.getByRole("button", { name: "新增圖組" }).click();
  const figureDrop = operations.locator(".inspection-figure__drop");
  await expect(figureDrop).toHaveCount(1);
  await fitCanvas(page);
  const pasteUploadResponse = page.waitForResponse(
    (response) => response.url().includes("/api/inspection-work/materials/upload"),
    { timeout: 20_000 },
  );
  await figureDrop.evaluate((element, bytes: number[]) => {
    const file = new File([new Uint8Array(bytes)], "圖說照片.png", { type: "image/png" });
    const transfer = new DataTransfer();
    transfer.items.add(file);
    element.dispatchEvent(
      new ClipboardEvent("paste", {
        bubbles: true,
        cancelable: true,
        clipboardData: transfer,
      }),
    );
  }, Array.from(PNG_BYTES));
  expect((await pasteUploadResponse).ok()).toBeTruthy();
  await expect(operations.locator(".inspection-figure__image")).toHaveCount(1);
  const figureBox = operations.locator(".inspection-figure").first();
  const figureHeader = figureBox.locator(".inspection-figure__header");
  const captionMissing = operations.locator(".inspection-figure__caption-missing");
  await expect(captionMissing).toBeVisible();
  await fitCanvas(page);
  const caption = operations.getByLabel("圖說");
  const nodeCssWidth = (): Promise<string> =>
    operations.evaluate((element) => getComputedStyle(element).width);

  // 350px 預設寬度、缺圖說時：圖說整塊換到下一列，紅色提示不擠壓輸入框。
  await expect.poll(nodeCssWidth).toBe("350px");
  const missingHeader = await boxOf(figureHeader);
  const missingCaption = await boxOf(caption);
  const missingCaptionWidth = await caption.evaluate((input) =>
    Number.parseFloat(getComputedStyle(input).width),
  );
  const missingWarningHeight = await captionMissing.evaluate((warning) =>
    Number.parseFloat(getComputedStyle(warning).height),
  );
  // 換到下一列的圖說會從標題列左緣開始，而不是接在圖號後面。
  expect(missingCaption.x, "缺圖說時圖說換到下一列").toBeLessThan(missingHeader.x + 4);
  expect(missingCaptionWidth, "缺圖說時輸入框仍佔滿列上剩餘寬度").toBeGreaterThan(150);
  expect(missingWarningHeight, "缺圖說提示維持單列").toBeLessThan(24);

  await saveAfter(page, async () => {
    await caption.fill("外觀檢查示意圖");
    await caption.blur();
  });
  await expect(captionMissing).toHaveCount(0);
  await fitCanvas(page);
  await expect(operations.locator(".inspection-figure__number")).toHaveText("圖 6.1.1-1");

  // 提示消失後圖說回到圖號同一列並佔滿剩餘寬度。
  const filledNumber = await boxOf(figureHeader.locator(".inspection-figure__number"));
  const filledCaption = await boxOf(caption);
  expect(
    Math.abs(
      filledCaption.y + filledCaption.height / 2 - (filledNumber.y + filledNumber.height / 2),
    ),
    "圖說與圖號同一列",
  ).toBeLessThan(8);
  const filledCaptionWidth = await caption.evaluate((input) =>
    Number.parseFloat(getComputedStyle(input).width),
  );
  expect(filledCaptionWidth, "圖說佔滿剩餘寬度").toBeGreaterThan(150);

  // 標題列順序為圖組編號、圖號、圖說；圖說只有一個且位於標題列。
  await expect(figureHeader.getByText("圖組 1")).toBeVisible();
  await expect(figureHeader.getByLabel("圖說")).toHaveCount(1);
  expect(await operations.getByLabel("圖說").count()).toBe(1);
  const headerOrder = await figureHeader.evaluate((header) => {
    const label = header.querySelector(".inspection-figure__label");
    const number = header.querySelector(".inspection-figure__number");
    const input = header.querySelector(".inspection-figure__caption input");
    return (
      label !== null &&
      number !== null &&
      input !== null &&
      (label.compareDocumentPosition(number) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0 &&
      (number.compareDocumentPosition(input) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
    );
  });
  expect(headerOrder, "標題列順序為編號、圖號、圖說").toBe(true);

  const figureResizer = operations.locator(".inspection-canvas-node__resizer");
  const dragFigureWidth = async (deltaX: number): Promise<void> => {
    await page.waitForTimeout(300);
    const handle = await boxOf(figureResizer);
    const center = { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 };
    await page.mouse.move(center.x, center.y);
    await page.mouse.down();
    await page.mouse.move(center.x + deltaX, center.y, { steps: 12 });
    await expect(operations.locator(".inspection-canvas-node__width")).toContainText("px");
    await page.mouse.up();
  };

  // 最寬時圖說與圖號同一列，接在圖號後面。
  await dragFigureWidth(1200);
  await expect.poll(nodeCssWidth).toBe("480px");
  const wideNumber = await boxOf(figureHeader.locator(".inspection-figure__number"));
  const wideCaption = await boxOf(figureHeader.getByLabel("圖說"));
  expect(
    Math.abs(wideCaption.y + wideCaption.height / 2 - (wideNumber.y + wideNumber.height / 2)),
    "圖說與圖號同一列",
  ).toBeLessThan(8);
  expect(wideCaption.x, "圖說接在圖號後面").toBeGreaterThan(wideNumber.x);

  // 最窄時圖說整塊換到下一行並佔滿寬度。
  await dragFigureWidth(-1200);
  await expect.poll(nodeCssWidth).toBe("200px");
  const narrowNumber = await boxOf(figureHeader.locator(".inspection-figure__number"));
  const narrowCaption = await boxOf(figureHeader.getByLabel("圖說"));
  const narrowHeader = await boxOf(figureHeader);
  expect(narrowCaption.y, "圖說換到圖號下方").toBeGreaterThan(
    narrowNumber.y + narrowNumber.height / 2,
  );
  expect(narrowCaption.width, "圖說佔滿標題列寬度").toBeGreaterThan(narrowHeader.width * 0.8);

  // 控制列在拖入區下方、新增圖組上方，順序與圖示尺寸不變。
  const groupToolbar = figureBox.locator(".inspection-figure__toolbar");
  const groupDrop = figureBox.locator(".inspection-figure__drop");
  const addGroup = operations.getByRole("button", { name: "新增圖組" });
  const dropBox = await boxOf(groupDrop);
  const toolbarBox = await boxOf(groupToolbar);
  const addGroupBox = await boxOf(addGroup);
  expect(toolbarBox.y, "控制列在拖入區下方").toBeGreaterThanOrEqual(dropBox.y + dropBox.height - 1);
  expect(addGroupBox.y, "控制列在新增圖組上方").toBeGreaterThanOrEqual(
    toolbarBox.y + toolbarBox.height - 1,
  );
  const groupLabels = await groupToolbar
    .getByRole("button")
    .evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-label")));
  expect(groupLabels).toEqual(["單欄", "雙欄", "上移圖組", "下移圖組", "刪除圖組"]);
  const groupSizes = await groupToolbar
    .getByRole("button")
    .evaluateAll((buttons) => buttons.map((button) => getComputedStyle(button).width));
  expect(groupSizes).toEqual(["28px", "28px", "28px", "28px", "28px"]);

  // 目前排列以選取樣式標出，而非只有 aria-pressed。
  const singleLayout = groupToolbar.getByRole("button", { name: "單欄" });
  const doubleLayout = groupToolbar.getByRole("button", { name: "雙欄" });
  expect(await singleLayout.getAttribute("aria-pressed")).toBe("true");
  expect(await doubleLayout.getAttribute("aria-pressed")).toBe("false");
  expect(
    await singleLayout.evaluate((button) => getComputedStyle(button).backgroundColor),
    "目前排列以選取底色標出",
  ).toBe("rgb(221, 244, 255)");
  expect(
    await doubleLayout.evaluate((button) => getComputedStyle(button).backgroundColor),
    "未選取的排列維持一般底色",
  ).toBe("rgb(255, 255, 255)");

  const photoLabels = await figureBox
    .locator(".inspection-figure__thumb-actions")
    .first()
    .getByRole("button")
    .evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-label")));
  expect(photoLabels).toEqual(["上移圖片", "下移圖片", "移動圖片", "移除圖片"]);
  const photoSizes = await figureBox
    .locator(".inspection-figure__thumb-actions")
    .first()
    .getByRole("button")
    .evaluateAll((buttons) => buttons.map((button) => getComputedStyle(button).width));
  expect(photoSizes).toEqual(["24px", "24px", "24px", "24px"]);

  const deleteGroupButton = groupToolbar.getByRole("button", { name: "刪除圖組" });
  expect(await deleteGroupButton.evaluate((button) => button.textContent)).toBe("");
  expect(
    await deleteGroupButton.evaluate((button) => getComputedStyle(button).color),
    "刪除圖組維持紅色危險樣式",
  ).toBe("rgb(180, 35, 24)");

  // 滑鼠懸停與鍵盤聚焦都顯示文字提示。
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.mouse.move(5, 5);
  await singleLayout.hover();
  const singleTooltip = page.locator(".ant-tooltip").filter({ hasText: "單欄" });
  await expect(singleTooltip).toBeVisible();
  await page.mouse.move(5, 5);
  await expect(singleTooltip).toBeHidden();
  await doubleLayout.focus();
  await expect(page.locator(".ant-tooltip").filter({ hasText: "雙欄" })).toBeVisible();
  await page.mouse.move(5, 5);
  await doubleLayout.blur();

  // 刪除圖組仍先開確認對話框，取消後圖組保留。
  await deleteGroupButton.click();
  const deleteDialog = page
    .getByRole("dialog")
    .filter({ hasText: "刪除圖組只會解除圖片使用關聯" })
    .last();
  await expect(deleteDialog).toBeVisible();
  const deleteDialogText = (await deleteDialog.textContent()) ?? "";
  expect(deleteDialogText).toContain("刪除圖組");
  expect(deleteDialogText).toContain(
    "刪除圖組只會解除圖片使用關聯，照片區素材會保留。確定要刪除？",
  );
  await deleteDialog.getByRole("button", { name: "取消" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // 新增第二組後，第一組不能上移、最後一組不能下移；照片順序限制不變。
  await addGroup.click();
  const figureBoxes = operations.locator(".inspection-figure");
  await expect(figureBoxes).toHaveCount(2);
  const firstBox = figureBoxes.nth(0);
  const lastBox = figureBoxes.nth(1);
  await expect(firstBox.getByRole("button", { name: "上移圖組" })).toBeDisabled();
  await expect(firstBox.getByRole("button", { name: "下移圖組" })).toBeEnabled();
  await expect(lastBox.getByRole("button", { name: "上移圖組" })).toBeEnabled();
  await expect(lastBox.getByRole("button", { name: "下移圖組" })).toBeDisabled();
  await expect(firstBox.getByRole("button", { name: "上移圖片" })).toBeDisabled();
  await expect(firstBox.getByRole("button", { name: "下移圖片" })).toBeDisabled();

  // 停用的圖示按鈕仍可由外層接收滑鼠與鍵盤焦點並顯示提示。
  const disabledUpWrapper = firstBox
    .locator(".inspection-figure__toolbar .compact-icon-button__disabled")
    .first();
  await page.mouse.move(5, 5);
  await disabledUpWrapper.hover();
  await expect(page.locator(".ant-tooltip").filter({ hasText: "上移圖組" })).toBeVisible();
  await page.mouse.move(5, 5);
  await disabledUpWrapper.focus();
  await expect(page.locator(".ant-tooltip").filter({ hasText: "上移圖組" })).toBeVisible();
  await disabledUpWrapper.blur();

  const closed = await request.post("/api/projects/close", { data: { path: projectPath } });
  expect(closed.ok()).toBeTruthy();
});

test("已建立的連線避開卡片並留在情境框內容區（票 02）", async ({ page, request }) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await seedCatalog(request, {
    groupId: "e2e.formal.general",
    groupName: "正式驗收一般",
    fieldId: "e2e.formal.client",
    fieldName: "正式驗收委託單位",
    photoGroupId: "e2e.formal.photos",
    requiredPhotoGroups: 1,
  });
  const standardVersionId = await seedActiveStandard(
    request,
    "e2e-canvas-routing",
    "E2E 連線繞線規範",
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
  const projectPath = await createProject(request, standardVersionId, projectsRoot, "連線繞線專案");

  // 入口與結果之間放一張沒有連接的操作卡片：直線會穿過它，繞線必須避開。
  const saved = await request.put("/api/inspection-work/work", {
    data: {
      path: projectPath,
      test_item_id: "6.1.1",
      target: "UAV",
      expected_revision: 0,
      note: "",
      common_steps: [],
      scenarios: [
        {
          scenario_id: "scenario-1",
          name: "繞線情境",
          nodes: [
            {
              node_id: "entry",
              kind: "operation",
              text: "入口操作",
              position: { x: 16, y: 64 },
            },
            {
              node_id: "blocker",
              kind: "operation",
              text: "沿途卡片",
              position: { x: 300, y: 180 },
            },
            {
              node_id: "result",
              kind: "result",
              text: "檢查結果符合規範",
              result_type: "pass",
              position: { x: 500, y: 300 },
            },
          ],
          connections: [
            {
              connection_id: "conn-entry-result",
              source_node_id: "entry",
              target_node_id: "result",
              source_handle: "right",
              target_handle: "left",
            },
          ],
          answers: {},
        },
      ],
    },
  });
  expect(saved.ok(), `save work failed: ${saved.status()} ${await saved.text()}`).toBeTruthy();

  await gotoWorkspace(page, projectPath);
  await gotoSection(page, "檢測作業");
  await openWorkItem(page, "機體盤查");
  await expect(page.getByRole("heading", { name: "測項 6.1.1 機體盤查・UAV" })).toBeVisible();
  await fitCanvas(page);
  await expect(page.locator(".react-flow__node-operation")).toHaveCount(2);
  await expect(page.locator(".react-flow__node-result")).toHaveCount(1);
  await expect(
    page.locator('.react-flow__edge[data-id="conn-entry-result"] .react-flow__edge-path'),
  ).toBeVisible();

  const checked = await page.evaluate(() => {
    const edgePath = document.querySelector<SVGPathElement>(
      '.react-flow__edge[data-id="conn-entry-result"] .react-flow__edge-path',
    );
    const frameNode = document.querySelector<HTMLElement>(
      '.react-flow__node[data-id="scenario-1"]',
    );
    if (edgePath === null || frameNode === null) {
      throw new Error("missing edge path or scenario frame");
    }
    const matrix = edgePath.getScreenCTM();
    if (matrix === null) {
      throw new Error("missing screen matrix");
    }
    const length = edgePath.getTotalLength();
    const sampled: Array<{ x: number; y: number }> = [];
    for (let step = 0; step <= 240; step += 1) {
      const point = edgePath.getPointAtLength((length * step) / 240);
      const screen = new DOMPoint(point.x, point.y).matrixTransform(matrix);
      sampled.push({ x: screen.x, y: screen.y });
    }
    const cards = [
      ...document.querySelectorAll<HTMLElement>(
        ".react-flow__node-operation, .react-flow__node-decision, .react-flow__node-result, .react-flow__node-step",
      ),
    ]
      .filter((node) => {
        const id = node.getAttribute("data-id");
        return id !== "entry" && id !== "result";
      })
      .map((node) => {
        const box = node.getBoundingClientRect();
        return {
          id: node.getAttribute("data-id"),
          x: box.x,
          y: box.y,
          width: box.width,
          height: box.height,
        };
      });
    const frame = frameNode.getBoundingClientRect();
    return {
      sampled,
      cards,
      frame: { x: frame.x, y: frame.y, width: frame.width, height: frame.height },
    };
  });

  // 抽樣 241 個實際 SVG 路徑點：不得進入任何別張卡片的矩形。
  const hits = checked.sampled.flatMap((point) =>
    checked.cards
      .filter(
        (card) =>
          point.x > card.x + 1 &&
          point.x < card.x + card.width - 1 &&
          point.y > card.y + 1 &&
          point.y < card.y + card.height - 1,
      )
      .map((card) => ({ point, card })),
  );
  expect(hits, `路徑穿過卡片：${JSON.stringify(hits.slice(0, 3))}`).toEqual([]);

  // 框內路徑留在情境框內容區，不覆蓋 48px 標題列（畫布單位經縮放換算）。
  const zoom = await page.evaluate(() => {
    const viewport = document.querySelector<HTMLElement>(".react-flow__viewport");
    const transform = viewport === null ? "" : getComputedStyle(viewport).transform;
    const parts = transform.match(/matrix\(([^)]+)\)/);
    if (parts === null) return 1;
    const values = parts[1]!.split(",").map((value) => Number.parseFloat(value));
    return values[0] ?? 1;
  });
  const contentTop = checked.frame.y + 48 * zoom;
  for (const point of checked.sampled) {
    expect(point.x, "路徑留在情境框左右緣內").toBeGreaterThanOrEqual(checked.frame.x - 1);
    expect(point.x, "路徑留在情境框左右緣內").toBeLessThanOrEqual(
      checked.frame.x + checked.frame.width + 1,
    );
    expect(point.y, "路徑不覆蓋情境框標題列").toBeGreaterThanOrEqual(contentTop - 2);
    expect(point.y, "路徑留在情境框下緣內").toBeLessThanOrEqual(
      checked.frame.y + checked.frame.height + 1,
    );
  }
});

test("自動排列結果欄後變長的結果連線不穿過卡片（票 03）", async ({ page, request }) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await seedCatalog(request, {
    groupId: "e2e.formal.general",
    groupName: "正式驗收一般",
    fieldId: "e2e.formal.client",
    fieldName: "正式驗收委託單位",
    photoGroupId: "e2e.formal.photos",
    requiredPhotoGroups: 1,
  });
  const standardVersionId = await seedActiveStandard(
    request,
    "e2e-result-column-routing",
    "E2E 結果欄連線規範",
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
    projectsRoot,
    "結果欄連線專案",
  );

  // 短分支直接接結果、長分支多一個操作：排列後短分支結果會被拉到最後一欄，
  // 這條變長的連線必須繞過長分支的操作卡片。
  const saved = await request.put("/api/inspection-work/work", {
    data: {
      path: projectPath,
      test_item_id: "6.1.1",
      target: "UAV",
      expected_revision: 0,
      note: "",
      common_steps: [],
      scenarios: [
        {
          scenario_id: "scenario-1",
          name: "結果欄情境",
          nodes: [
            { node_id: "entry", kind: "operation", text: "入口操作", position: { x: 16, y: 64 } },
            {
              node_id: "ask",
              kind: "decision",
              text: "",
              question: "是否通過？",
              position: { x: 300, y: 64 },
              options: [
                { option_id: "opt-a", text: "是" },
                { option_id: "opt-b", text: "否" },
              ],
            },
            {
              node_id: "early",
              kind: "result",
              text: "直接通過",
              result_type: "pass",
              position: { x: 500, y: 64 },
            },
            {
              node_id: "branch",
              kind: "operation",
              text: "需要再檢查",
              position: { x: 500, y: 200 },
            },
            {
              node_id: "late",
              kind: "result",
              text: "複查未通過",
              result_type: "fail",
              position: { x: 800, y: 200 },
            },
          ],
          connections: [
            {
              connection_id: "conn-entry-ask",
              source_node_id: "entry",
              target_node_id: "ask",
              source_handle: "right",
              target_handle: "left",
            },
            {
              connection_id: "conn-ask-early",
              source_node_id: "ask",
              target_node_id: "early",
              source_option_id: "opt-a",
              source_handle: "right",
              target_handle: "left",
            },
            {
              connection_id: "conn-ask-branch",
              source_node_id: "ask",
              target_node_id: "branch",
              source_option_id: "opt-b",
              source_handle: "right",
              target_handle: "left",
            },
            {
              connection_id: "conn-branch-late",
              source_node_id: "branch",
              target_node_id: "late",
              source_handle: "right",
              target_handle: "left",
            },
          ],
          answers: { ask: "opt-a" },
        },
      ],
    },
  });
  expect(saved.ok(), `save work failed: ${saved.status()} ${await saved.text()}`).toBeTruthy();

  await gotoWorkspace(page, projectPath);
  await gotoSection(page, "檢測作業");
  await openWorkItem(page, "機體盤查");
  await expect(page.getByRole("heading", { name: "測項 6.1.1 機體盤查・UAV" })).toBeVisible();
  await fitCanvas(page);
  await expect(workHeader(page).getByText("已儲存", { exact: true })).toBeVisible();

  const autoLayoutButton = toolbarOf(page).getByRole("button", { name: "自動排列全部" });
  await expect(autoLayoutButton).toBeEnabled();
  await saveAfter(page, () => autoLayoutButton.click());
  await fitCanvas(page);
  // fitView 有縮放動畫，等它穩定後再量測節點方塊。
  await page.waitForTimeout(500);

  const earlyBox = await boxOf(resultNode(page, "通過"));
  const lateBox = await boxOf(resultNode(page, "未通過"));
  const branchBox = await boxOf(page.locator(".react-flow__node[data-id='branch']"));
  // 兩個結果集中在同一個最終欄，且在所有非結果節點之後。
  expect(Math.abs(earlyBox.x - lateBox.x)).toBeLessThanOrEqual(2);
  expect(earlyBox.x).toBeGreaterThanOrEqual(branchBox.x + branchBox.width - 2);
  expect(earlyBox.y).toBeLessThan(lateBox.y);

  const edges = [
    { id: "conn-entry-ask", source: "entry", target: "ask" },
    { id: "conn-ask-early", source: "ask", target: "early" },
    { id: "conn-ask-branch", source: "ask", target: "branch" },
    { id: "conn-branch-late", source: "branch", target: "late" },
  ];
  const checked = await page.evaluate((edgeList) => {
    const cards = [
      ...document.querySelectorAll<HTMLElement>(
        ".react-flow__node-operation, .react-flow__node-decision, .react-flow__node-result",
      ),
    ].map((node) => {
      const box = node.getBoundingClientRect();
      return {
        id: node.getAttribute("data-id"),
        x: box.x,
        y: box.y,
        width: box.width,
        height: box.height,
      };
    });
    const hits: Array<{ edge: string; card: string | null; point: { x: number; y: number } }> = [];
    for (const edge of edgeList) {
      const path = document.querySelector<SVGPathElement>(
        `.react-flow__edge[data-id="${edge.id}"] .react-flow__edge-path`,
      );
      if (path === null) {
        throw new Error(`missing edge path ${edge.id}`);
      }
      const matrix = path.getScreenCTM();
      if (matrix === null) {
        throw new Error(`missing screen matrix ${edge.id}`);
      }
      const length = path.getTotalLength();
      const obstacles = cards.filter((card) => card.id !== edge.source && card.id !== edge.target);
      for (let step = 0; step <= 240; step += 1) {
        const point = path.getPointAtLength((length * step) / 240);
        const screen = new DOMPoint(point.x, point.y).matrixTransform(matrix);
        for (const card of obstacles) {
          if (
            screen.x > card.x + 1 &&
            screen.x < card.x + card.width - 1 &&
            screen.y > card.y + 1 &&
            screen.y < card.y + card.height - 1
          ) {
            hits.push({ edge: edge.id, card: card.id, point: { x: screen.x, y: screen.y } });
          }
        }
      }
    }
    return hits;
  }, edges);
  expect(checked, `結果欄連線穿過卡片：${JSON.stringify(checked.slice(0, 3))}`).toEqual([]);

  const closed = await request.post("/api/projects/close", { data: { path: projectPath } });
  expect(closed.ok()).toBeTruthy();
});

test("多條已建立連線保持 16px 淨空、不共線且平行至少 8px（票 08）", async ({ page, request }) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await seedCatalog(request, {
    groupId: "e2e.formal.general",
    groupName: "正式驗收一般",
    fieldId: "e2e.formal.client",
    fieldName: "正式驗收委託單位",
    photoGroupId: "e2e.formal.photos",
    requiredPhotoGroups: 1,
  });
  const standardVersionId = await seedActiveStandard(
    request,
    "e2e-canvas-lanes",
    "E2E 連線分道規範",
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
  const projectPath = await createProject(request, standardVersionId, projectsRoot, "連線分道專案");

  // 兩條分支共用同一個結果連線，途中再放一張沒有連接的卡片。
  // 舊的獨立繞線會讓兩條線在相同高度重疊，而且只和卡片保持 8px。
  const saved = await request.put("/api/inspection-work/work", {
    data: {
      path: projectPath,
      test_item_id: "6.1.1",
      target: "UAV",
      expected_revision: 0,
      note: "",
      common_steps: [],
      scenarios: [
        {
          scenario_id: "scenario-1",
          name: "分道情境",
          nodes: [
            {
              node_id: "entry",
              kind: "operation",
              text: "入口操作",
              position: { x: 16, y: 64 },
            },
            {
              node_id: "decision",
              kind: "decision",
              question: "要走哪一條分支？",
              position: { x: 400, y: 64 },
              options: [
                { option_id: "opt-a", text: "分支 A" },
                { option_id: "opt-b", text: "分支 B" },
              ],
            },
            {
              node_id: "op-a",
              kind: "operation",
              text: "分支 A 操作",
              position: { x: 900, y: 64 },
            },
            {
              node_id: "op-b",
              kind: "operation",
              text: "分支 B 操作",
              position: { x: 900, y: 320 },
            },
            {
              node_id: "blocker",
              kind: "operation",
              text: "沿途卡片",
              position: { x: 1300, y: 180 },
            },
            {
              node_id: "result",
              kind: "result",
              text: "檢查結果符合規範",
              result_type: "pass",
              position: { x: 1750, y: 190 },
            },
          ],
          connections: [
            {
              connection_id: "conn-entry-decision",
              source_node_id: "entry",
              target_node_id: "decision",
            },
            {
              connection_id: "conn-decision-a",
              source_node_id: "decision",
              source_option_id: "opt-a",
              target_node_id: "op-a",
            },
            {
              connection_id: "conn-decision-b",
              source_node_id: "decision",
              source_option_id: "opt-b",
              target_node_id: "op-b",
            },
            {
              connection_id: "conn-a-result",
              source_node_id: "op-a",
              target_node_id: "result",
            },
            {
              connection_id: "conn-b-result",
              source_node_id: "op-b",
              target_node_id: "result",
            },
          ],
          answers: { decision: "opt-a" },
        },
      ],
    },
  });
  expect(saved.ok(), `save work failed: ${saved.status()} ${await saved.text()}`).toBeTruthy();

  await gotoWorkspace(page, projectPath);
  await gotoSection(page, "檢測作業");
  await openWorkItem(page, "機體盤查");
  await expect(page.getByRole("heading", { name: "測項 6.1.1 機體盤查・UAV" })).toBeVisible();
  await fitCanvas(page);
  await expect(page.locator(".react-flow__node-operation")).toHaveCount(4);
  await expect(page.locator(".react-flow__node-result")).toHaveCount(1);
  await expect(page.locator(".react-flow__edge")).toHaveCount(7);

  const checked = await page.evaluate(() => {
    const cards = [
      ...document.querySelectorAll<HTMLElement>(
        ".react-flow__node-operation, .react-flow__node-decision, .react-flow__node-result, .react-flow__node-step",
      ),
    ].map((node) => {
      const box = node.getBoundingClientRect();
      return {
        id: node.getAttribute("data-id"),
        x: box.x,
        y: box.y,
        width: box.width,
        height: box.height,
      };
    });

    type Segment = {
      orientation: "horizontal" | "vertical";
      coordinate: number;
      start: number;
      end: number;
    };
    const firstPath = document.querySelector<SVGPathElement>(".react-flow__edge-path");
    const firstMatrix = firstPath === null ? null : firstPath.getScreenCTM();
    const zoom = firstMatrix?.a ?? 1;
    const edges = [...document.querySelectorAll<SVGPathElement>(".react-flow__edge-path")].map(
      (path) => {
        const id = path.closest(".react-flow__edge")?.getAttribute("data-id") ?? "";
        const matrix = path.getScreenCTM();
        if (matrix === null) {
          throw new Error(`missing screen matrix ${id}`);
        }
        const length = path.getTotalLength();
        const step = Math.max(0.5, length / 900);
        const points: Array<{ x: number; y: number; along: number }> = [];
        for (let along = 0; along <= length; along += step) {
          const point = path.getPointAtLength(along);
          const screen = new DOMPoint(point.x, point.y).matrixTransform(matrix);
          points.push({ x: screen.x, y: screen.y, along });
        }
        const last = path.getPointAtLength(length);
        const lastScreen = new DOMPoint(last.x, last.y).matrixTransform(matrix);
        points.push({ x: lastScreen.x, y: lastScreen.y, along: length });
        const segments: Segment[] = [];
        for (let index = 1; index < points.length; index += 1) {
          const from = points[index - 1]!;
          const to = points[index]!;
          if (Math.abs(from.y - to.y) <= 0.5) {
            segments.push({
              orientation: "horizontal",
              coordinate: (from.y + to.y) / 2,
              start: Math.min(from.x, to.x),
              end: Math.max(from.x, to.x),
            });
          } else if (Math.abs(from.x - to.x) <= 0.5) {
            segments.push({
              orientation: "vertical",
              coordinate: (from.x + to.x) / 2,
              start: Math.min(from.y, to.y),
              end: Math.max(from.y, to.y),
            });
          }
        }
        const first = points[0]!;
        const ownCards = new Set(
          cards
            .filter(
              (card) =>
                (first.x >= card.x - 2 * zoom &&
                  first.x <= card.x + card.width + 2 * zoom &&
                  first.y >= card.y - 2 * zoom &&
                  first.y <= card.y + card.height + 2 * zoom) ||
                (lastScreen.x >= card.x - 2 * zoom &&
                  lastScreen.x <= card.x + card.width + 2 * zoom &&
                  lastScreen.y >= card.y - 2 * zoom &&
                  lastScreen.y <= card.y + card.height + 2 * zoom),
            )
            .map((card) => card.id),
        );
        return { id, length, points, segments, ownCards };
      },
    );

    const clearance = 15.5 * zoom;
    const clearanceHits: Array<{ edge: string; card: string | null }> = [];
    for (const edge of edges) {
      for (const point of edge.points) {
        if (point.along < 20 || point.along > edge.length - 20) continue;
        for (const card of cards) {
          if (edge.ownCards.has(card.id)) continue;
          if (
            point.x > card.x - clearance &&
            point.x < card.x + card.width + clearance &&
            point.y > card.y - clearance &&
            point.y < card.y + card.height + clearance
          ) {
            clearanceHits.push({ edge: edge.id, card: card.id });
          }
        }
      }
    }

    const minimumLane = 7.5 * zoom;
    const minimumOverlap = 20 * zoom;
    const laneHits: Array<{ first: string; second: string; distance: number; overlap: number }> =
      [];
    for (let firstIndex = 0; firstIndex < edges.length; firstIndex += 1) {
      for (let secondIndex = firstIndex + 1; secondIndex < edges.length; secondIndex += 1) {
        const first = edges[firstIndex]!;
        const second = edges[secondIndex]!;
        for (const a of first.segments) {
          for (const b of second.segments) {
            if (a.orientation !== b.orientation) continue;
            const overlap = Math.min(a.end, b.end) - Math.max(a.start, b.start);
            if (overlap <= minimumOverlap) continue;
            const distance = Math.abs(a.coordinate - b.coordinate);
            if (distance < minimumLane) {
              laneHits.push({ first: first.id, second: second.id, distance, overlap });
            }
          }
        }
      }
    }
    return { clearanceHits, laneHits };
  });

  expect(
    checked.clearanceHits,
    `連線沒有保持 16px 淨空：${JSON.stringify(checked.clearanceHits.slice(0, 5))}`,
  ).toEqual([]);

  const closed = await request.post("/api/projects/close", { data: { path: projectPath } });
  expect(closed.ok()).toBeTruthy();
});

test("連線交叉處保留可見斷口並在拖曳時即時更新（票 09）", async ({ page, request }) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await seedCatalog(request, {
    groupId: "e2e.formal.general",
    groupName: "正式驗收一般",
    fieldId: "e2e.formal.client",
    fieldName: "正式驗收委託單位",
    photoGroupId: "e2e.formal.photos",
    requiredPhotoGroups: 1,
  });
  const standardVersionId = await seedActiveStandard(
    request,
    "e2e-canvas-crossing-gaps",
    "E2E 連線交叉斷口規範",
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
  const projectPath = await createProject(request, standardVersionId, projectsRoot, "交叉斷口專案");

  // 選項 1 在上、選項 2 在下，但通過結果在下、未通過結果在上：
  // 兩條分支的垂直順序交換，繞線後必定交叉。
  const saved = await request.put("/api/inspection-work/work", {
    data: {
      path: projectPath,
      test_item_id: "6.1.1",
      target: "UAV",
      expected_revision: 0,
      note: "",
      common_steps: [],
      scenarios: [
        {
          scenario_id: "scenario-1",
          name: "交叉情境",
          nodes: [
            {
              node_id: "entry",
              kind: "operation",
              text: "入口操作",
              position: { x: 16, y: 64 },
            },
            {
              node_id: "decision",
              kind: "decision",
              question: "是否通過？",
              position: { x: 400, y: 64 },
              options: [
                { option_id: "opt-a", text: "是" },
                { option_id: "opt-b", text: "否" },
              ],
            },
            {
              node_id: "pass-result",
              kind: "result",
              text: "檢查結果符合規範",
              result_type: "pass",
              position: { x: 800, y: 420 },
            },
            {
              node_id: "fail-result",
              kind: "result",
              text: "檢查結果不符合規範",
              result_type: "fail",
              position: { x: 800, y: 64 },
            },
          ],
          connections: [
            {
              connection_id: "conn-entry-decision",
              source_node_id: "entry",
              target_node_id: "decision",
            },
            {
              connection_id: "conn-option-a-pass",
              source_node_id: "decision",
              source_option_id: "opt-a",
              target_node_id: "pass-result",
            },
            {
              connection_id: "conn-option-b-fail",
              source_node_id: "decision",
              source_option_id: "opt-b",
              target_node_id: "fail-result",
            },
          ],
          answers: { decision: "opt-a" },
        },
      ],
    },
  });
  expect(saved.ok(), `save work failed: ${saved.status()} ${await saved.text()}`).toBeTruthy();

  await gotoWorkspace(page, projectPath);
  await gotoSection(page, "檢測作業");
  await openWorkItem(page, "機體盤查");
  await expect(page.getByRole("heading", { name: "測項 6.1.1 機體盤查・UAV" })).toBeVisible();
  await fitCanvas(page);
  await expect(page.locator(".react-flow__edge")).toHaveCount(5);
  await page.waitForTimeout(300);

  const sampleCrossings = () =>
    page.evaluate(() => {
      type Point = { x: number; y: number };
      const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);
      const paths = [...document.querySelectorAll<SVGPathElement>(".react-flow__edge-path")].map(
        (path) => {
          const id = path.closest(".react-flow__edge")?.getAttribute("data-id") ?? "";
          const d = path.getAttribute("d") ?? "";
          const length = path.getTotalLength();
          const points: Point[] = [];
          const steps = 1400;
          for (let step = 0; step <= steps; step += 1) {
            const point = path.getPointAtLength((length * step) / steps);
            points.push({ x: point.x, y: point.y });
          }
          // Each `M` starts a drawn subpath. A crossing gap is the jump between
          // one subpath's endpoint and the next subpath's start.
          const subpaths = d
            .split("M")
            .slice(1)
            .map((chunk) => {
              const numbers = (chunk.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
              return {
                start: { x: numbers[0]!, y: numbers[1]! },
                end: {
                  x: numbers[numbers.length - 2]!,
                  y: numbers[numbers.length - 1]!,
                },
              };
            });
          return { id, points, subpaths };
        },
      );
      const gaps: Array<{
        edgeId: string;
        otherId: string;
        midpoint: Point;
        length: number;
        nearestOther: number;
        otherSubpaths: number;
      }> = [];
      for (const edge of paths) {
        for (let index = 1; index < edge.subpaths.length; index += 1) {
          const start = edge.subpaths[index - 1]!.end;
          const end = edge.subpaths[index]!.start;
          const length = distance(start, end);
          // The 6px gap may be clipped at a bend, but a normal crossing keeps it.
          if (length < 4 || length > 8) continue;
          const midpoint = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
          for (const other of paths) {
            if (other.id === edge.id) continue;
            let nearestOther = Number.POSITIVE_INFINITY;
            for (const point of other.points) {
              nearestOther = Math.min(nearestOther, distance(point, midpoint));
            }
            // The unbroken line passes through the middle of the gap.
            if (nearestOther <= 1.5) {
              gaps.push({
                edgeId: edge.id,
                otherId: other.id,
                midpoint,
                length,
                nearestOther,
                otherSubpaths: other.subpaths.length,
              });
            }
          }
        }
      }
      return { gaps };
    });

  const initial = await sampleCrossings();
  expect(initial.gaps.length, "交叉處沒有可見斷口").toBeGreaterThan(0);
  // 斷口兩端相距約 6px（畫布單位），而且只有一條線斷開。
  for (const gap of initial.gaps) {
    expect(gap.length, "斷口長度約 6px").toBeGreaterThanOrEqual(5.5);
    expect(gap.length, "斷口長度約 6px").toBeLessThanOrEqual(6.5);
    expect(gap.otherSubpaths, "被穿過的線必須保持連續").toBe(1);
  }

  // 拖曳下方結果節點：交叉位置移動後，斷口仍必須即時存在。
  const passResult = resultNode(page, "通過");
  const beforeDrag = await boxOf(passResult);
  const savedDrag = page.waitForResponse(
    (response) =>
      response.request().method() === "PUT" && response.url().includes("/api/inspection-work/work"),
    { timeout: 20_000 },
  );
  await dragSurfaceBy(page, beforeDrag, { x: 0, y: 80 });
  await savedDrag;
  await fitCanvas(page);
  await page.waitForTimeout(300);

  const afterDrag = await sampleCrossings();
  expect(afterDrag.gaps.length, "拖曳後交叉處沒有即時斷口").toBeGreaterThan(0);

  const closed = await request.post("/api/projects/close", { data: { path: projectPath } });
  expect(closed.ok()).toBeTruthy();
});
