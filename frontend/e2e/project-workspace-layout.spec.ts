import fs from "node:fs/promises";
import path from "node:path";

import { expect, test, type APIRequestContext } from "@playwright/test";

import { COMPACT_LAYOUT_PX, WIDE_LAYOUT_PX } from "../src/layoutBreakpoints";
import {
  MATERIAL_PANEL_WIDTH_DEFAULT,
  MATERIAL_PANEL_WIDTH_MAX,
} from "../src/pages/materialPanelWidth";
import { canvasViewportTransform, toolbarRowCount } from "./workspace-helpers";

const PNG_BYTES = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from("e2e-workspace-layout-png-body"),
]);

/**
 * 票 35 佈局驗收：正式專案工作區在 1600×900、1200×800、940×800 與 800×700
 * 四種 viewport 下 document 沒有水平或垂直捲軸、專案頁首維持單列、兩側面板
 * 依規格常駐或覆蓋、素材與工具預設展開、畫布左右上角切換按鈕固定在可視區且
 * 位在覆蓋面板之上、底部浮動工具列群組可換列但不水平捲動，面板開合後畫布
 * 中心點與縮放比例保持不變。全部只操作正式路由與正式 API。
 */
const parentRoot = path.resolve("test-results/e2e-workspace-layout");

test.afterAll(async () => {
  await fs.rm(parentRoot, { recursive: true, force: true });
  // 還原共用目錄夾具：本檔的 seedCatalog 會補照片組，結束後讓目錄回到預設
  //（docs/engineering/testing.md：共用夾具應保持不變）。
  await fs.rm(path.resolve("test-results/e2e-shared-data/project-information/catalog.json"), {
    force: true,
  });
});

const viewports = [
  { width: 1600, height: 900 },
  { width: 1200, height: 800 },
  // 901–965 是「素材覆蓋面板 + 極窄畫布」的帶，工具列讓位後可用寬最小。
  { width: 940, height: 800 },
  { width: 800, height: 700 },
] as const;

/** 目錄必須先有固定照片組才允許建立專案；只新增缺少的分組，不覆寫共用種子。 */
async function seedCatalog(request: APIRequestContext): Promise<void> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const current = await request.get("/api/project-information/catalog");
    expect(current.ok()).toBeTruthy();
    const existing = (await current.json()) as {
      groups: Array<{
        id: string;
        display_name: string;
        fields: Array<{ id: string; [key: string]: unknown }>;
      }>;
    };
    if (existing.groups.some((group) => group.id === "e2e.layout.general")) return;

    const photoGroupIds = new Set<string>();
    for (const group of existing.groups ?? []) {
      for (const field of group.fields ?? []) {
        if (["uav.photos", "gcs.photos", "environment.photos"].includes(field.id)) {
          photoGroupIds.add(field.id);
        }
      }
    }

    const groups = [...existing.groups];
    groups.push({
      id: "e2e.layout.general",
      display_name: "E2E 佈局一般",
      fields: [
        {
          id: "e2e.layout.client",
          display_name: "E2E 佈局委託單位",
          field_type: "single_line_text",
        },
      ] as Array<{ id: string; [key: string]: unknown }>,
    });
    if (photoGroupIds.size === 0) {
      groups.push({
        id: "e2e.layout.photos",
        display_name: "照片",
        fields: [
          {
            id: "uav.photos",
            display_name: "UAV 照片",
            field_type: "photo_group",
            photo_slots: [{ id: "uav.front", display_name: "UAV 正面", requirement: "optional" }],
          },
          {
            id: "gcs.photos",
            display_name: "GCS 照片",
            field_type: "photo_group",
            photo_slots: [{ id: "gcs.front", display_name: "GCS 正面", requirement: "optional" }],
          },
          {
            id: "environment.photos",
            display_name: "環境照片",
            field_type: "photo_group",
            photo_slots: [
              {
                id: "environment.overview",
                display_name: "檢測環境總覽",
                requirement: "optional",
              },
            ],
          },
        ] as Array<{ id: string; [key: string]: unknown }>,
      });
    }

    const response = await request.put("/api/project-information/catalog", { data: { groups } });
    if (response.ok()) return;
  }
  throw new Error("seedCatalog failed after retries");
}

