import fs from "node:fs/promises";
import path from "node:path";

import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

import { MATERIAL_PANEL_WIDTH_DEFAULT } from "../src/pages/materialPanelWidth";
import { createProject, gotoWorkspace, seedActiveStandard, seedCatalog } from "./seed-helpers";

/**
 * 票 05：右側面板即時拖曳效能。
 *
 * 以 60 個操作節點加 1 個結果節點的正式作業，在寬版三欄配置上逐動畫影格
 * 量測面板左緣相對指標的位置，以及相鄰影格的時間間隔。拖曳途中就要跟隨，
 * 不能只比較放開後的終值。放開後提交的寬度須持久化，重新載入與重設也沿用
 * 同一份「素材／其他／欄位」共享值。
 *
 * 一般版的覆蓋面板只在寬版渲染寬度把手，因此拖曳量測只適用於寬版；一般版
 * 改為驗證同一個保存寬度、面板寬度與工具列預留空間在重新載入與重設後仍正確。
 */

const parentRoot = path.resolve("test-results/e2e-panel-resize");

type DragSample = { time: number; pointerX: number; panelLeft: number; gap: number };

type DragMeasurement = {
  samples: number;
  p95Gap: number;
  maxGap: number;
  p95Frame: number;
  maxFrame: number;
};

test.afterAll(async () => {
  await fs.rm(parentRoot, { recursive: true, force: true });
  // 本檔的 seedCatalog 會補照片組，結束後讓共用目錄回到預設。
  await fs.rm(path.resolve("test-results/e2e-shared-data/project-information/catalog.json"), {
    force: true,
  });
});

async function seedHeavyWork(request: APIRequestContext, projectPath: string): Promise<void> {
  const operationCount = 60;
  const nodes = Array.from({ length: operationCount }, (_, index) => ({
    node_id: `resize-op-${index + 1}`,
    kind: "operation",
    text: `面板拖曳效能樣本步驟 ${index + 1}：執行檢查並記錄結果。`,
    figure_groups: [],
  }));
  nodes.push({
    node_id: "resize-result",
    kind: "result",
    text: "檢查結果符合規範。",
    result_type: "pass",
    figure_groups: [],
  } as (typeof nodes)[number]);
  const connections = Array.from({ length: operationCount }, (_, index) => ({
    connection_id: `resize-link-${index + 1}`,
    source_node_id: `resize-op-${index + 1}`,
    target_node_id: index === operationCount - 1 ? "resize-result" : `resize-op-${index + 2}`,
  }));
  const response = await request.put("/api/inspection-work/work", {
    data: {
      path: projectPath,
      test_item_id: "6.1.1",
      target: "UAV",
      expected_revision: 0,
      note: "",
      common_steps: [],
      scenarios: [
        {
          scenario_id: "resize-scenario",
          name: "面板拖曳效能情境",
          nodes,
          connections,
        },
      ],
    },
  });
  expect(
    response.ok(),
    `heavy work seed failed: ${response.status()} ${await response.text()}`,
  ).toBe(true);
}

async function seedProject(
  request: APIRequestContext,
  suffix: string,
  projectName: string,
): Promise<string> {
  await seedCatalog(request, {
    groupId: `e2e.panelresize.${suffix}.general`,
    groupName: `E2E 面板拖曳一般 ${suffix}`,
    fieldId: `e2e.panelresize.${suffix}.client`,
    fieldName: "E2E 面板拖曳委託單位",
    photoGroupId: `e2e.panelresize.${suffix}.photos`,
    requiredPhotoGroups: 3,
  });
  const standardVersionId = await seedActiveStandard(
    request,
    `e2e-panel-resize-${suffix}-${Date.now()}`,
    "E2E 面板拖曳規範",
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
  return createProject(request, standardVersionId, path.join(parentRoot, "projects"), projectName);
}

async function openItem(page: Page): Promise<void> {
  const inspectionNav = page.getByRole("navigation", { name: "章節與測項導覽" });
  await inspectionNav.getByRole("button", { name: "6 無人機系統" }).click();
  await inspectionNav.getByRole("button", { name: /機體盤查/ }).click();
  await expect(page.getByRole("heading", { name: "測項 6.1.1 機體盤查・UAV" })).toBeVisible();
}

async function switchToInspectionWork(page: Page): Promise<void> {
  await page
    .getByRole("navigation", { name: "專案主導覽" })
    .getByRole("button", { name: "檢測作業", exact: true })
    .click();
}

async function waitForHeavyCanvas(page: Page): Promise<void> {
  await expect(page.locator(".react-flow__node-operation")).toHaveCount(60, { timeout: 30_000 });
  await page.evaluate(() => document.fonts.ready.then(() => true));
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );
}

