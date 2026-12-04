/**
 * Shared canvas gesture and frame-sampling primitives for the perf benchmarks.
 *
 * `canvas-drag-pan.perf.spec.ts` owns the acceptance gate and the fixed 65-node
 * sample; `canvas-image-load.perf.spec.ts` reuses the same gestures, frame
 * recorder, canvas navigation and summariser so both benchmarks measure the
 * same interaction. Nothing here touches production code: the helpers only
 * drive the public UI and read requestAnimationFrame intervals.
 */
import { expect, type Page } from "@playwright/test";

import { canvasViewportTransform } from "../e2e/workspace-helpers";

export async function openHeavyWork(page: Page): Promise<void> {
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

export async function fitCanvas(page: Page): Promise<void> {
  await page
    .getByRole("toolbar", { name: "畫布工具列" })
    .getByRole("button", { name: "顯示全部" })
    .click();
  await page.waitForTimeout(300);
}

export async function sampleDom(page: Page): Promise<Record<string, number>> {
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

export async function installFrameRecorder(page: Page): Promise<void> {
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

export async function stopFrameRecorder(page: Page): Promise<number[]> {
  return page.evaluate(() => {
    const state = window as unknown as { __frames: number[]; __recording: boolean };
    state.__recording = false;
    return state.__frames;
  });
}

export async function nodeSurfacePoint(page: Page, box: { x: number; y: number }) {
  const zoom = (await canvasViewportTransform(page)).zoom;
  const inset = Math.max(1, Math.min(6, 4 * zoom));
  return { x: box.x + inset, y: box.y + inset };
}

export async function emptyCanvasPoint(page: Page) {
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

export async function dragOperationNode(
  page: Page,
  moves: number,
  roundTrip = false,
): Promise<void> {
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

export async function dragOperationNodeMoves(page: Page): Promise<void> {
  await dragOperationNode(page, 40);
}

export async function releaseDrag(page: Page): Promise<void> {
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

export async function ctrlPanMoves(page: Page, moves: number, roundTrip = false): Promise<void> {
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

export async function ctrlPan(page: Page): Promise<void> {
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
export async function warmUpCanvas(page: Page): Promise<void> {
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

export function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[index] ?? 0;
}

export type FrameSummary = {
  count: number;
  p50: number;
  p95: number;
  max: number;
  over16_7: number;
  over33: number;
  over50: number;
};

export function summarize(frames: number[]): FrameSummary {
  const usable = frames.filter((value) => value > 0);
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

export async function measure(page: Page, gesture: () => Promise<void>): Promise<FrameSummary> {
  await installFrameRecorder(page);
  await gesture();
  return summarize(await stopFrameRecorder(page));
}