async function seedActiveStandard(request: APIRequestContext): Promise<string> {
  const created = await request.post("/api/standards");
  expect(created.ok()).toBeTruthy();
  const draft = (await created.json()) as { standard_version_id: string };
  const updated = await request.put(`/api/standards/${draft.standard_version_id}`, {
    data: {
      name: "E2E 工作區佈局規範",
      // 同一份檔案會跑兩個測試：識別碼帶時間戳避免第二次建立撞到身份衝突。
      standard_id: `e2e-workspace-layout-${Date.now()}`,
      version: "1.0",
      // 文號與日期刻意與其他規格的種子不同，避免清單斷言撞到多列。
      release_date: "2026-03-04",
      doc_moda_no: "數位韌性字第11600000001號",
      doc_motc_no: "交航字第11600000001號",
      chapters: [
        {
          chapter_id: "6",
          name: "無人機系統",
          test_items: [
            {
              test_item_id: "6.1.1",
              name: "機體盤查",
              targets: ["UAV"],
              purpose: "目的",
              method: "方法",
              criteria: ["條件"],
              criteria_logic: "AND",
            },
          ],
        },
      ],
    },
  });
  expect(updated.ok()).toBeTruthy();
  const activated = await request.post(`/api/standards/${draft.standard_version_id}/activate`);
  expect(activated.ok()).toBeTruthy();
  return draft.standard_version_id;
}

/** 建立專案時補齊目前目錄中所有「建立時必填」欄位，不改寫共用目錄內容，
  讓其他規格的種子資料保持原樣。 */
async function createProject(
  request: APIRequestContext,
  standardVersionId: string,
  name: string,
): Promise<string> {
  const catalogResponse = await request.get("/api/project-information/catalog");
  expect(catalogResponse.ok()).toBeTruthy();
  const catalog = (await catalogResponse.json()) as {
    groups: Array<{ fields: Array<{ id: string; field_type: string; requirement?: string }> }>;
  };
  const values: Record<string, string> = {};
  for (const group of catalog.groups ?? []) {
    for (const field of group.fields ?? []) {
      if (field.field_type === "photo_group") continue;
      if (field.requirement === "required_on_create") values[field.id] = "E2E";
    }
  }

  const parent = path.join(parentRoot, "projects");
  await fs.mkdir(parent, { recursive: true });
  const created = await request.post("/api/projects", {
    data: {
      name,
      parent_path: parent,
      standard_version_id: standardVersionId,
      chapter_ids: ["6"],
      values,
    },
  });
  if (!created.ok()) {
    throw new Error(`project create failed: ${created.status()} ${await created.text()}`);
  }
  const body = (await created.json()) as { path: string };
  const opened = await request.post("/api/projects/open", { data: { path: body.path } });
  expect(opened.ok()).toBeTruthy();
  return body.path;
}

type DocumentScroll = {
  scrollWidth: number;
  clientWidth: number;
  scrollHeight: number;
  clientHeight: number;
};

async function documentScroll(page: import("@playwright/test").Page): Promise<DocumentScroll> {
  return page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
    scrollHeight: document.documentElement.scrollHeight,
    clientHeight: document.documentElement.clientHeight,
  }));
}

function expectNoDocumentScroll(scroll: DocumentScroll, viewport: { width: number }): void {
  expect(scroll.scrollWidth, `水平捲軸 @${viewport.width}px`).toBeLessThanOrEqual(
    scroll.clientWidth,
  );
  expect(scroll.scrollHeight, `垂直捲軸 @${viewport.width}px`).toBeLessThanOrEqual(
    scroll.clientHeight,
  );
}

type Box = { x: number; y: number; width: number; height: number };

/** 兩個浮層的重疊判定；1px 容差避免次像素邊界誤判（票 16）。 */
function overlaps(a: Box, b: Box): boolean {
  return (
    a.x < b.x + b.width - 1 &&
    a.x + a.width > b.x + 1 &&
    a.y < b.y + b.height - 1 &&
    a.y + a.height > b.y + 1
  );
}

/** 專案入口在 1080px 以下收進「工作區選單」，寬度足夠時直接是單列導覽。
  兩字中文標籤依 `docs/engineering/frontend.md` 預設用模糊比對。 */
async function switchSection(
  page: import("@playwright/test").Page,
  section: "總覽" | "檢測作業",
): Promise<void> {
  const nav = page.getByRole("navigation", { name: "專案主導覽" });
  if (await nav.isVisible().catch(() => false)) {
    await nav.getByRole("button", { name: section }).click();
    return;
  }
  await page.locator(".app-workspace-trigger").click();
  await page.getByRole("menuitem", { name: section }).click();
}

/** 切換鈕是否固定在畫布可視區的指定角落，且位在覆蓋面板之上（票 35 驗收 4）。 */
async function cornerState(
  page: import("@playwright/test").Page,
  name: "測項導覽" | "素材與工具",
  side: "left" | "right",
): Promise<{ atCorner: boolean; onTop: boolean }> {
  return page.getByRole("button", { name }).evaluate((element, edge) => {
    const shell = element.closest(".inspection-canvas-shell");
    const shellBox = shell?.getBoundingClientRect();
    const box = element.getBoundingClientRect();
    const topmost = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    const atCorner =
      shellBox !== undefined &&
      Math.abs(box.top - shellBox.top) <= 12 &&
      (edge === "left"
        ? Math.abs(box.left - shellBox.left) <= 12
        : Math.abs(box.right - shellBox.right) <= 12);
    return { atCorner, onTop: topmost === element || element.contains(topmost) };
  }, side);
}

