/**
 * First-open benchmark for canvas thumbnails on a project whose derived images
 * are missing (the state of a project created before the thumbnail pipeline).
 *
 * Seed: 20 distinct 4000x3000 JPEGs uploaded through the public API, one usage
 * each, then every `.derived` directory is deleted so the first canvas open has
 * to generate all 20 thumbnails. A warm reload follows in the same browser
 * context with the HTTP cache enabled.
 *
 * Measured per load: wall time from opening the work to every figure thumbnail
 * being decoded and painted, how many thumbnail files each image regenerated,
 * content request overlap (serialized vs concurrent), and transfer bytes.
 *
 * Run:
 *   $env:PLAYWRIGHT_PORT="8160"
 *   npx playwright test -c perf/playwright.config.ts --grep "first open"
 *
 * Output: `frontend/test-results/perf-image-first-open/<timestamp>.json`.
 * Not part of CI.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";

import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

import {
  createProject,
  gotoWorkspace,
  seedActiveStandard,
  seedCatalog,
} from "../../e2e/seed-helpers";
import { openHeavyWork } from "../canvas-harness";

const WORKSPACE = path.resolve(import.meta.dirname, "../..");
const OUTPUT_DIR = path.join(WORKSPACE, "test-results", "perf-image-first-open");
const SAMPLE_DIR = path.join(OUTPUT_DIR, "sample");
const PROJECTS_DIR = path.join(WORKSPACE, "test-results", "perf-image-first-open-projects");

const SAMPLE_COUNT = 20;
const IMAGE_WIDTH = 4000;
const IMAGE_HEIGHT = 3000;

const TEST_ITEM = {
  test_item_id: "6.1.1",
  name: "機體盤查",
  targets: ["UAV"],
  purpose: "確認機體外觀與隨附文件",
  method: "目視檢查與文件核對",
  criteria: ["外觀無損傷"],
  criteria_logic: "AND",
};

type SampleImage = { file: string; name: string; bytes: number };

async function ensureSampleImages(): Promise<SampleImage[]> {
  await fs.mkdir(SAMPLE_DIR, { recursive: true });
  execFileSync(
    "pwsh",
    [
      "-NoProfile",
      "-File",
      path.join(WORKSPACE, "perf", "generate-sample-images.ps1"),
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
    const stat = await fs.stat(file);
    images.push({ file, name, bytes: stat.size });
  }
  return images;
}

async function uploadFile(
  request: APIRequestContext,
  projectPath: string,
  name: string,
  buffer: Buffer,
): Promise<string> {
  const response = await request.post("/api/inspection-work/materials/upload", {
    multipart: {
      path: projectPath,
      test_item_id: TEST_ITEM.test_item_id,
      target: "UAV",
      file: { name, mimeType: "image/jpeg", buffer },
    },
  });
  expect(
    response.ok(),
    `upload ${name} failed: ${response.status()} ${await response.text()}`,
  ).toBeTruthy();
  return ((await response.json()) as { material_id: string }).material_id;
}

/** One figure group holding every usage, so all thumbnails live on one node. */
async function saveWork(
  request: APIRequestContext,
  projectPath: string,
  materialIds: string[],
): Promise<void> {
  const response = await request.put("/api/inspection-work/work", {
    data: {
      path: projectPath,
      test_item_id: TEST_ITEM.test_item_id,
      target: "UAV",
      expected_revision: 0,
      note: "",
      common_steps: [
        {
          node_id: "first-open",
          kind: "operation",
          text: "開啟作業後確認所有圖組縮圖都已顯示。",
          figure_groups: [
            {
              group_id: "first-open-group",
              layout: "double",
              caption: "首開縮圖",
              usages: materialIds.map((materialId, index) => ({
                usage_id: `first-open-usage-${index}`,
                material_id: materialId,
              })),
            },
          ],
        },
      ],
      scenarios: [],
    },
  });
  expect(
    response.ok(),
    `save work failed: ${response.status()} ${await response.text()}`,
  ).toBeTruthy();
}

async function walkFiles(root: string): Promise<string[]> {
  const found: string[] = [];
  const entries = await fs.readdir(root, { withFileTypes: true });
  for (const entry of entries) {
    const child = path.join(root, entry.name);
    if (entry.isDirectory()) found.push(...(await walkFiles(child)));
    else if (entry.isFile()) found.push(child);
  }
  return found;
}

/** Delete every `.derived` directory below the project, like a pre-thumb project. */
async function removeDerived(root: string): Promise<string[]> {
  const removed: string[] = [];
  const entries = await fs.readdir(root, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const child = path.join(root, entry.name);
    if (entry.name === ".derived") {
      await fs.rm(child, { recursive: true, force: true });
      removed.push(child);
    } else {
      removed.push(...(await removeDerived(child)));
    }
  }
  return removed;
}

type ThumbStats = { total: number; fresh: number };