async function startFrameSampling(page: Page, initialPointerX: number): Promise<void> {
  await page.evaluate((initial) => {
    const panel = document.querySelector<HTMLElement>(".material-panel");
    if (panel === null) throw new Error("素材面板不存在");
    const state = {
      running: true,
      lastPointerX: initial,
      baselineOffset: panel.getBoundingClientRect().left - initial,
      samples: [] as DragSample[],
    };
    (window as unknown as { __panelResizeSamples: typeof state }).__panelResizeSamples = state;
    document.addEventListener(
      "pointermove",
      (event) => {
        state.lastPointerX = event.clientX;
      },
      true,
    );
    const sample = (time: number) => {
      if (!state.running) return;
      const panelLeft = panel.getBoundingClientRect().left;
      const gap = Math.abs(panelLeft - state.lastPointerX - state.baselineOffset);
      state.samples.push({ time, pointerX: state.lastPointerX, panelLeft, gap });
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  }, initialPointerX);
}

async function stopFrameSampling(page: Page): Promise<DragSample[]> {
  return page.evaluate(() => {
    const state = (
      window as unknown as { __panelResizeSamples: { running: boolean; samples: DragSample[] } }
    ).__panelResizeSamples;
    state.running = false;
    return state.samples;
  });
}

function percentile(values: number[], ratio: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * ratio))] ?? 0;
}

async function dragPanelAndMeasure(page: Page): Promise<DragMeasurement> {
  const handle = page.getByRole("separator", { name: "調整素材面板寬度" });
  const handleBox = await handle.boundingBox();
  expect(handleBox, "面板寬度把手").not.toBeNull();
  const startX = (handleBox?.x ?? 0) + (handleBox?.width ?? 0) / 2;
  const pointerY = (handleBox?.y ?? 0) + (handleBox?.height ?? 0) / 2;

  await page.mouse.move(startX, pointerY);
  await startFrameSampling(page, startX);

  await page.mouse.down();
  const travel = 180;
  const steps = 36;
  for (let index = 1; index <= steps; index += 1) {
    await page.mouse.move(startX - (travel * index) / steps, pointerY);
    await page.waitForTimeout(4);
  }
  await page.mouse.up();
  await page.waitForTimeout(80);

  const samples = await stopFrameSampling(page);
  const moving = samples.filter((sample, index) => index > 1 && sample.pointerX < startX - 1);
  expect(moving.length, "拖曳期間的逐幀樣本數").toBeGreaterThan(10);

  const gaps = moving.map((sample) => sample.gap);
  const intervals = moving
    .slice(1)
    .map((sample, index) => sample.time - (moving[index]?.time ?? sample.time));
  const measurement = {
    samples: moving.length,
    p95Gap: percentile(gaps, 0.95),
    maxGap: percentile(gaps, 1),
    p95Frame: percentile(intervals, 0.95),
    maxFrame: percentile(intervals, 1),
  };
  console.log(
    `PANEL_RESIZE samples=${measurement.samples} p95_gap_px=${measurement.p95Gap.toFixed(2)} ` +
      `max_gap_px=${measurement.maxGap.toFixed(2)} p95_frame_ms=${measurement.p95Frame.toFixed(2)} ` +
      `max_frame_ms=${measurement.maxFrame.toFixed(2)}`,
  );
  return measurement;
}

async function panelBox(page: Page) {
  const box = await page.locator(".material-panel").boundingBox();
  expect(box, "素材面板").not.toBeNull();
  return box;
}