test("專案工作區在四種 viewport 下符合單列頁首與浮動工作台佈局", async ({ page, request }) => {
  test.setTimeout(120_000);
  await seedCatalog(request);
  const standardVersionId = await seedActiveStandard(request);
  const projectPath = await createProject(request, standardVersionId, "佈局驗收專案");

  for (const viewport of viewports) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.goto(`/projects/workspace?path=${encodeURIComponent(projectPath)}`);
    await expect(page.getByRole("heading", { name: "專案總覽" })).toBeVisible();
    expectNoDocumentScroll(await documentScroll(page), viewport);

    // 專案模式只有單列 app-header：沒有 workspace-header、workspace-project-header
    // 與左側專案主導覽。
    await expect(page.locator(".workspace-header")).toHaveCount(0);
    await expect(page.locator(".workspace-project-header")).toHaveCount(0);
    await expect(page.locator(".project-nav")).toHaveCount(0);
    await expect(page.locator(".app-header")).toHaveCount(1);

    // 檢測作業：測項導覽、素材與工具與畫布在同一容器內，畫面不產生捲軸。
    await switchSection(page, "檢測作業");
    const itemsToggle = page.getByRole("button", { name: "測項導覽" });
    const materialsToggle = page.getByRole("button", { name: "素材與工具" });
    await expect(itemsToggle).toBeVisible();
    const itemNavigation = page.getByRole("navigation", { name: "章節與測項導覽" });
    // 精簡版（<=900px）兩側都是覆蓋面板且測項導覽預設收起，先展開再選測項。
    if (viewport.width <= COMPACT_LAYOUT_PX) {
      await itemsToggle.click();
    }
    await expect(itemNavigation).toBeVisible();
    await itemNavigation.getByRole("button", { name: "6 無人機系統" }).click();
    await itemNavigation.getByRole("button", { name: /機體盤查/ }).click();
    const workTitle = "測項 6.1.1 機體盤查・UAV";
    await expect(page.getByRole("heading", { name: workTitle })).toBeVisible();
    const headerTitle = page.locator(".inspection-work-header__title");
    await expect(headerTitle).toHaveText(workTitle);
    await expect(headerTitle).toHaveAttribute("title", workTitle);
    expectNoDocumentScroll(await documentScroll(page), viewport);

    // 標題維持單行、完整名稱可取得，頁首不再保留三層文字的 74px 固定高度。
    const titleMetrics = await headerTitle.evaluate((element) => ({
      whiteSpace: window.getComputedStyle(element).whiteSpace,
      scrollHeight: element.scrollHeight,
      clientHeight: element.clientHeight,
    }));
    expect(titleMetrics.whiteSpace, `標題單行 @${viewport.width}px`).toBe("nowrap");
    expect(titleMetrics.scrollHeight, `標題換行 @${viewport.width}px`).toBeLessThanOrEqual(
      titleMetrics.clientHeight + 1,
    );
    const headerBox = await page.locator(".inspection-work-header").boundingBox();
    expect(headerBox?.height ?? 0, `頁首高度 @${viewport.width}px`).toBeLessThan(
      viewport.width >= 1200 ? 52 : 100,
    );

    // 作業控制最多兩列：頁首控制列的換行行數在四種視窗都不能超過兩列。
    // 用中心點分組而不是 top：容器是 align-items:center，同一列的不同高度
    // 元素 top 會不一樣，那不是換行。
    const controlLines = await page
      .locator(".inspection-work-header__controls")
      .evaluate((element) => {
        const rows = new Set(
          Array.from(element.children).map((child) => {
            const box = child.getBoundingClientRect();
            return Math.round(box.top + box.height / 2);
          }),
        );
        return rows.size;
      });
    expect(controlLines, `頁首控制列行數 @${viewport.width}px`).toBeLessThanOrEqual(2);

    if (viewport.width >= 1200) {
      const headerRows = await page.locator(".inspection-work-header").evaluate((element) => {
        const title = element.querySelector(".inspection-work-header__title");
        const controls = element.querySelector(".inspection-work-header__controls");
        const centerOf = (node: Element): number => {
          const box = node.getBoundingClientRect();
          return box.top + box.height / 2;
        };
        return title !== null && controls !== null
          ? Math.abs(centerOf(title) - centerOf(controls))
          : Number.POSITIVE_INFINITY;
      });
      expect(headerRows, `身分與控制同列 @${viewport.width}px`).toBeLessThan(2);
    }

    // 驗收 8：測項名稱必須持續可見，矮視窗也不收（票 35）。
    await expect(
      page.locator(".inspection-work-header").getByText("機體盤查"),
      `頁首測項名稱 @${viewport.width}px`,
    ).toBeVisible();

    // 兩顆切換鈕固定在畫布可視區角落且位在覆蓋面板之上；
    // 精簡版選定測項後測項導覽自動收起，寬版與一般版維持常駐。
    await expect(materialsToggle).toHaveAttribute("aria-pressed", "true");
    await expect(itemsToggle).toHaveAttribute(
      "aria-pressed",
      viewport.width <= COMPACT_LAYOUT_PX ? "false" : "true",
    );
    const rightCorner = await cornerState(page, "素材與工具", "right");
    expect(rightCorner.atCorner, `素材與工具按鈕位置 @${viewport.width}px`).toBe(true);
    expect(rightCorner.onTop, `素材與工具按鈕在最上層 @${viewport.width}px`).toBe(true);
    const leftCorner = await cornerState(page, "測項導覽", "left");
    expect(leftCorner.atCorner, `測項導覽按鈕位置 @${viewport.width}px`).toBe(true);
    expect(leftCorner.onTop, `測項導覽按鈕在最上層 @${viewport.width}px`).toBe(true);

    // 依可用寬度切三種布局：寬版三欄常駐、一般版素材覆蓋、精簡版兩側覆蓋；
    // 無論覆蓋或常駐，面板都在畫布旁邊而不是整塊移到畫布下方（票 35 驗收 5）。
    const layoutMode = await page.locator(".inspection-workbench").getAttribute("data-layout");
    const materialPosition = await page
      .locator(".material-panel")
      .evaluate((element) => window.getComputedStyle(element).position);
    const navPosition = await page
      .locator(".item-navigation")
      .evaluate((element) => window.getComputedStyle(element).position);
    if (viewport.width >= WIDE_LAYOUT_PX) {
      expect(layoutMode, "寬版").toBe("wide");
      expect(materialPosition, "素材與工具應為常駐欄").not.toBe("absolute");
      expect(navPosition, "測項導覽應為常駐欄").not.toBe("absolute");
    } else if (viewport.width > COMPACT_LAYOUT_PX) {
      expect(layoutMode, "一般版").toBe("standard");
      expect(materialPosition, "素材與工具應為覆蓋面板").toBe("absolute");
      expect(navPosition, "測項導覽應為常駐欄").not.toBe("absolute");
    } else {
      expect(layoutMode, "精簡版").toBe("compact");
      expect(materialPosition, "素材與工具應為覆蓋面板").toBe("absolute");
      expect(navPosition, "測項導覽應為覆蓋面板").toBe("absolute");
    }
    const shellBox = await page.locator(".inspection-canvas-shell").boundingBox();
    const panelBox = await page.locator(".material-panel").boundingBox();
    expect(shellBox, "畫布").not.toBeNull();
    expect(panelBox, "素材與工具面板").not.toBeNull();
    expect(
      (panelBox?.y ?? Number.POSITIVE_INFINITY) < (shellBox?.y ?? 0) + (shellBox?.height ?? 0),
      `素材與工具不得整塊移到畫布下方 @${viewport.width}px`,
    ).toBe(true);

    // 底部浮動工具列：群組可換成第二列、不出現水平捲軸，完成檢測維持可見。
    const toolbar = page.locator(".inspection-canvas-toolbar");
    await expect(page.getByRole("toolbar", { name: "畫布工具列" })).toBeVisible();
    // 工具列按鈕可直接點擊：不被頁首、圖例或覆蓋面板遮蔽；
    // 平移、縮放之後兩顆切換鈕仍在原位（位於 React Flow transform 之外）。
    const cornerBefore = {
      start: await itemsToggle.boundingBox(),
      end: await materialsToggle.boundingBox(),
    };
    await page
      .getByRole("toolbar", { name: "畫布工具列" })
      .getByRole("button", { name: "顯示全部" })
      .click({ timeout: 8000 });
    await page.waitForTimeout(400);
    expect(await itemsToggle.boundingBox(), `測項導覽縮放後位置 @${viewport.width}px`).toEqual(
      cornerBefore.start,
    );
    expect(
      await materialsToggle.boundingBox(),
      `素材與工具縮放後位置 @${viewport.width}px`,
    ).toEqual(cornerBefore.end);
    const toolbarBox = await toolbar.evaluate((element) => ({
      scrollWidth: element.scrollWidth,
      clientWidth: element.clientWidth,
      wrap: window.getComputedStyle(element.querySelector(".inspection-canvas-toolbar__row")!)
        .flexWrap,
      overflowX: window.getComputedStyle(element).overflowX,
      position: window.getComputedStyle(element).position,
    }));
    const toolbarRows = await toolbarRowCount(toolbar);
    // 畫布必須真的吃到欄高（0 高度會讓工具列跑到頁首上方）。
    const flowBox = await page.locator(".inspection-work-canvas__flow").boundingBox();
    expect(flowBox?.height ?? 0, `畫布高度 @${viewport.width}px`).toBeGreaterThan(300);
    expect(toolbarBox.position).toBe("absolute");
    expect(toolbarBox.wrap).toBe("wrap");
    expect(toolbarRows, `工具列列數 @${viewport.width}px`).toBeLessThanOrEqual(2);
    if (viewport.width >= 1200) {
      expect(toolbarRows, `寬畫布工具列單列 @${viewport.width}px`).toBe(1);
    }
    expect(toolbarBox.overflowX).not.toBe("auto");
    expect(toolbarBox.scrollWidth, `工具列水平溢位 @${viewport.width}px`).toBeLessThanOrEqual(
      toolbarBox.clientWidth,
    );
    // 所有命令直接可見，沒有「更多」、沒有被隱藏的命令。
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
      "完成檢測",
    ]) {
      await expect(
        toolbar.getByRole("button", { name: command }),
        `${command} @${viewport.width}px`,
      ).toBeVisible();
    }
    await expect(toolbar.getByRole("combobox", { name: "情境定位" })).toBeVisible();
    await expect(toolbar.getByRole("button", { name: /作業問題/ })).toBeVisible();
    await expect(toolbar.getByRole("button", { name: "畫布更多操作" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "完成檢測" })).toBeVisible();

    // 圖示按鈕的提示同時支援滑鼠懸浮與鍵盤聚焦（只在寬版驗一次）。
    if (viewport.width === 1600) {
      const zoomIn = toolbar.getByRole("button", { name: "放大" });
      await zoomIn.hover();
      await expect(page.getByRole("tooltip").filter({ hasText: "放大" })).toBeVisible();
      await page.mouse.move(0, 0);
      await zoomIn.focus();
      await expect(page.getByRole("tooltip").filter({ hasText: "放大" })).toBeVisible();
    }

    // 素材覆蓋面板打開時，工具列整段必須落在面板左緣之前（票 35 驗收 7）。
    const materialPositionNow = await page
      .locator(".material-panel")
      .evaluate((element) => window.getComputedStyle(element).position);
    const toolBoxNow = await toolbar.boundingBox();
    expect(toolBoxNow, "浮動工具列").not.toBeNull();
    if (materialPositionNow === "absolute") {
      const materialBox = await page.locator(".material-panel").boundingBox();
      expect(materialBox, "素材與工具覆蓋面板").not.toBeNull();
      expect(
        (toolBoxNow?.x ?? 0) + (toolBoxNow?.width ?? 0) <=
          (materialBox?.x ?? Number.POSITIVE_INFINITY) + 1,
        `工具列不得被素材覆蓋面板蓋住 @${viewport.width}px`,
      ).toBe(true);
    }

    // 票 22：圖例不再固定顯示在畫布左下角，改由工具列的圖例按鈕開啟 popover。
    await expect(page.locator(".inspection-work-canvas__legend")).toHaveCount(0);
    const legendButton = toolbar.getByRole("button", { name: "圖例" });
    await expect(legendButton, `圖例按鈕 @${viewport.width}px`).toBeVisible();
    await expect(legendButton).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByRole("dialog", { name: "路徑圖例" })).toHaveCount(0);

    await legendButton.click();
    await expect(legendButton).toHaveAttribute("aria-expanded", "true");
    for (const text of [
      "有效路徑",
      "待選擇（尚未回答的分支）",
      "未啟用（非目前答案，資料保留）",
      "結構錯誤",
    ]) {
      await expect(page.getByText(text), `圖例說明 ${text} @${viewport.width}px`).toBeVisible();
    }
    const legendPopup = page.locator(".ant-popover:visible").filter({ hasText: "有效路徑" });
    // 等 popover 的縮放進場動畫結束再量實際位置，避免量到放大中的外框。
    await page.waitForTimeout(300);
    const popupBox = await legendPopup.boundingBox();
    expect(popupBox, `圖例 popover @${viewport.width}px`).not.toBeNull();
    // 展開的 popover 不得蓋住工具列、頁首、素材覆蓋面板或測項導覽。
    if (popupBox !== null && toolBoxNow !== null) {
      expect(overlaps(popupBox, toolBoxNow), `圖例與工具列重疊 @${viewport.width}px`).toBe(false);
    }
    const headerBoxForLegend = await page.locator(".inspection-work-header").boundingBox();
    if (popupBox !== null && headerBoxForLegend !== null) {
      expect(overlaps(popupBox, headerBoxForLegend), `圖例與頁首重疊 @${viewport.width}px`).toBe(
        false,
      );
    }
    if (popupBox !== null && materialPositionNow === "absolute") {
      const panelBoxForLegend = await page.locator(".material-panel").boundingBox();
      if (panelBoxForLegend !== null) {
        expect(
          overlaps(popupBox, panelBoxForLegend),
          `圖例被素材覆蓋面板蓋住 @${viewport.width}px`,
        ).toBe(false);
      }
    }
    const navBoxForLegend = await page.locator(".item-navigation").boundingBox();
    if (popupBox !== null && navBoxForLegend !== null) {
      expect(overlaps(popupBox, navBoxForLegend), `圖例被測項導覽蓋住 @${viewport.width}px`).toBe(
        false,
      );
    }

    // 再次點擊關閉，重新開啟後 Esc 也能關閉；預設收起。
    await legendButton.click();
    await expect(legendButton).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByRole("dialog", { name: "路徑圖例" })).toHaveCount(0);
    await legendButton.click();
    await expect(legendButton).toHaveAttribute("aria-expanded", "true");
    await page.keyboard.press("Escape");
    await expect(legendButton).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByRole("dialog", { name: "路徑圖例" })).toHaveCount(0);

    // 作業問題改為工具列圖示按鈕加 popover：預設收起，展開後空狀態在浮層內，
    // 右側面板不再有作業問題區塊，浮層不蓋住工具列、頁首或左右面板。
    const workProblemsButton = toolbar.getByRole("button", { name: "作業問題 0" });
    await expect(workProblemsButton, `作業問題按鈕 @${viewport.width}px`).toBeVisible();
    await expect(workProblemsButton).toHaveAttribute("aria-expanded", "false");
    await expect(workProblemsButton).toHaveAttribute("aria-haspopup", "dialog");
    await expect(page.getByRole("dialog", { name: "檢測作業問題" })).toHaveCount(0);
    await workProblemsButton.click();
    await expect(workProblemsButton).toHaveAttribute("aria-expanded", "true");
    const flowPopup = page.getByRole("dialog", { name: "檢測作業問題" });
    await expect(flowPopup).toBeVisible();
    await expect(flowPopup.getByText("目前沒有檢測作業問題")).toBeVisible();
    await expect(
      page.locator(".material-panel").getByRole("region", { name: "檢測作業問題" }),
      `右側面板仍有作業問題區塊 @${viewport.width}px`,
    ).toHaveCount(0);
    await page.waitForTimeout(300);
    const flowPopupBox = await flowPopup.boundingBox();
    expect(flowPopupBox, `作業問題 popover @${viewport.width}px`).not.toBeNull();
    if (flowPopupBox !== null && toolBoxNow !== null) {
      expect(overlaps(flowPopupBox, toolBoxNow), `作業問題與工具列重疊 @${viewport.width}px`).toBe(
        false,
      );
    }
    if (flowPopupBox !== null && headerBoxForLegend !== null) {
      expect(
        overlaps(flowPopupBox, headerBoxForLegend),
        `作業問題與頁首重疊 @${viewport.width}px`,
      ).toBe(false);
    }
    if (flowPopupBox !== null && materialPositionNow === "absolute") {
      const panelBoxForWorkProblems = await page.locator(".material-panel").boundingBox();
      if (panelBoxForWorkProblems !== null) {
        expect(
          overlaps(flowPopupBox, panelBoxForWorkProblems),
          `作業問題被素材覆蓋面板蓋住 @${viewport.width}px`,
        ).toBe(false);
      }
    }
    const navBoxForWorkProblems = await page.locator(".item-navigation").boundingBox();
    if (flowPopupBox !== null && navBoxForWorkProblems !== null) {
      expect(
        overlaps(flowPopupBox, navBoxForWorkProblems),
        `作業問題被測項導覽蓋住 @${viewport.width}px`,
      ).toBe(false);
    }
    await workProblemsButton.click();
    await expect(workProblemsButton).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByRole("dialog", { name: "檢測作業問題" })).toHaveCount(0);

    // 鍵盤聚焦後以 Enter 開啟、Esc 收起。
    if (viewport.width === 1600) {
      await workProblemsButton.focus();
      await page.keyboard.press("Enter");
      await expect(workProblemsButton).toHaveAttribute("aria-expanded", "true");
      await expect(page.getByRole("dialog", { name: "檢測作業問題" })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(workProblemsButton).toHaveAttribute("aria-expanded", "false");
      await expect(page.getByRole("dialog", { name: "檢測作業問題" })).toHaveCount(0);
    }

    // 鍵盤聚焦圖例按鈕後以 Enter 開啟（只在寬版驗一次）。
    if (viewport.width === 1600) {
      await legendButton.focus();
      await page.keyboard.press("Enter");
      await expect(legendButton).toHaveAttribute("aria-expanded", "true");
      await expect(page.getByRole("dialog", { name: "路徑圖例" })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(legendButton).toHaveAttribute("aria-expanded", "false");
      await expect(page.getByRole("dialog", { name: "路徑圖例" })).toHaveCount(0);

      // 懸浮與鍵盤聚焦都能取得圖例名稱提示。
      await page.mouse.move(0, 0);
      await legendButton.hover();
      await expect(page.getByRole("tooltip").filter({ hasText: "圖例" })).toBeVisible();
      await page.mouse.move(0, 0);
      await legendButton.focus();
      await expect(page.getByRole("tooltip").filter({ hasText: "圖例" })).toBeVisible();
    }

    // 票 16：常駐的空情境提示不得與工具列或素材覆蓋面板重疊；幾何判定用
    // 實際 bounding box。
    const hintBox = await page.locator(".inspection-work-canvas__hint").boundingBox();
    expect(hintBox, `空情境提示 @${viewport.width}px`).not.toBeNull();
    if (hintBox !== null && toolBoxNow !== null) {
      expect(overlaps(hintBox, toolBoxNow), `空情境提示與工具列重疊 @${viewport.width}px`).toBe(
        false,
      );
      if (materialPositionNow === "absolute") {
        const panelBoxForOverlay = await page.locator(".material-panel").boundingBox();
        if (panelBoxForOverlay !== null) {
          expect(
            overlaps(hintBox, panelBoxForOverlay),
            `空情境提示被素材覆蓋面板蓋住 @${viewport.width}px`,
          ).toBe(false);
        }
      }
    }

    // 精簡版：開啟測項導覽時，工具列不得被左側覆蓋面板遮住（票 35 驗收 7）。
    if (viewport.width <= COMPACT_LAYOUT_PX) {
      await itemsToggle.click();
      await expect(itemNavigation).toBeVisible();
      const navBox = await itemNavigation.boundingBox();
      const toolBox = await toolbar.boundingBox();
      expect(navBox, "測項導覽面板").not.toBeNull();
      expect(toolBox, "浮動工具列").not.toBeNull();
      expect(
        (toolBox?.x ?? 0) >= (navBox?.x ?? 0) + (navBox?.width ?? 0) - 1,
        "工具列左緣不得被測項導覽覆蓋面板蓋住",
      ).toBe(true);
      await itemsToggle.click();
      await expect(materialsToggle).toHaveAttribute("aria-pressed", "true");
    }

    // 面板開合保留畫布中心點與縮放比例（先等「顯示全部」的動畫結束）。
    await page.waitForTimeout(400);
    const before = await canvasViewportTransform(page);
    await materialsToggle.click();
    await expect(materialsToggle).toHaveAttribute("aria-pressed", "false");
    const closed = await canvasViewportTransform(page);
    expect(closed).toEqual(before);
    await materialsToggle.click();
    await expect(materialsToggle).toHaveAttribute("aria-pressed", "true");
    expect(await canvasViewportTransform(page)).toEqual(before);

    // 開關面板後兩顆切換鈕仍在原本的角落且在最上層（票 35 驗收 4）。
    const rightAfter = await cornerState(page, "素材與工具", "right");
    expect(rightAfter.atCorner, `面板開合後素材與工具位置 @${viewport.width}px`).toBe(true);
    expect(rightAfter.onTop, `面板開合後素材與工具在最上層 @${viewport.width}px`).toBe(true);
    const leftAfter = await cornerState(page, "測項導覽", "left");
    expect(leftAfter.atCorner, `面板開合後測項導覽位置 @${viewport.width}px`).toBe(true);
    expect(leftAfter.onTop, `面板開合後測項導覽在最上層 @${viewport.width}px`).toBe(true);

    expectNoDocumentScroll(await documentScroll(page), viewport);
  }
});

