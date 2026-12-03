/**
 * Canvas drag / pan benchmark on a fixed heavy sample.
 *
 * Sample: 65 React Flow nodes, 63 edges, 56 TipTap editors, 4 figure groups,
 * 6 images and 6 scenario frames at fit view. Seeds one work through the public
 * API (the same payload the app saves), then measures:
 *
 *   - a 40-move drag of one operation node,
 *   - a 40-move Ctrl+drag pan.
 *
 * Each gesture records requestAnimationFrame intervals and reports p50, p95,
 * max and the number of frames above 16.7 / 33 / 50 ms. The acceptance gate is
 * drag p95 <= 33 ms and no frame above 100 ms in either gesture.
 *
 * One short drag and one short Ctrl pan run first as a discarded warm-up so
 * font loading, first paint and first layout are not part of the samples.
 *
 * This spec is not collected by the default `frontend/e2e` config; run it with
 * `pnpm --filter uavshield-frontend exec playwright test -c perf/playwright.config.ts`.
 */
import fs from "node:fs/promises";
import path from "node:path";

import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

import { canvasViewportTransform } from "../../e2e/workspace-helpers";

const WORKSPACE = path.resolve(import.meta.dirname, "../..");
const OUTPUT_DIR = path.join(WORKSPACE, "test-results", "perf-canvas");
const PROJECTS_DIR = path.join(WORKSPACE, "test-results", "perf-projects");

const PNG_BYTES = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=",
  "base64",
);

const TEST_ITEM = {
  test_item_id: "6.1.1",
  name: "機體盤查",
  targets: ["UAV"],
  purpose: "確認機體外觀與隨附文件",
  method: "目視檢查與文件核對",
  criteria: ["外觀無損傷"],
  criteria_logic: "AND",
};

const EXPECTED_SAMPLE = {
  nodes: 65,
  edges: 63,
  editors: 56,
  figureGroups: 4,
  images: 6,
  scenarioFrames: 6,
};

type CatalogField = {
  id: string;
  display_name: string;
  field_type: string;
  photo_slots?: Array<{ id: string; display_name: string; requirement: string }>;
};
type CatalogGroup = {
  id: string;
  display_name: string;
  fields?: CatalogField[];
};

async function seedCatalog(request: APIRequestContext): Promise<void> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const current = await request.get("/api/project-information/catalog");
    expect(current.ok()).toBeTruthy();
    const existing = (await current.json()) as { groups: CatalogGroup[] };
    if (existing.groups.some((group) => group.id === "e2e.perf.general")) {
      return;
    }
    const groups = [...existing.groups];
    const photoFieldIds = new Set<string>();
    for (const group of groups) {
      for (const field of group.fields ?? []) {
        if (["uav.photos", "gcs.photos", "environment.photos"].includes(field.id)) {
          photoFieldIds.add(field.id);
        }
      }
    }
    groups.push({
      id: "e2e.perf.general",
      display_name: "效能樣本一般",
      fields: [{ id: "e2e.perf.client", display_name: "委託單位", field_type: "single_line_text" }],
    });
    if (photoFieldIds.size < 3) {
      groups.push({
        id: "e2e.perf.photos",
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
        ],
      });
    }
    const response = await request.put("/api/project-information/catalog", { data: { groups } });
    if (response.ok()) {
      return;
    }
    if (attempt === 4) {
      throw new Error(`seedCatalog failed ${response.status()}: ${await response.text()}`);
    }
  }
}

async function seedActiveStandard(request: APIRequestContext): Promise<string> {
  const created = await request.post("/api/standards");
  expect(created.ok()).toBeTruthy();
  const draft = (await created.json()) as { standard_version_id: string };
  const updated = await request.put(`/api/standards/${draft.standard_version_id}`, {
    data: {
      name: "效能樣本規範",
      standard_id: "e2e-perf-canvas",
      version: "1.0",
      release_date: "2026-01-15",
      doc_moda_no: "數位韌性字第1155000517號",
      doc_motc_no: "交航字第11500099111號",
      chapters: [{ chapter_id: "6", name: "無人機系統", test_items: [TEST_ITEM] }],
    },
  });
  expect(updated.ok()).toBeTruthy();
  const activated = await request.post(`/api/standards/${draft.standard_version_id}/activate`);
  expect(activated.ok()).toBeTruthy();
  return draft.standard_version_id;
}