async function expectPanelReservedToolbar(page: Page): Promise<void> {
  const panel = await panelBox(page);
  const toolbar = await page.locator(".inspection-canvas-toolbar").boundingBox();
  expect(toolbar, "畫布工具列").not.toBeNull();
  expect(
    (toolbar?.x ?? 0) + (toolbar?.width ?? 0),
    `工具列不得被覆蓋面板遮住（面板左緣 ${panel?.x}）`,
  ).toBeLessThanOrEqual((panel?.x ?? 0) + 1);
}

test("寬版三欄拖曳期間面板逐幀跟隨指標，放開後保存寬度並可重新載入與重設", async ({
  page,
  request,
}) => {
  test.setTimeout(180_000);
  const projectPath = await seedProject(request, "wide", "面板拖曳效能專案");
  await seedHeavyWork(request, projectPath);

  await page.setViewportSize({ width: 1600, height: 900 });
  await page.addInitScript(() => {
    if (localStorage.getItem("uavshield.material-panel-width") === null) {
      localStorage.setItem("uavshield.material-panel-width", "360");
    }
  });
  await gotoWorkspace(page, projectPath);
  await switchToInspectionWork(page);
  await openItem(page);
  await waitForHeavyCanvas(page);

  const layout = page.locator(".workbench-layout-a");
  await expect(layout).toHaveCSS("--material-panel-width", "360px");
  const canvasBeforeDrag = await page.locator(".inspection-canvas-shell").boundingBox();

  const measurement = await dragPanelAndMeasure(page);
  expect(measurement.p95Gap, "拖曳期間面板左緣相對指標的 p95 落差").toBeLessThanOrEqual(16);
  expect(measurement.p95Frame, "拖曳期間的 p95 畫面更新間隔").toBeLessThanOrEqual(33);

  // 放開後提交最終寬度：360 + 180 = 540。
  const committed = await panelBox(page);
  expect(committed?.width ?? 0).toBeGreaterThanOrEqual(538);
  expect(committed?.width ?? 0).toBeLessThanOrEqual(542);
  // 寬版三欄：面板變寬時中央畫布欄同步縮窄。
  const canvasAfterDrag = await page.locator(".inspection-canvas-shell").boundingBox();
  const canvasShrink = (canvasBeforeDrag?.width ?? 0) - (canvasAfterDrag?.width ?? 0);
  expect(canvasShrink, "寬版中央畫布隨面板變寬而縮窄").toBeGreaterThanOrEqual(176);
  expect(canvasShrink, "寬版中央畫布隨面板變寬而縮窄").toBeLessThanOrEqual(184);
  await expect(layout).toHaveCSS(
    "--material-panel-width",
    `${Math.round(committed?.width ?? 0)}px`,
  );
  const storedAfterDrag = await page.evaluate(() =>
    localStorage.getItem("uavshield.material-panel-width"),
  );
  expect(Number.parseInt(storedAfterDrag ?? "", 10)).toBe(Math.round(committed?.width ?? 0));

  // 三顆頁籤共用同一個寬度：切換頁籤不會改變保存值或面板寬度。
  const aside = page.getByRole("complementary", { name: "素材與作業面板" });
  for (const tab of ["其他", "欄位", "素材"]) {
    await aside.getByRole("tab", { name: tab }).click();
    await expect
      .poll(async () => (await panelBox(page))?.width ?? 0)
      .toBe(Math.round(committed?.width ?? 0));
    expect(await page.evaluate(() => localStorage.getItem("uavshield.material-panel-width"))).toBe(
      String(Math.round(committed?.width ?? 0)),
    );
  }

  // 重新載入後沿用同一份寬度。
  await page.reload();
  await expect(page.getByRole("heading", { name: "專案總覽" })).toBeVisible();
  await switchToInspectionWork(page);
  const restoredLayout = page.locator(".workbench-layout-a");
  await expect(restoredLayout).toHaveCSS(
    "--material-panel-width",
    `${Math.round(committed?.width ?? 0)}px`,
  );
  const restored = await panelBox(page);
  expect(Math.round(restored?.width ?? 0)).toBe(Math.round(committed?.width ?? 0));

  // 雙擊把手重設：立即回到預設寬度並完成持久化。
  await openItem(page);
  const handle = page.getByRole("separator", { name: "調整素材面板寬度" });
  await expect(handle).toBeVisible();
  await handle.dblclick();
  await expect
    .poll(async () => (await panelBox(page))?.width ?? 0)
    .toBe(MATERIAL_PANEL_WIDTH_DEFAULT);
  expect(await page.evaluate(() => localStorage.getItem("uavshield.material-panel-width"))).toBe(
    String(MATERIAL_PANEL_WIDTH_DEFAULT),
  );
});