test("素材面板拉寬後工具列不被遮住，素材列跟著撐開", async ({ page, request }) => {
  test.setTimeout(120_000);
  await seedCatalog(request);
  const standardVersionId = await seedActiveStandard(request);
  const projectPath = await createProject(request, standardVersionId, "面板寬度驗收專案");

  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto(`/projects/workspace?path=${encodeURIComponent(projectPath)}`);
  await expect(page.getByRole("heading", { name: "專案總覽" })).toBeVisible();
  await switchSection(page, "檢測作業");
  const itemNavigation = page.getByRole("navigation", { name: "章節與測項導覽" });
  await expect(itemNavigation).toBeVisible();
  await itemNavigation.getByRole("button", { name: "6 無人機系統" }).click();
  await itemNavigation.getByRole("button", { name: /機體盤查/ }).click();
  await expect(page.getByRole("heading", { name: "測項 6.1.1 機體盤查・UAV" })).toBeVisible();

  // 上傳一張照片，讓素材列有實際內容可以量測寬度。
  const materials = page.getByRole("region", { name: "素材區" });
  const uploadResponse = page.waitForResponse(
    (response) => response.url().includes("/api/inspection-work/materials/upload"),
    { timeout: 20_000 },
  );
  await materials.locator('input[type="file"]').first().setInputFiles({
    name: "面板寬度照片.png",
    mimeType: "image/png",
    buffer: PNG_BYTES,
  });
  expect((await uploadResponse).ok()).toBeTruthy();
  await expect(materials.getByText("照片_001", { exact: true })).toBeVisible();
  const row = materials.locator(".inspection-material-row").first();
  await expect(row).toBeVisible();

  const narrowRow = await row.boundingBox();
  expect(narrowRow, "預設寬度的素材列").not.toBeNull();

  // 拖到超出上限，確認寬度停在 560（最寬允許值）。
  const handle = page.getByRole("separator", { name: "調整素材面板寬度" });
  const handleBox = await handle.boundingBox();
  expect(handleBox, "面板寬度把手").not.toBeNull();
  const handleY = (handleBox?.y ?? 0) + (handleBox?.height ?? 0) / 2;
  const handleX = (handleBox?.x ?? 0) + (handleBox?.width ?? 0) / 2;
  await page.mouse.move(handleX, handleY);
  await page.mouse.down();
  await page.mouse.move(400, handleY, { steps: 8 });
  await page.mouse.up();

  const panel = page.locator(".material-panel");
  await expect
    .poll(async () => (await panel.boundingBox())?.width ?? 0)
    .toBe(MATERIAL_PANEL_WIDTH_MAX);

  const panelBox = await panel.boundingBox();
  const toolbarBox = await page.locator(".inspection-canvas-toolbar").boundingBox();
  expect(panelBox, "最寬素材面板").not.toBeNull();
  expect(toolbarBox, "畫布工具列").not.toBeNull();
  expect(
    (toolbarBox?.x ?? 0) + (toolbarBox?.width ?? 0),
    `工具列不得與最寬面板重疊（面板左緣 ${panelBox?.x}）`,
  ).toBeLessThanOrEqual((panelBox?.x ?? 0) + 1);
  await expect(
    page.getByRole("toolbar", { name: "畫布工具列" }).getByRole("button", { name: "顯示全部" }),
  ).toBeVisible();

  // 面板變寬時清單列跟著撐開，不是固定窄欄。
  const wideRow = await row.boundingBox();
  expect(wideRow, "最寬面板的素材列").not.toBeNull();
  expect((wideRow?.width ?? 0) - (narrowRow?.width ?? 0)).toBeGreaterThan(
    MATERIAL_PANEL_WIDTH_MAX - MATERIAL_PANEL_WIDTH_DEFAULT - 4,
  );
});