async function createProject(
  request: APIRequestContext,
  standardVersionId: string,
): Promise<string> {
  await fs.mkdir(PROJECTS_DIR, { recursive: true });
  const created = await request.post("/api/projects", {
    data: {
      name: `效能樣本-${Date.now()}`,
      parent_path: PROJECTS_DIR,
      standard_version_id: standardVersionId,
      chapter_ids: ["6"],
      values: {},
    },
  });
  if (!created.ok()) {
    throw new Error(`create project failed ${created.status()}: ${await created.text()}`);
  }
  const body = (await created.json()) as { path: string };
  const opened = await request.post("/api/projects/open", { data: { path: body.path } });
  if (!opened.ok()) {
    throw new Error(`open project failed ${opened.status()}: ${await opened.text()}`);
  }
  return body.path;
}

async function uploadPhoto(request: APIRequestContext, projectPath: string): Promise<string> {
  const response = await request.post("/api/inspection-work/materials/upload", {
    multipart: {
      path: projectPath,
      test_item_id: "6.1.1",
      target: "UAV",
      file: { name: "perf.png", mimeType: "image/png", buffer: PNG_BYTES },
    },
  });
  expect(
    response.ok(),
    `upload failed: ${response.status()} ${await response.text()}`,
  ).toBeTruthy();
  const record = (await response.json()) as { material_id: string };
  return record.material_id;
}

type Group = {
  group_id: string;
  layout: "single" | "double";
  caption: string;
  usages: Array<{ usage_id: string; material_id: string }>;
};

/** The fixed sample: 6 scenarios, 4 figure groups, 6 images, one 4-option decision. */
function buildHeavyWork(materialId: string): { common_steps: unknown[]; scenarios: unknown[] } {
  const group = (id: string, layout: "single" | "double", usages: number): Group => ({
    group_id: id,
    layout,
    caption: `圖組 ${id}`,
    usages: Array.from({ length: usages }, (_, index) => ({
      usage_id: `${id}-usage-${index}`,
      material_id: materialId,
    })),
  });

  const commonSteps = [0, 1, 2].map((index) => ({
    node_id: `c${index}`,
    kind: "operation",
    text: `共用步驟 ${index + 1}：確認機體外觀、序號與標示，並記錄量測結果。`,
    figure_groups: index === 2 ? [group("g-common", "double", 2)] : [],
  }));

  const operation = (id: string, text: string, figures: Group[] = []) => ({
    node_id: id,
    kind: "operation",
    text,
    figure_groups: figures,
  });
  const result = (id: string, type: "pass" | "fail" | "not_applicable") => ({
    node_id: id,
    kind: "result",
    result_type: type,
    text:
      type === "pass"
        ? "檢查結果符合規範。"
        : type === "fail"
          ? "檢查結果不符合規範。"
          : "本項不適用於此機型。",
  });

  const scenarios: unknown[] = [];

  {
    const nodes: unknown[] = [operation("s1-entry", "開始執行第一情境的量測與記錄作業。")];
    const options = [1, 2, 3, 4].map((index) => ({
      option_id: `s1-opt${index}`,
      text: `路徑 ${index}`,
    }));
    nodes.push({
      node_id: "s1-decision",
      kind: "decision",
      question: "量測結果是否落在容許範圍內？",
      options,
    });
    const connections: unknown[] = [
      {
        connection_id: "s1-link-entry",
        source_node_id: "s1-entry",
        target_node_id: "s1-decision",
      },
    ];
    for (let index = 1; index <= 4; index += 1) {
      nodes.push(
        operation(
          `s1-op${index}`,
          `依選項 ${index} 執行後續處置：拆解、清潔、複測並記錄所有觀察結果。`,
          index === 1
            ? [group("g-s1-op1", "single", 1)]
            : index === 2
              ? [group("g-s1-op2", "double", 2)]
              : [],
        ),
      );
      connections.push({
        connection_id: `s1-link-opt${index}`,
        source_node_id: "s1-decision",
        target_node_id: `s1-op${index}`,
        source_option_id: `s1-opt${index}`,
      });
    }
    const resultTypes = ["pass", "fail", "not_applicable"] as const;
    resultTypes.forEach((type, index) => {
      nodes.push(result(`s1-result${index + 1}`, type));
      connections.push({
        connection_id: `s1-link-result${index + 1}`,
        source_node_id: `s1-op${index + 1}`,
        target_node_id: `s1-result${index + 1}`,
      });
    });
    scenarios.push({
      scenario_id: "scenario-1",
      name: "外觀與文件複查",
      nodes,
      connections,
      answers: { "s1-decision": "s1-opt1" },
    });
  }

  for (let s = 2; s <= 6; s += 1) {
    const nodes: unknown[] = [];
    const connections: unknown[] = [];
    for (let index = 1; index <= 8; index += 1) {
      nodes.push(
        operation(
          `s${s}-op${index}`,
          `情境 ${s} 第 ${index} 步：依程序執行檢查、比對紀錄並填寫觀察結果。`,
          s === 2 && index === 1 ? [group(`g-s${s}-op1`, "single", 1)] : [],
        ),
      );
      if (index > 1) {
        connections.push({
          connection_id: `s${s}-link-${index}`,
          source_node_id: `s${s}-op${index - 1}`,
          target_node_id: `s${s}-op${index}`,
        });
      }
    }
    nodes.push(result(`s${s}-result`, s === 5 ? "fail" : "pass"));
    connections.push({
      connection_id: `s${s}-link-result`,
      source_node_id: `s${s}-op8`,
      target_node_id: `s${s}-result`,
    });
    scenarios.push({ scenario_id: `scenario-${s}`, name: `情境 ${s}`, nodes, connections });
  }

  return { common_steps: commonSteps, scenarios };
}