test("一般版覆蓋面板沿用同一個保存寬度與工具列預留空間", async ({ page, request }) => {
  test.setTimeout(180_000);
  const projectPath = await seedProject(request, "standard", "面板覆蓋寬度專案");

  await page.setViewportSize({ width: 1600, height: 900 });
  await page.addInitScript(() => {
    if (localStorage.getItem("uavshield.material-panel-width") === null) {
      localStorage.setItem("uavshield.material-panel-width", "360");
    }
  });
  await gotoWorkspace(page, projectPath);
  await switchToInspectionWork(page);
  await openItem(page);

  // 先在寬版把寬度拖到約 480 並保存；一般版沒有把手，不能另外拖曳。
  const handle = page.getByRole("separator", { name: "調整素材面板寬度" });
  const handleBox = await handle.boundingBox();
  expect(handleBox, "寬版面板寬度把手").not.toBeNull();
  const startX = (handleBox?.x ?? 0) + (handleBox?.width ?? 0) / 2;
  const pointerY = (handleBox?.y ?? 0) + (handleBox?.height ?? 0) / 2;
  await page.mouse.move(startX, pointerY);
  await page.mouse.down();
  await page.mouse.move(1120, pointerY, { steps: 12 });
  await page.mouse.up();
  await expect.poll(async () => (await panelBox(page))?.width ?? 0).toBe(480);
  expect(await page.evaluate(() => localStorage.getItem("uavshield.material-panel-width"))).toBe(
    "480",
  );

  // 一般版（901–1320px）：右欄是覆蓋在固定畫布上的絕對定位面板，
  // 元件不渲染把手，因此不適用拖曳量測；只驗證共享寬度與工具列預留。
  await page.setViewportSize({ width: 1200, height: 800 });
  await expect(page.getByRole("separator", { name: "調整素材面板寬度" })).toHaveCount(0);
  await expect.poll(async () => (await panelBox(page))?.width ?? 0).toBe(480);
  await expect(page.locator(".workbench-layout-a")).toHaveCSS("--material-panel-width", "480px");
  await expectPanelReservedToolbar(page);

  // 重新載入後仍是一般版覆蓋面板，保存寬度與工具列預留空間不變。
  await page.reload();
  await expect(page.getByRole("heading", { name: "專案總覽" })).toBeVisible();
  await switchToInspectionWork(page);
  await openItem(page);
  expect(await page.evaluate(() => localStorage.getItem("uavshield.material-panel-width"))).toBe(
    "480",
  );
  await expect.poll(async () => (await panelBox(page))?.width ?? 0).toBe(480);
  await expect(page.locator(".workbench-layout-a")).toHaveCSS("--material-panel-width", "480px");
  await expectPanelReservedToolbar(page);

  // 回到寬版重設，再切回一般版確認重設值同樣被覆蓋面板沿用。
  await page.setViewportSize({ width: 1600, height: 900 });
  const wideHandle = page.getByRole("separator", { name: "調整素材面板寬度" });
  await expect(wideHandle).toBeVisible();
  await wideHandle.dblclick();
  await expect
    .poll(async () => (await panelBox(page))?.width ?? 0)
    .toBe(MATERIAL_PANEL_WIDTH_DEFAULT);
  await page.setViewportSize({ width: 1200, height: 800 });
  await expect
    .poll(async () => (await panelBox(page))?.width ?? 0)
    .toBe(MATERIAL_PANEL_WIDTH_DEFAULT);
  await expect(page.locator(".workbench-layout-a")).toHaveCSS(
    "--material-panel-width",
    `${MATERIAL_PANEL_WIDTH_DEFAULT}px`,
  );
  await expectPanelReservedToolbar(page);
});