async function thumbnailStats(root: string, sinceMs: number): Promise<ThumbStats> {
  const files = await walkFiles(root);
  let total = 0;
  let fresh = 0;
  for (const file of files) {
    if (!file.endsWith(".thumb.webp")) continue;
    total += 1;
    const stat = await fs.stat(file);
    if (stat.mtimeMs >= sinceMs) fresh += 1;
  }
  return { total, fresh };
}

type ContentTiming = {
  url: string;
  startTime: number;
  duration: number;
  transferSize: number;
};

async function contentTimings(page: Page): Promise<ContentTiming[]> {
  return page.evaluate(() =>
    performance
      .getEntriesByType("resource")
      .filter((entry) => entry.name.includes("/api/inspection-work/materials/content"))
      .map((entry) => {
        const timing = entry as PerformanceResourceTiming;
        return {
          url: timing.name,
          startTime: Number(timing.startTime.toFixed(2)),
          duration: Number(timing.duration.toFixed(2)),
          transferSize: timing.transferSize,
        };
      }),
  );
}

/** Maximum number of content requests whose browser timing windows overlap. */
function maxConcurrent(timings: ContentTiming[]): number {
  const events: Array<[number, number]> = [];
  for (const timing of timings) {
    events.push([timing.startTime, 1], [timing.startTime + timing.duration, -1]);
  }
  events.sort((a, b) => (a[0] === b[0] ? a[1] - b[1] : a[0] - b[0]));
  let active = 0;
  let peak = 0;
  for (const [, delta] of events) {
    active += delta;
    peak = Math.max(peak, active);
  }
  return peak;
}

type LoadResult = {
  workOpenedAt: number | null;
  paintedAt: number | null;
  paintedAfterWorkOpenMs: number | null;
  paintedAfterNavigationMs: number | null;
  requests: number;
  distinctUrls: number;
  transferBytes: number;
  maxConcurrentRequests: number;
  requestSpanMs: number | null;
  timings: ContentTiming[];
  thumbs: ThumbStats;
};

async function loadFirstOpen(page: Page): Promise<LoadResult> {
  await page.evaluate(() => {
    (window as Window & { __markWorkOpened?: () => void }).__markWorkOpened?.();
  });
  await openHeavyWork(page);
  await expect(page.locator("img.inspection-figure__image")).toHaveCount(SAMPLE_COUNT, {
    timeout: 180_000,
  });
  await page.waitForFunction(
    (count) => {
      const images = Array.from(
        document.querySelectorAll<HTMLImageElement>("img.inspection-figure__image"),
      );
      return (
        images.length >= count && images.every((image) => image.complete && image.naturalWidth > 0)
      );
    },
    SAMPLE_COUNT,
    { timeout: 180_000 },
  );
  const probe = await page.evaluate(() => {
    const state = (
      window as Window & {
        __imageFirstOpen?: {
          navStart: number;
          workOpenedAt: number | null;
          paintedAt: number | null;
        };
      }
    ).__imageFirstOpen;
    if (state === undefined) throw new Error("probe missing");
    return {
      navStart: state.navStart,
      workOpenedAt: state.workOpenedAt,
      paintedAt: state.paintedAt,
    };
  });
  const timings = await contentTimings(page);
  return {
    workOpenedAt: probe.workOpenedAt,
    paintedAt: probe.paintedAt,
    paintedAfterWorkOpenMs:
      probe.workOpenedAt === null || probe.paintedAt === null
        ? null
        : Number((probe.paintedAt - probe.workOpenedAt).toFixed(2)),
    paintedAfterNavigationMs:
      probe.paintedAt === null ? null : Number((probe.paintedAt - probe.navStart).toFixed(2)),
    requests: timings.length,
    distinctUrls: new Set(timings.map((timing) => timing.url)).size,
    transferBytes: timings.reduce((sum, timing) => sum + timing.transferSize, 0),
    maxConcurrentRequests: maxConcurrent(timings),
    requestSpanMs:
      timings.length === 0
        ? null
        : Number(
            (
              Math.max(...timings.map((timing) => timing.startTime + timing.duration)) -
              Math.min(...timings.map((timing) => timing.startTime))
            ).toFixed(2),
          ),
    timings,
    thumbs: { total: 0, fresh: 0 },
  };
}

test.use({ launchOptions: { args: ["--enable-precise-memory-info"] } });