async function saveWork(request: APIRequestContext, projectPath: string): Promise<void> {
  const materialId = await uploadPhoto(request, projectPath);
  const work = buildHeavyWork(materialId);
  const response = await request.put("/api/inspection-work/work", {
    data: {
      path: projectPath,
      test_item_id: "6.1.1",
      target: "UAV",
      expected_revision: 0,
      note: "",
      common_steps: work.common_steps,
      scenarios: work.scenarios,
    },
  });
  expect(
    response.ok(),
    `save work failed: ${response.status()} ${await response.text()}`,
  ).toBeTruthy();
}

async function gotoWorkspace(page: Page, projectPath: string): Promise<void> {
  await page.goto(`/projects/workspace?path=${encodeURIComponent(projectPath)}`);
  await expect(page.getByRole("heading", { name: "專案總覽" })).toBeVisible();
}

async function openHeavyWork(page: Page): Promise<void> {
  await page
    .getByRole("navigation", { name: "專案主導覽" })
    .getByRole("button", { name: "檢測作業", exact: true })
    .click();
  const inspectionNav = page.getByRole("navigation", { name: "章節與測項導覽" });
  const itemButton = inspectionNav.getByRole("button", { name: /機體盤查/ });
  if (!(await itemButton.isVisible().catch(() => false))) {
    await inspectionNav.getByRole("button", { name: "6 無人機系統" }).click();
  }
  await itemButton.click();
  await expect(page.getByRole("heading", { name: /測項 6\.1\.1 機體盤查・UAV/ })).toBeVisible();
}

async function fitCanvas(page: Page): Promise<void> {
  await page
    .getByRole("toolbar", { name: "畫布工具列" })
    .getByRole("button", { name: "顯示全部" })
    .click();
  await page.waitForTimeout(300);
}

async function sampleDom(page: Page): Promise<Record<string, number>> {
  return page.evaluate(() => ({
    nodes: document.querySelectorAll(".react-flow__node").length,
    edges: document.querySelectorAll(".react-flow__edge").length,
    editors: document.querySelectorAll(".ProseMirror").length,
    figureGroups: document.querySelectorAll(".inspection-figure").length,
    images: document.querySelectorAll(".react-flow img, .react-flow svg.inspection-figure__image")
      .length,
    scenarioFrames: document.querySelectorAll(".inspection-canvas-scenario").length,
  }));
}