test("跨 viewport 切換布局模式後畫布中心點與縮放比例保持不變", async ({ page, request }) => {
  test.setTimeout(120_000);
  await seedCatalog(request);
  const standardVersionId = await seedActiveStandard(request);
  const projectPath = await createProject(request, standardVersionId, "佈局保留專案");

  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto(`/projects/workspace?path=${encodeURIComponent(projectPath)}`);
  await expect(page.getByRole("heading", { name: "專案總覽" })).toBeVisible();
  await switchSection(page, "檢測作業");
  const itemNavigation = page.getByRole("navigation", { name: "章節與測項導覽" });
  await expect(itemNavigation).toBeVisible();
  await itemNavigation.getByRole("button", { name: "6 無人機系統" }).click();
  await itemNavigation.getByRole("button", { name: /機體盤查/ }).click();
  await expect(page.getByRole("heading", { name: "測項 6.1.1 機體盤查・UAV" })).toBeVisible();

  // 等進入時的 fitView 結束，再取基準視角。
  await page.waitForTimeout(500);
  const baseline = await canvasViewportTransform(page);

  // 寬版 → 一般版 → 精簡版 → 寬版：跨三種布局後仍不得重新 fit view。
  for (const viewport of [
    { width: 1200, height: 800 },
    { width: 800, height: 700 },
    { width: 1600, height: 900 },
  ]) {
    await page.setViewportSize(viewport);
    await page.waitForTimeout(200);
    expect(await canvasViewportTransform(page), `畫布 viewport @${viewport.width}px`).toEqual(
      baseline,
    );
  }
});