test("canvas thumbnails first open with deleted derived images", async ({
  page,
  request,
  context,
}) => {
  test.setTimeout(900_000);
  await page.setViewportSize({ width: 1600, height: 1000 });
  const sampleImages = await ensureSampleImages();
  // Each run uploads ~100 MiB of originals; drop the previous run's projects so
  // disk churn from stale samples cannot distort the comparison.
  await fs.rm(PROJECTS_DIR, { recursive: true, force: true });

  await seedCatalog(request, {
    groupId: "e2e.perf.firstopen.general",
    groupName: "首開效能樣本一般",
    fieldId: "e2e.perf.firstopen.client",
    fieldName: "委託單位",
    photoGroupId: "e2e.perf.firstopen.photos",
    requiredPhotoGroups: 3,
  });
  const standardVersionId = await seedActiveStandard(
    request,
    `e2e-perf-first-open-${Date.now()}`,
    "首開效能樣本規範",
    [TEST_ITEM],
  );
  const projectPath = await createProject(
    request,
    standardVersionId,
    PROJECTS_DIR,
    `首開縮圖效能-${Date.now()}`,
  );

  const materialIds: string[] = [];
  for (const image of sampleImages) {
    materialIds.push(
      await uploadFile(request, projectPath, image.name, await fs.readFile(image.file)),
    );
  }
  await saveWork(request, projectPath, materialIds);

  // A project whose photos predate the thumbnail pipeline: delete every
  // derived file so the first open must generate all 20 thumbnails.
  const removed = await removeDerived(projectPath);
  expect(removed.length, "derived directories deleted").toBeGreaterThan(0);
  expect((await thumbnailStats(projectPath, 0)).total, "no thumbnails left").toBe(0);

  // Install the page probe before the first navigation: it stamps the
  // navigation start, the moment the work is opened, and the first frame at
  // which every figure thumbnail has decoded.
  await page.addInitScript((count: number) => {
    const state = {
      // Both stamps are performance.now() values, so they share one clock.
      navStart: performance.now(),
      workOpenedAt: null as number | null,
      paintedAt: null as number | null,
    };
    (window as Window & { __imageFirstOpen?: typeof state }).__imageFirstOpen = state;
    (window as Window & { __markWorkOpened?: () => void }).__markWorkOpened = () => {
      state.workOpenedAt = performance.now();
    };
    const tick = () => {
      const images = Array.from(
        document.querySelectorAll<HTMLImageElement>("img.inspection-figure__image"),
      );
      if (
        state.paintedAt === null &&
        images.length >= count &&
        images.every((image) => image.complete && image.naturalWidth > 0)
      ) {
        state.paintedAt = performance.now();
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }, SAMPLE_COUNT);

  const cdp = await context.newCDPSession(page);
  await cdp.send("Network.enable");

  // Cold first open: no browser cache and no derived thumbnails.
  await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
  const coldSince = Date.now();
  await gotoWorkspace(page, projectPath);
  const cold = await loadFirstOpen(page);
  cold.thumbs = await thumbnailStats(projectPath, coldSince);

  // Warm reload: all derived thumbnails now exist, cache enabled.
  await cdp.send("Network.setCacheDisabled", { cacheDisabled: false });
  const warmSince = Date.now();
  await page.reload({ waitUntil: "load" });
  await expect(page.getByRole("heading", { name: "專案總覽" })).toBeVisible({ timeout: 60_000 });
  const warm = await loadFirstOpen(page);
  warm.thumbs = await thumbnailStats(projectPath, warmSince);

  const result = {
    startedAt: new Date().toISOString(),
    sample: {
      description: "20 distinct 4000x3000 JPEGs, one figure usage each, derived deleted",
      materials: materialIds.length,
      images: sampleImages.map((image) => ({ name: image.name, bytes: image.bytes })),
    },
    cold,
    warm,
    generationsPerImage: cold.thumbs.fresh / materialIds.length,
    notes: [
      "paintedAfterWorkOpenMs is the wall time from clicking the work nav to the first frame with all 20 thumbnails decoded.",
      "cold.thumbs.fresh counts thumbnail files written after the load started; one per image is the ideal.",
      "maxConcurrentRequests is the peak overlap of PerformanceResourceTiming windows; 1 means fully serialized.",
      "warm.thumbs.fresh must be 0 and warm.transferBytes must be ~0 on a reload with the HTTP cache enabled.",
    ],
  };

  await fs.mkdir(OUTPUT_DIR, { recursive: true });
  const file = path.join(OUTPUT_DIR, `${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  await fs.writeFile(file, JSON.stringify(result, null, 2));
  console.log("IMAGE_FIRST_OPEN_PERF_RESULT_START");
  console.log(JSON.stringify(result, null, 2));
  console.log("IMAGE_FIRST_OPEN_PERF_RESULT_END");
  console.log(`saved: ${file}`);

  // Baseline before the fix: ~7 s to paint because 20 missing thumbnails were
  // decoded and encoded one at a time under the project lock. The gate sits
  // below that regression but above the locally observed 1.0-1.9 s: this
  // machine also runs a browser, an editor and other agents, so a single run
  // can spike when another process takes the CPU.
  expect(cold.paintedAfterWorkOpenMs, "cold first open to painted").not.toBeNull();
  expect(cold.paintedAfterWorkOpenMs ?? Number.POSITIVE_INFINITY).toBeLessThan(6_000);
  expect(cold.thumbs.fresh, "each image generates its thumbnail once").toBe(materialIds.length);
  expect(cold.maxConcurrentRequests, "thumbnail requests are concurrent").toBeGreaterThan(1);
  expect(warm.thumbs.fresh, "warm reload generates nothing").toBe(0);
  expect(warm.transferBytes, "warm reload transfers no images").toBeLessThan(1024);
});