async function installFrameRecorder(page: Page): Promise<void> {
  await page.evaluate(() => {
    const state = window as unknown as { __frames: number[]; __recording: boolean };
    state.__frames = [];
    state.__recording = true;
    let last = 0;
    const tick = (time: number) => {
      if (!state.__recording) return;
      if (last !== 0) state.__frames.push(time - last);
      last = time;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

async function stopFrameRecorder(page: Page): Promise<number[]> {
  return page.evaluate(() => {
    const state = window as unknown as { __frames: number[]; __recording: boolean };
    state.__recording = false;
    return state.__frames;
  });
}

async function nodeSurfacePoint(page: Page, box: { x: number; y: number }) {
  const zoom = (await canvasViewportTransform(page)).zoom;
  const inset = Math.max(1, Math.min(6, 4 * zoom));
  return { x: box.x + inset, y: box.y + inset };
}

async function emptyCanvasPoint(page: Page) {
  const pane = await page.locator(".react-flow__pane").boundingBox();
  if (pane === null) throw new Error("no pane");
  const candidates: Array<[number, number]> = [
    [40, 40],
    [pane.width - 80, 60],
    [40, pane.height - 80],
    [pane.width - 80, pane.height - 80],
    [pane.width / 2, pane.height - 40],
    [pane.width - 40, pane.height / 2],
  ];
  for (const [dx, dy] of candidates) {
    const point = { x: pane.x + dx, y: pane.y + dy };
    const empty = await page.evaluate((candidate) => {
      const element = document.elementFromPoint(candidate.x, candidate.y);
      return (
        element !== null &&
        element.closest(".react-flow__node") === null &&
        element.closest(".react-flow__panel") === null &&
        element.closest(".ant-") === null
      );
    }, point);
    if (empty) return point;
  }
  throw new Error("no empty canvas point");
}

async function dragOperationNode(page: Page, moves: number, roundTrip = false): Promise<void> {
  const nodeId = await page.evaluate(() => {
    const canvas = document.querySelector(".react-flow");
    if (canvas === null) return null;
    const viewport = canvas.getBoundingClientRect();
    const candidates = [...document.querySelectorAll(".react-flow__node-operation")];
    let fallback: string | null = null;
    for (const candidate of candidates) {
      const box = candidate.getBoundingClientRect();
      if (box.width === 0 || box.height === 0) continue;
      const inside =
        box.left >= viewport.left &&
        box.right <= viewport.right &&
        box.top >= viewport.top &&
        box.bottom <= viewport.bottom;
      if (inside) return candidate.getAttribute("data-id");
      if (fallback === null) {
        const cx = box.left + box.width / 2;
        const cy = box.top + box.height / 2;
        if (
          cx > viewport.left &&
          cx < viewport.right &&
          cy > viewport.top &&
          cy < viewport.bottom
        ) {
          fallback = candidate.getAttribute("data-id");
        }
      }
    }
    return fallback;
  });
  if (nodeId === null) throw new Error("no visible operation node");
  const box = await page.locator(`.react-flow__node[data-id="${nodeId}"]`).boundingBox();
  if (box === null) throw new Error("no node box");
  const point = await nodeSurfacePoint(page, box);
  await page.mouse.move(point.x, point.y);
  await page.mouse.down();
  const steps: number[] = [];
  for (let step = 1; step <= moves; step += 1) steps.push(step);
  if (roundTrip) {
    for (let step = moves - 1; step >= 0; step -= 1) steps.push(step);
  }
  for (const step of steps) {
    await page.mouse.move(point.x + step * 3, point.y + step * 1.5);
    await page.waitForTimeout(12);
  }
  // Let the last move paint before the recorder stops; releasing is measured
  // separately because it commits the position and saves.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );
}

async function dragOperationNodeMoves(page: Page): Promise<void> {
  await dragOperationNode(page, 40);
}

async function releaseDrag(page: Page): Promise<void> {
  // Register the listener before releasing: the drop schedules one autosave,
  // and its response triggers a heavy re-render. Waiting for it here keeps
  // that commit out of the next measured window (a local save can finish
  // before this listener is attached, so the response wait is set up first).
  const savedResponse = page.waitForResponse(
    (response) =>
      response.request().method() === "PUT" && response.url().includes("/api/inspection-work/work"),
    { timeout: 30_000 },
  );
  await page.mouse.up();
  const response = await savedResponse;
  expect(response.ok(), `drag save failed: HTTP ${response.status()}`).toBeTruthy();
  await expect(
    page.locator(".inspection-work-header").getByText("已儲存", { exact: true }),
  ).toBeVisible();
  // Two frames after the save state settles: the re-render and any layout it
  // caused have painted before the next recorder starts.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );
  await page.waitForTimeout(150);
}

async function ctrlPanMoves(page: Page, moves: number, roundTrip = false): Promise<void> {
  const point = await emptyCanvasPoint(page);
  await page.keyboard.down("Control");
  await page.waitForTimeout(60);
  await page.mouse.move(point.x, point.y);
  await page.mouse.down();
  const steps: number[] = [];
  for (let step = 1; step <= moves; step += 1) steps.push(step);
  if (roundTrip) {
    for (let step = moves - 1; step >= 0; step -= 1) steps.push(step);
  }
  for (const step of steps) {
    await page.mouse.move(point.x + step * 4, point.y + step * 2);
    await page.waitForTimeout(12);
  }
  await page.mouse.up();
  await page.keyboard.up("Control");
  await page.waitForTimeout(150);
}

async function ctrlPan(page: Page): Promise<void> {
  await ctrlPanMoves(page, 40);
}

/**
 * Warm-up pass whose samples are discarded. The first gesture in a fresh
 * browser pays for font loading, first paint and first layout, which can show
 * up as a single ~200 ms frame and fail the max-frame budget. A short drag and
 * a short Ctrl pan flush those costs before the measured gestures start. Both
 * warm-up gestures return to where they began, so the sample and the saved
 * work are left untouched for the measured gestures.
 */
async function warmUpCanvas(page: Page): Promise<void> {
  await page.evaluate(() => document.fonts.ready.then(() => true));
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );
  await dragOperationNode(page, 8, true);
  await page.mouse.up();
  await page.waitForTimeout(150);
  await ctrlPanMoves(page, 8, true);
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[index] ?? 0;
}

type FrameSummary = {
  count: number;
  p50: number;
  p95: number;
  max: number;
  over16_7: number;
  over33: number;
  over50: number;
};

function summarize(frames: number[]): FrameSummary {
  const usable = frames.filter((value) => value > 0 && value < 5000);
  return {
    count: usable.length,
    p50: Number(percentile(usable, 50).toFixed(2)),
    p95: Number(percentile(usable, 95).toFixed(2)),
    max: Number((usable.length === 0 ? 0 : Math.max(...usable)).toFixed(2)),
    over16_7: usable.filter((value) => value > 16.7).length,
    over33: usable.filter((value) => value > 33).length,
    over50: usable.filter((value) => value > 50).length,
  };
}

async function measure(page: Page, gesture: () => Promise<void>): Promise<FrameSummary> {
  await installFrameRecorder(page);
  await gesture();
  return summarize(await stopFrameRecorder(page));
}

test("heavy canvas drag and pan stay within the frame budget", async ({ page, request }) => {
  test.setTimeout(900_000);
  await page.setViewportSize({ width: 1600, height: 1000 });

  await seedCatalog(request);
  const standardVersionId = await seedActiveStandard(request);
  const projectPath = await createProject(request, standardVersionId);
  await saveWork(request, projectPath);

  await gotoWorkspace(page, projectPath);
  await openHeavyWork(page);
  await expect(page.locator(".react-flow__node-operation")).toHaveCount(45, { timeout: 30_000 });
  await fitCanvas(page);

  const dom = await sampleDom(page);
  expect(dom).toEqual(EXPECTED_SAMPLE);

  await warmUpCanvas(page);

  const drag = await measure(page, () => dragOperationNodeMoves(page));
  const dropCommit = await measure(page, () => releaseDrag(page));
  const pan = await measure(page, () => ctrlPan(page));

  const result = {
    date: new Date().toISOString(),
    sample: dom,
    drag,
    dropCommit,
    pan,
  };
  await fs.mkdir(OUTPUT_DIR, { recursive: true });
  const file = path.join(OUTPUT_DIR, `canvas-${Date.now()}.json`);
  await fs.writeFile(file, JSON.stringify(result, null, 2));
  console.log("CANVAS_PERF_RESULT_START");
  console.log(JSON.stringify(result, null, 2));
  console.log("CANVAS_PERF_RESULT_END");
  console.log(`saved: ${file}`);

  expect(drag.p95, "drag p95 (ms)").toBeLessThanOrEqual(33);
  expect(drag.max, "drag max frame (ms)").toBeLessThanOrEqual(100);
  expect(pan.max, "pan max frame (ms)").toBeLessThanOrEqual(100);
});
