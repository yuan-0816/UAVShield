/**
 * Canvas image-load benchmark with a realistic photo sample.
 *
 * The same spec runs two samples selected by `PERF_IMAGE_MODE`:
 *
 *   real  - 20 distinct 4000x3000 JPEGs (~2-5 MB, quality 85) generated at
 *           measure time into `frontend/test-results/perf-canvas-images/sample`,
 *           40 figure usages over those 20 materials, 20 of them carrying an
 *           edit state (10% crop inset, 5 degree rotation, 3 annotations).
 *   tiny  - the existing control sample: one 1x1 PNG, 6 usages, no edit state.
 *
 * Both keep the fixed 65 node / 63 edge / 56 editor / 4 figure group / 6
 * scenario frame structure of `canvas-drag-pan.perf.spec.ts` and reuse its
 * gesture and frame-sampling primitives from `../canvas-harness`.
 *
 * Measured per load (cold cache disabled through CDP, warm cache enabled):
 * content request count and transfer bytes (PerformanceResourceTiming), first
 * canvas node, all 65 nodes, and idle (a 1 s long-task-free window followed by
 * two animation frames). Then a 40-move drag, a 40-move Ctrl pan, a drop
 * commit, one caption autosave, and JS heap samples.
 *
 * Run:
 *   $env:PLAYWRIGHT_PORT="8150"; $env:PERF_IMAGE_MODE="tiny"
 *   npx playwright test -c perf/playwright.config.ts --grep "image load"
 *
 * Output: `frontend/test-results/perf-canvas-images/<mode>-<timestamp>.json`.
 * This harness is not part of CI and does not change production code.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { expect, test, type APIRequestContext, type CDPSession, type Page } from "@playwright/test";

import {
  createProject,
  gotoWorkspace,
  seedActiveStandard,
  seedCatalog,
} from "../../e2e/seed-helpers";
import {
  ctrlPan,
  dragOperationNodeMoves,
  fitCanvas,
  installFrameRecorder,
  measure,
  openHeavyWork,
  releaseDrag,
  sampleDom,
  stopFrameRecorder,
  summarize,
  warmUpCanvas,
  type FrameSummary,
} from "../canvas-harness";

const WORKSPACE = path.resolve(import.meta.dirname, "../..");
const OUTPUT_DIR = path.join(WORKSPACE, "test-results", "perf-canvas-images");
const SAMPLE_DIR = path.join(OUTPUT_DIR, "sample");
const PROJECTS_DIR = path.join(WORKSPACE, "test-results", "perf-image-projects");

const IMAGE_MODE = (process.env.PERF_IMAGE_MODE ?? "real").trim().toLowerCase();
if (IMAGE_MODE !== "real" && IMAGE_MODE !== "tiny") {
  throw new Error(`PERF_IMAGE_MODE must be "real" or "tiny", got "${IMAGE_MODE}"`);
}
const REAL = IMAGE_MODE === "real";

const SAMPLE_COUNT = 20;
const IMAGE_WIDTH = 4000;
const IMAGE_HEIGHT = 3000;
const NODE_TARGET = 65;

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
  images: REAL ? 40 : 6,
  scenarioFrames: 6,
  operationNodes: 45,
};

// ---------------------------------------------------------------- sample ----

type JpegInfo = { width: number; height: number };

/** Read the frame size of a baseline/progressive JPEG from its SOF marker. */
function jpegInfo(buffer: Buffer): JpegInfo | null {
  let offset = 2;
  while (offset + 9 < buffer.length) {
    if (buffer[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = buffer[offset + 1] ?? 0;
    if (marker === 0xd8 || marker === 0xd9) {
      offset += 2;
      continue;
    }
    const length = buffer.readUInt16BE(offset + 2);
    if (marker >= 0xc0 && marker <= 0xc3) {
      return {
        height: buffer.readUInt16BE(offset + 5),
        width: buffer.readUInt16BE(offset + 7),
      };
    }
    offset += 2 + length;
  }
  return null;
}

type SampleImage = { file: string; name: string; bytes: number; width: number; height: number };

/**
 * Generate the realistic sample on demand. Pillow is not installed in the
 * backend environment, so the PowerShell System.Drawing generator is used:
 * 20 distinct 4000x3000 noise-and-shape JPEGs at quality 85. Files are reused
 * when already present, keeping repeated runs cheap while never committing
 * the images.
 */
async function ensureSampleImages(): Promise<SampleImage[]> {
  await fs.mkdir(SAMPLE_DIR, { recursive: true });
  const script = path.join(WORKSPACE, "perf", "generate-sample-images.ps1");
  console.log(`generating sample images into ${SAMPLE_DIR}`);
  execFileSync(
    "pwsh",
    [
      "-NoProfile",
      "-File",
      script,
      "-OutputDir",
      SAMPLE_DIR,
      "-Count",
      String(SAMPLE_COUNT),
      "-Width",
      String(IMAGE_WIDTH),
      "-Height",
      String(IMAGE_HEIGHT),
      "-Quality",
      "85",
    ],
    { stdio: "inherit" },
  );

  const names = (await fs.readdir(SAMPLE_DIR))
    .filter((name) => /^sample-\d+\.jpg$/.test(name))
    .sort()
    .slice(0, SAMPLE_COUNT);
  expect(names.length, "generated sample image count").toBe(SAMPLE_COUNT);

  const images: SampleImage[] = [];
  for (const name of names) {
    const file = path.join(SAMPLE_DIR, name);
    const buffer = await fs.readFile(file);
    const info = jpegInfo(buffer);
    expect(info, `${name} is a readable JPEG`).not.toBeNull();
    expect(info?.width, `${name} width`).toBe(IMAGE_WIDTH);
    expect(info?.height, `${name} height`).toBe(IMAGE_HEIGHT);
    images.push({ file, name, bytes: buffer.byteLength, width: IMAGE_WIDTH, height: IMAGE_HEIGHT });
  }
  return images;
}

async function uploadFile(
  request: APIRequestContext,
  projectPath: string,
  name: string,
  mimeType: string,
  buffer: Buffer,
): Promise<string> {
  const response = await request.post("/api/inspection-work/materials/upload", {
    multipart: {
      path: projectPath,
      test_item_id: TEST_ITEM.test_item_id,
      target: "UAV",
      file: { name, mimeType, buffer },
    },
  });
  expect(
    response.ok(),
    `upload ${name} failed: ${response.status()} ${await response.text()}`,
  ).toBeTruthy();
  const record = (await response.json()) as { material_id: string };
  return record.material_id;
}

// ---------------------------------------------------------------- sample ----

type GroupSeed = {
  group_id: string;
  layout: "single" | "double";
  usages: Array<{ usage_id: string; material_id: string; edit?: unknown }>;
};

/** One usage edit state: 10% crop inset, 5 degree rotation, 3 annotations. */
function usageEdit(usageId: string): unknown {
  const annotation = (
    suffix: string,
    cx: number,
    cy: number,
    width: number,
    height: number,
    color: string,
    lineWidth: "thin" | "medium" | "thick",
  ) => ({
    annotation_id: `${usageId}-${suffix}`,
    cx,
    cy,
    width,
    height,
    rotation: 0,
    color,
    line_width: lineWidth,
  });
  return {
    source_width: IMAGE_WIDTH,
    source_height: IMAGE_HEIGHT,
    crop: {
      x: IMAGE_WIDTH * 0.1,
      y: IMAGE_HEIGHT * 0.1,
      width: IMAGE_WIDTH * 0.8,
      height: IMAGE_HEIGHT * 0.8,
    },
    rotation: 5,
    scale: 1,
    translate: { x: 0, y: 0 },
    annotations: [
      annotation("a1", 2000, 1500, 900, 600, "#ff3b30", "medium"),
      annotation("a2", 1200, 1000, 700, 500, "#0a84ff", "thin"),
      annotation("a3", 2800, 2100, 800, 450, "#34c759", "thick"),
    ],
  };
}

/** Flat usage list, then the four groups in their original node positions. */
function figureGroups(materialIds: string[]): GroupSeed[] {
  const sizes = REAL ? [10, 10, 10, 10] : [2, 1, 2, 1];
  const ids = ["g-common", "g-s1-op1", "g-s1-op2", "g-s2-op1"];
  const layouts: Array<"single" | "double"> = ["double", "single", "double", "single"];

  const usages: Array<{ usage_id: string; material_id: string; edit?: unknown }> = [];
  if (REAL) {
    // Two usages per material; the first is edited, the second is plain, so the
    // 40 usages spread evenly and exactly 20 carry an edit state.
    for (let index = 0; index < materialIds.length; index += 1) {
      const usage = `usage-${index * 2}`;
      usages.push({
        usage_id: usage,
        material_id: materialIds[index] ?? "",
        edit: usageEdit(usage),
      });
      usages.push({ usage_id: `usage-${index * 2 + 1}`, material_id: materialIds[index] ?? "" });
    }
  } else {
    const total = sizes.reduce((sum, size) => sum + size, 0);
    for (let index = 0; index < total; index += 1) {
      usages.push({
        usage_id: `usage-${index}`,
        material_id: materialIds[index % materialIds.length] ?? "",
      });
    }
  }
  expect(usages.filter((usage) => usage.edit !== undefined).length).toBe(REAL ? 20 : 0);
  expect(usages.length).toBe(REAL ? 40 : 6);

  let cursor = 0;
  return ids.map((id, index) => {
    const size = sizes[index] ?? 0;
    const group = {
      group_id: id,
      layout: layouts[index] ?? "single",
      caption: `圖組 ${id}`,
      usages: usages.slice(cursor, cursor + size),
    };
    cursor += size;
    return group;
  });
}

/** The fixed 65-node structure, with the parameterised figure groups. */
function buildWork(materialIds: string[]): { common_steps: unknown[]; scenarios: unknown[] } {
  const groups = figureGroups(materialIds);
  const groupFor = (id: string): GroupSeed | null =>
    groups.find((group) => group.group_id === id) ?? null;

  const commonSteps = [0, 1, 2].map((index) => {
    const group = index === 2 ? groupFor("g-common") : null;
    return {
      node_id: `c${index}`,
      kind: "operation",
      text: `共用步驟 ${index + 1}：確認機體外觀、序號與標示，並記錄量測結果。`,
      figure_groups: group === null ? [] : [group],
    };
  });

  const operation = (id: string, text: string, figures: GroupSeed[] = []) => ({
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
      const groupId = index === 1 ? "g-s1-op1" : index === 2 ? "g-s1-op2" : null;
      const group = groupId === null ? null : groupFor(groupId);
      nodes.push(
        operation(
          `s1-op${index}`,
          `依選項 ${index} 執行後續處置：拆解、清潔、複測並記錄所有觀察結果。`,
          group === null ? [] : [group],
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
      const group = s === 2 && index === 1 ? groupFor("g-s2-op1") : null;
      nodes.push(
        operation(
          `s${s}-op${index}`,
          `情境 ${s} 第 ${index} 步：依程序執行檢查、比對紀錄並填寫觀察結果。`,
          group === null ? [] : [group],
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

async function saveWork(
  request: APIRequestContext,
  projectPath: string,
  materialIds: string[],
): Promise<void> {
  const work = buildWork(materialIds);
  const response = await request.put("/api/inspection-work/work", {
    data: {
      path: projectPath,
      test_item_id: TEST_ITEM.test_item_id,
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

// ------------------------------------------------------------- probing ------

type HeapSample = { label: string; at: number; usedJSHeapSize: number };
type LongTaskSample = { start: number; duration: number };
type ProbeState = {
  navStart: number;
  workOpenedAt: number | null;
  firstNodeAt: number | null;
  allNodesAt: number | null;
  idleAt: number | null;
  longTasks: LongTaskSample[];
  heap: HeapSample[];
};
type ResourceSample = {
  name: string;
  startTime: number;
  duration: number;
  transferSize: number;
  encodedBodySize: number;
  decodedBodySize: number;
  responseStatus: number | null;
};
type MemoryInfo = {
  usedJSHeapSize: number;
  totalJSHeapSize: number;
  jsHeapSizeLimit: number;
};

/**
 * Install the load probe before the first navigation. It stamps performance
 * timestamps (relative to navigation start), records long tasks, and resolves
 * "idle" exactly as two consecutive animation frames after a 1 s window with no
 * long task once all 65 nodes exist.
 */
async function installProbe(page: Page): Promise<void> {
  await page.addInitScript((target: number) => {
    type State = {
      navStart: number;
      workOpenedAt: number | null;
      firstNodeAt: number | null;
      allNodesAt: number | null;
      idleAt: number | null;
      longTasks: Array<{ start: number; duration: number }>;
      heap: Array<{ label: string; at: number; usedJSHeapSize: number }>;
    };
    type Memory = {
      usedJSHeapSize: number;
      totalJSHeapSize: number;
      jsHeapSizeLimit: number;
    };
    const state: State = {
      navStart: performance.timeOrigin,
      workOpenedAt: null,
      firstNodeAt: null,
      allNodesAt: null,
      idleAt: null,
      longTasks: [],
      heap: [],
    };
    (window as Window & { __perfProbe?: State }).__perfProbe = state;

    try {
      performance.setResourceTimingBufferSize(2000);
    } catch {
      // Older browsers may not expose the setter; the default buffer is enough.
    }

    function recordHeap(label: string): void {
      const memory = (performance as Performance & { memory?: Memory }).memory;
      if (memory === undefined) return;
      state.heap.push({
        label,
        at: performance.now(),
        usedJSHeapSize: memory.usedJSHeapSize,
      });
    }
    recordHeap("document-start");
    document.addEventListener("DOMContentLoaded", () => recordHeap("dom-content-loaded"), {
      once: true,
    });

    try {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          state.longTasks.push({ start: entry.startTime, duration: entry.duration });
        }
      }).observe({ entryTypes: ["longtask"] });
    } catch {
      // No long-task observer: idle still resolves from its 1 s quiet window.
    }

    let quietFrames = 0;
    const tick = () => {
      const now = performance.now();
      if (state.firstNodeAt === null) {
        if (document.querySelector(".react-flow__node") !== null) {
          state.firstNodeAt = now;
          recordHeap("first-canvas-node");
        }
      }
      const nodeCount = document.querySelectorAll(".react-flow__node").length;
      if (state.allNodesAt === null && nodeCount >= target) {
        state.allNodesAt = now;
        recordHeap("all-nodes");
      }
      if (state.allNodesAt !== null && state.idleAt === null) {
        let quietSince = state.allNodesAt;
        for (const task of state.longTasks) {
          quietSince = Math.max(quietSince, task.start + task.duration);
        }
        if (now - quietSince >= 1000) {
          quietFrames += 1;
          if (quietFrames >= 2) {
            state.idleAt = now;
            recordHeap("idle");
          }
        } else {
          quietFrames = 0;
        }
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);

    (window as Window & { __perfMarkWorkOpened?: () => void }).__perfMarkWorkOpened = () => {
      state.workOpenedAt = performance.now();
      recordHeap("work-opened");
    };
    (window as Window & { __perfHeap?: (label: string) => void }).__perfHeap = recordHeap;
  }, NODE_TARGET);
}

async function waitForProbe(page: Page, field: "allNodesAt" | "idleAt"): Promise<void> {
  await page.waitForFunction(
    ({ key }) => {
      const probe = (window as Window & { __perfProbe?: Record<string, unknown> }).__perfProbe;
      return probe !== undefined && probe[key] !== null && probe[key] !== undefined;
    },
    { key: field },
    { timeout: 180_000 },
  );
}

async function snapshotProbe(page: Page): Promise<ProbeState & { resources: ResourceSample[] }> {
  return page.evaluate(() => {
    const probe = (
      window as Window & {
        __perfProbe?: {
          navStart: number;
          workOpenedAt: number | null;
          firstNodeAt: number | null;
          allNodesAt: number | null;
          idleAt: number | null;
          longTasks: Array<{ start: number; duration: number }>;
          heap: Array<{ label: string; at: number; usedJSHeapSize: number }>;
        };
      }
    ).__perfProbe;
    if (probe === undefined) throw new Error("probe missing");
    const resources = performance
      .getEntriesByType("resource")
      .filter((entry) => entry.name.includes("/api/inspection-work/materials/content"))
      .map((entry) => {
        const timing = entry as PerformanceResourceTiming & { responseStatus?: number };
        return {
          name: timing.name,
          startTime: Number(timing.startTime.toFixed(2)),
          duration: Number(timing.duration.toFixed(2)),
          transferSize: timing.transferSize,
          encodedBodySize: timing.encodedBodySize,
          decodedBodySize: timing.decodedBodySize,
          responseStatus: timing.responseStatus ?? null,
        };
      });
    return { ...probe, resources };
  });
}

// ------------------------------------------------------------- network ------

type ContentNetwork = {
  reset: () => void;
  stats: () => { requests: number; finished: number; inflight: number; encodedBytes: number };
};

/** Count material-content requests and their encoded body bytes through CDP. */
function trackContentNetwork(cdp: CDPSession): ContentNetwork {
  const contentRequests = new Map<string, string>();
  let requests = 0;
  let finished = 0;
  let encodedBytes = 0;
  const isContent = (url: string): boolean =>
    url.includes("/api/inspection-work/materials/content");

  cdp.on("Network.requestWillBeSent", (event) => {
    if (!isContent(event.request.url)) return;
    contentRequests.set(event.requestId, event.request.url);
    requests += 1;
  });
  cdp.on("Network.loadingFinished", (event) => {
    if (!contentRequests.has(event.requestId)) return;
    finished += 1;
    encodedBytes += event.encodedDataLength;
  });
  cdp.on("Network.loadingFailed", (event) => {
    if (!contentRequests.has(event.requestId)) return;
    finished += 1;
  });

  return {
    reset() {
      contentRequests.clear();
      requests = 0;
      finished = 0;
      encodedBytes = 0;
    },
    stats() {
      return { requests, finished, inflight: requests - finished, encodedBytes };
    },
  };
}

/**
 * Wait until image requests have stopped moving: nothing in flight and either
 * the expected number of materials was requested or no new request arrived for
 * 750 ms. Warm reloads served from the memory cache may emit no CDP request at
 * all; the quiet-window branch keeps that case from hanging.
 */
async function waitForContentSettled(
  page: Page,
  network: ContentNetwork,
  expected: number,
  maxWaitMs = 20_000,
): Promise<{ settled: boolean; waitedMs: number }> {
  const started = Date.now();
  let lastCount = network.stats().requests;
  let lastChange = Date.now();
  while (Date.now() - started < maxWaitMs) {
    const stats = network.stats();
    if (stats.requests !== lastCount) {
      lastCount = stats.requests;
      lastChange = Date.now();
    }
    if (stats.inflight <= 0 && (stats.requests >= expected || Date.now() - lastChange >= 750)) {
      return { settled: true, waitedMs: Date.now() - started };
    }
    await page.waitForTimeout(100);
  }
  return { settled: false, waitedMs: Date.now() - started };
}

// -------------------------------------------------------------- machine -----

function cpuLoadPercent(): number | null {
  try {
    const output = execFileSync(
      "pwsh",
      [
        "-NoProfile",
        "-Command",
        "(Get-CimInstance Win32_Processor | Measure-Object -Property LoadPercentage -Average).Average",
      ],
      { encoding: "utf8", timeout: 15_000 },
    );
    const value = Number.parseFloat(output.trim());
    return Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

function machineInfo(): Record<string, unknown> {
  const cpus = os.cpus();
  return {
    platform: os.platform(),
    release: os.release(),
    cpuModel: cpus[0]?.model ?? null,
    logicalCores: cpus.length,
    totalMemoryBytes: os.totalmem(),
    freeMemoryBytes: os.freemem(),
    loadAverage: os.loadavg(),
    cpuLoadPercentStart: cpuLoadPercent(),
  };
}

// --------------------------------------------------------------- gesture ----

type CaptionResult = FrameSummary & { durationMs: number; saveResponseMs: number };

/**
 * Type one character into a visible figure caption draft and commit it on blur.
 * The frame window covers the blur, the PUT, and the saved-state re-render;
 * `saveResponseMs` isolates the request round trip inside that window.
 */
async function measureCaptionAutosave(page: Page): Promise<CaptionResult> {
  const handle = await page.evaluateHandle(() => {
    const canvas = document.querySelector(".react-flow");
    if (canvas === null) return null;
    const bounds = canvas.getBoundingClientRect();
    for (const element of document.querySelectorAll(".inspection-figure__caption-input")) {
      const box = element.getBoundingClientRect();
      if (
        box.width > 0 &&
        box.height > 0 &&
        box.left >= bounds.left &&
        box.right <= bounds.right &&
        box.top >= bounds.top &&
        box.bottom <= bounds.bottom
      ) {
        return element;
      }
    }
    return null;
  });
  const element = handle.asElement();
  if (element === null) throw new Error("no visible figure caption input");
  await element.click();
  await page.keyboard.press("End");
  await page.keyboard.type("X");

  const saveStarted = Date.now();
  await installFrameRecorder(page);
  const savedResponse = page.waitForResponse(
    (response) =>
      response.request().method() === "PUT" && response.url().includes("/api/inspection-work/work"),
    { timeout: 30_000 },
  );
  await page.keyboard.press("Tab");
  const response = await savedResponse;
  const saveResponseMs = Date.now() - saveStarted;
  expect(response.ok(), `caption save failed: HTTP ${response.status()}`).toBeTruthy();
  await expect(
    page.locator(".inspection-work-header").getByText("已儲存", { exact: true }),
  ).toBeVisible();
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );
  const frames = await stopFrameRecorder(page);
  return { ...summarize(frames), durationMs: Date.now() - saveStarted, saveResponseMs };
}

async function readHeap(page: Page): Promise<MemoryInfo | null> {
  return page.evaluate(() => {
    const memory = (performance as Performance & { memory?: MemoryInfo }).memory;
    if (memory === undefined) return null;
    return {
      usedJSHeapSize: memory.usedJSHeapSize,
      totalJSHeapSize: memory.totalJSHeapSize,
      jsHeapSizeLimit: memory.jsHeapSizeLimit,
    };
  });
}

/** Decode every unique content image once from the cache and time it. */
async function decodeProbe(page: Page, urls: string[]): Promise<unknown[]> {
  return page.evaluate(async (targets: string[]) => {
    const results: Array<Record<string, unknown>> = [];
    for (const url of targets) {
      try {
        const beforeFetch = performance.now();
        const response = await fetch(url, { cache: "force-cache" });
        const blob = await response.blob();
        const beforeDecode = performance.now();
        const bitmap = await createImageBitmap(blob);
        const afterDecode = performance.now();
        results.push({
          url,
          bytes: blob.size,
          width: bitmap.width,
          height: bitmap.height,
          fetchMs: Number((beforeDecode - beforeFetch).toFixed(2)),
          decodeMs: Number((afterDecode - beforeDecode).toFixed(2)),
        });
        bitmap.close();
      } catch (error) {
        results.push({ url, error: String(error) });
      }
    }
    return results;
  }, urls);
}

/** Time from navigation start to a probe stamp, or null when absent. */
function relative(value: number | null, base: number | null): number | null {
  if (value === null || base === null) return null;
  return Number((value - base).toFixed(2));
}

function summarizeLoad(
  snapshot: ProbeState & { resources: ResourceSample[] },
  network: { requests: number; finished: number; encodedBytes: number },
  settle: { settled: boolean; waitedMs: number; settledAt: number | null },
) {
  const transferBytes = snapshot.resources.reduce((sum, entry) => sum + entry.transferSize, 0);
  const encodedBytes = snapshot.resources.reduce((sum, entry) => sum + entry.encodedBodySize, 0);
  const decodedBytes = snapshot.resources.reduce((sum, entry) => sum + entry.decodedBodySize, 0);
  const completed = snapshot.resources.filter((entry) => entry.responseStatus !== null);
  const durations = snapshot.resources.map((entry) => entry.duration).sort((a, b) => a - b);
  const ends = snapshot.resources.map((entry) => entry.startTime + entry.duration);
  const resourceTiming =
    snapshot.resources.length === 0
      ? null
      : {
          firstStartMs: Number(
            Math.min(...snapshot.resources.map((entry) => entry.startTime)).toFixed(2),
          ),
          lastEndMs: Number(Math.max(...ends).toFixed(2)),
          totalDurationMs: Number(
            snapshot.resources.reduce((sum, entry) => sum + entry.duration, 0).toFixed(2),
          ),
          medianDurationMs: Number((durations[Math.floor(durations.length / 2)] ?? 0).toFixed(2)),
          longestDurationMs: Number((durations[durations.length - 1] ?? 0).toFixed(2)),
        };
  return {
    network: {
      cdpRequests: network.requests,
      cdpEncodedBytes: network.encodedBytes,
      resourceEntries: snapshot.resources.length,
      resourceEntriesWithBody: snapshot.resources.filter((entry) => entry.transferSize > 0).length,
      resourceResponses: completed.length,
      distinctUrls: new Set(snapshot.resources.map((entry) => entry.name)).size,
      transferBytes,
      encodedBodyBytes: encodedBytes,
      decodedBodyBytes: decodedBytes,
      settled: settle.settled,
      settleWaitMs: settle.waitedMs,
    },
    resourceTiming,
    timingMs: {
      workOpened: snapshot.workOpenedAt,
      firstCanvasNode: snapshot.firstNodeAt,
      allNodes: snapshot.allNodesAt,
      idle: snapshot.idleAt,
      // Derived: canvas-only stamps relative to the moment the work nav was clicked.
      firstCanvasNodeAfterWorkOpen: relative(snapshot.firstNodeAt, snapshot.workOpenedAt),
      allNodesAfterWorkOpen: relative(snapshot.allNodesAt, snapshot.workOpenedAt),
      idleAfterWorkOpen: relative(snapshot.idleAt, snapshot.workOpenedAt),
      // Measured: the moment the content requests stopped moving.
      contentSettled: settle.settledAt,
    },
    longTasks: {
      count: snapshot.longTasks.length,
      totalMs: Number(snapshot.longTasks.reduce((sum, task) => sum + task.duration, 0).toFixed(2)),
      longestMs: Number(
        (snapshot.longTasks.length === 0
          ? 0
          : Math.max(...snapshot.longTasks.map((task) => task.duration))
        ).toFixed(2),
      ),
      firstStartMs: Number(
        (snapshot.longTasks.length === 0
          ? 0
          : Math.min(...snapshot.longTasks.map((task) => task.start))
        ).toFixed(2),
      ),
    },
    heap: snapshot.heap,
  };
}

// ----------------------------------------------------------------- test -----

test.use({ launchOptions: { args: ["--enable-precise-memory-info"] } });

test("canvas image load performance (real photos vs tiny control)", async ({
  page,
  request,
  context,
}) => {
  test.setTimeout(1_500_000);
  await page.setViewportSize({ width: 1600, height: 1000 });

  const machine = machineInfo();
  const sampleImages = REAL ? await ensureSampleImages() : [];

  await seedCatalog(request, {
    groupId: "e2e.perf.images.general",
    groupName: "效能樣本一般",
    fieldId: "e2e.perf.images.client",
    fieldName: "委託單位",
    photoGroupId: "e2e.perf.images.photos",
    requiredPhotoGroups: 3,
  });
  const standardVersionId = await seedActiveStandard(
    request,
    `e2e-perf-images-${IMAGE_MODE}`,
    "效能樣本規範",
    [TEST_ITEM],
  );
  const projectPath = await createProject(
    request,
    standardVersionId,
    PROJECTS_DIR,
    `圖片效能樣本-${IMAGE_MODE}-${Date.now()}`,
  );

  const materialIds: string[] = [];
  if (REAL) {
    for (const image of sampleImages) {
      const buffer = await fs.readFile(image.file);
      materialIds.push(await uploadFile(request, projectPath, image.name, "image/jpeg", buffer));
    }
  } else {
    materialIds.push(await uploadFile(request, projectPath, "perf.png", "image/png", PNG_BYTES));
  }
  await saveWork(request, projectPath, materialIds);
  const uniqueMaterials = new Set(materialIds).size;

  await installProbe(page);
  const cdp = await context.newCDPSession(page);
  await cdp.send("Network.enable");
  const network = trackContentNetwork(cdp);

  // Cold load: browser cache disabled, fresh document, full app boot.
  await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
  network.reset();
  await gotoWorkspace(page, projectPath);
  await page.evaluate(() => {
    (window as Window & { __perfMarkWorkOpened?: () => void }).__perfMarkWorkOpened?.();
  });
  await openHeavyWork(page);
  await expect(page.locator(".react-flow__node-operation")).toHaveCount(
    EXPECTED_SAMPLE.operationNodes,
    { timeout: 60_000 },
  );
  await waitForProbe(page, "allNodesAt");
  await waitForProbe(page, "idleAt");
  const coldSettleResult = await waitForContentSettled(page, network, uniqueMaterials);
  const coldSettledAt = Number((await page.evaluate(() => performance.now())).toFixed(2));
  const coldSettle = { ...coldSettleResult, settledAt: coldSettledAt };
  const coldSnapshot = await snapshotProbe(page);
  const cold = summarizeLoad(coldSnapshot, network.stats(), coldSettle);
  const coldDom = await sampleDom(page);
  const expectedDom = {
    nodes: EXPECTED_SAMPLE.nodes,
    edges: EXPECTED_SAMPLE.edges,
    editors: EXPECTED_SAMPLE.editors,
    figureGroups: EXPECTED_SAMPLE.figureGroups,
    images: EXPECTED_SAMPLE.images,
    scenarioFrames: EXPECTED_SAMPLE.scenarioFrames,
  };
  expect(coldDom, "cold load DOM sample").toEqual(expectedDom);

  // Warm load: cache enabled again, same URL, same context.
  await cdp.send("Network.setCacheDisabled", { cacheDisabled: false });
  network.reset();
  await page.reload({ waitUntil: "load" });
  await expect(page.getByRole("heading", { name: "專案總覽" })).toBeVisible({ timeout: 60_000 });
  await page.evaluate(() => {
    (window as Window & { __perfMarkWorkOpened?: () => void }).__perfMarkWorkOpened?.();
  });
  await openHeavyWork(page);
  await expect(page.locator(".react-flow__node-operation")).toHaveCount(
    EXPECTED_SAMPLE.operationNodes,
    { timeout: 60_000 },
  );
  await waitForProbe(page, "allNodesAt");
  await waitForProbe(page, "idleAt");
  const warmSettleResult = await waitForContentSettled(page, network, uniqueMaterials);
  const warmSettledAt = Number((await page.evaluate(() => performance.now())).toFixed(2));
  const warmSettle = { ...warmSettleResult, settledAt: warmSettledAt };
  const warmSnapshot = await snapshotProbe(page);
  const warm = summarizeLoad(warmSnapshot, network.stats(), warmSettle);
  const warmDom = await sampleDom(page);
  expect(warmDom, "warm load DOM sample").toEqual(expectedDom);

  // Gestures on the warm document, using the shared harness samplers.
  await fitCanvas(page);
  const heapBeforeGestures = await readHeap(page);
  await warmUpCanvas(page);
  const drag = await measure(page, () => dragOperationNodeMoves(page));
  const dropCommit = await measure(page, () => releaseDrag(page));
  const pan = await measure(page, () => ctrlPan(page));
  const captionAutosave = await measureCaptionAutosave(page);
  const heapAfterGestures = await readHeap(page);
  await page.evaluate(() => {
    (window as Window & { __perfHeap?: (label: string) => void }).__perfHeap?.("after-gestures");
  });

  // Decode probe last, so its bitmap allocations never touch the gesture heap.
  const contentUrls = Array.from(new Set(warmSnapshot.resources.map((entry) => entry.name)));
  const fallbackUrls = await page.evaluate(() =>
    Array.from(
      new Set(
        Array.from(
          document.querySelectorAll(
            '.react-flow img[src*="/materials/content"], .react-flow svg.inspection-figure__image image',
          ),
        )
          .map((element) => element.getAttribute("src") ?? element.getAttribute("href") ?? "")
          .filter((url) => url.includes("/materials/content")),
      ),
    ),
  );
  const decodeUrls = contentUrls.length > 0 ? contentUrls : fallbackUrls;
  const decode = await decodeProbe(page, decodeUrls);

  const result = {
    mode: IMAGE_MODE,
    startedAt: new Date().toISOString(),
    sample: {
      description: REAL
        ? "20 distinct 4000x3000 JPEG q85, 40 usages, 20 edited (10% crop, 5 deg, 3 rects)"
        : "1x1 PNG control, 6 usages, no edit state",
      materials: uniqueMaterials,
      usages: REAL ? 40 : 6,
      editedUsages: REAL ? 20 : 0,
      images: sampleImages.map((image) => ({
        name: image.name,
        bytes: image.bytes,
        width: image.width,
        height: image.height,
      })),
      dom: coldDom,
    },
    environment: {
      machine,
      machineCpuLoadPercentEnd: cpuLoadPercent(),
      userAgent: await page.evaluate(() => navigator.userAgent),
      hardwareConcurrency: await page.evaluate(() => navigator.hardwareConcurrency),
      devicePixelRatio: await page.evaluate(() => window.devicePixelRatio),
      viewport: { width: 1600, height: 1000 },
    },
    coldLoad: cold,
    warmLoad: warm,
    gestures: { drag, dropCommit, pan, captionAutosave },
    heap: {
      samples: warmSnapshot.heap,
      beforeGestures: heapBeforeGestures,
      afterGestures: heapAfterGestures,
    },
    imageDecodeProbe: decode,
    notes: [
      "All load timings are performance.now() values relative to navigation start; the *AfterWorkOpen fields subtract the work-nav click.",
      "idle = 65 nodes present, then a 1 s window without long tasks, then two animation frames.",
      "transferBytes comes from PerformanceResourceTiming transferSize; warm cache revalidation can report ~0 body bytes.",
      "imageDecodeProbe is an inference aid: it fetches each unique image from the HTTP cache and decodes it with createImageBitmap, not the app's own decode path.",
      "Heap values come from performance.memory and include uncollected garbage.",
    ],
  };

  await fs.mkdir(OUTPUT_DIR, { recursive: true });
  const file = path.join(
    OUTPUT_DIR,
    `${IMAGE_MODE}-${new Date().toISOString().replace(/[:.]/g, "-")}.json`,
  );
  await fs.writeFile(file, JSON.stringify(result, null, 2));
  console.log("CANVAS_IMAGE_PERF_RESULT_START");
  console.log(JSON.stringify(result, null, 2));
  console.log("CANVAS_IMAGE_PERF_RESULT_END");
  console.log(`saved: ${file}`);

  // No performance gate: this ticket only records the baseline.
  expect(cold.network.resourceEntries + cold.network.cdpRequests).toBeGreaterThan(0);
  expect(warmDom).toEqual(expectedDom);
});
