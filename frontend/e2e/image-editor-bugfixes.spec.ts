import fs from "node:fs/promises";
import path from "node:path";

import { expect, test, type APIRequestContext, type Locator, type Page } from "@playwright/test";

import { createProject, gotoWorkspace, seedActiveStandard, seedCatalog } from "./seed-helpers";
import { openProjectInformation } from "./workspace-helpers";

/** Regressions for the three editor bugs reported after the image pipeline work.

  The project photo is a 640x480 JPEG with EXIF orientation 6, so the browser
  presents it as a 480x640 portrait. The asymmetric colour blocks make a wrong
  orientation or a dropped transform obvious in a screenshot, while the
  assertions compare real rendered geometry.

  * Rotating must not drop the content transform, so an annotation's red
    rectangle and its dashed selection chrome have to coincide.
  * Rotating has to pivot the content about the crop centre, so the framed
    content point stays where the user left it.
  * Dragging inside the crop frame moves the frame, never the picture.
*/

const parentRoot = path.resolve("test-results/e2e-editor-bugfixes");
const projectsRoot = path.join(parentRoot, "projects");

const TEST_ITEM = {
  test_item_id: "6.1.1",
  name: "機體盤查",
  targets: ["UAV"],
  purpose: "確認機體外觀與隨附文件",
  method: "目視檢查與文件核對",
  criteria: ["外觀無損傷"],
  criteria_logic: "AND",
};

/** Insert an EXIF APP1 orientation tag after the JPEG SOI marker. */
function withExifOrientation(jpeg: Buffer, orientation: number): Buffer {
  const app1 = Buffer.alloc(36);
  app1[0] = 0xff;
  app1[1] = 0xe1;
  app1.writeUInt16BE(34, 2);
  app1.write("Exif\0\0", 4, "binary");
  const tiff = 10;
  app1.write("II", tiff, "binary");
  app1.writeUInt16LE(42, tiff + 2);
  app1.writeUInt32LE(8, tiff + 4);
  app1.writeUInt16LE(1, tiff + 8);
  app1.writeUInt16LE(0x0112, tiff + 10);
  app1.writeUInt16LE(3, tiff + 12);
  app1.writeUInt32LE(1, tiff + 14);
  app1.writeUInt16LE(orientation, tiff + 18);
  app1.writeUInt32LE(0, tiff + 22);
  return Buffer.concat([jpeg.subarray(0, 2), app1, jpeg.subarray(2)]);
}

async function makeExifPhoto(page: Page): Promise<Buffer> {
  const base64 = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 640;
    canvas.height = 480;
    const context = canvas.getContext("2d");
    if (context === null) throw new Error("no 2d context");
    context.fillStyle = "#d9e2ec";
    context.fillRect(0, 0, 640, 480);
    // Asymmetric pattern: red top-left, green bottom-right, blue centre.
    context.fillStyle = "#ff0000";
    context.fillRect(20, 20, 180, 120);
    context.fillStyle = "#00aa00";
    context.fillRect(440, 340, 180, 120);
    context.fillStyle = "#0000ff";
    context.fillRect(280, 210, 80, 60);
    return canvas.toDataURL("image/jpeg", 0.92).split(",")[1] ?? "";
  });
  return withExifOrientation(Buffer.from(base64, "base64"), 6);
}

async function seedProject(request: APIRequestContext, key: string): Promise<string> {
  await seedCatalog(request, {
    groupId: "e2e.bugfix.general",
    groupName: "E2E 編輯器修正",
    fieldId: "e2e.bugfix.client",
    fieldName: "委託單位",
    photoGroupId: "e2e.bugfix.photos",
    requiredPhotoGroups: 3,
  });
  const standardVersionId = await seedActiveStandard(
    request,
    `e2e-editor-bugfix-${key}`,
    "E2E 編輯器修正規範",
    [TEST_ITEM],
  );
  return createProject(request, standardVersionId, projectsRoot, `編輯器修正-${key}`);
}

async function openProjectPhoto(
  page: Page,
  request: APIRequestContext,
  key: string,
): Promise<string> {
  const projectPath = await seedProject(request, key);
  await gotoWorkspace(page, projectPath);
  await openProjectInformation(page);
  await page.getByLabel("選擇照片：UAV 正面").setInputFiles({
    name: "portrait-exif.jpg",
    mimeType: "image/jpeg",
    buffer: await makeExifPhoto(page),
  });
  await expect(page.getByText("未儲存・新照片")).toBeVisible();
  await page.getByRole("button", { name: "儲存專案" }).click();
  await expect(page.getByText("專案已儲存")).toBeVisible();

  const editPhoto = page.getByRole("button", { name: "編輯照片：UAV 正面" });
  await expect(editPhoto).toBeEnabled({ timeout: 15_000 });
  await editPhoto.click();
  const dialog = page.locator(".image-editor-modal");
  await expect(dialog).toBeVisible();
  const stage = page.locator("svg.image-editor-stage");
  await expect(stage).toHaveAttribute("viewBox", /\d/);
  await page.waitForTimeout(500);
  return projectPath;
}

async function drag(
  page: Page,
  fromX: number,
  fromY: number,
  dx: number,
  dy: number,
): Promise<void> {
  await page.mouse.move(fromX, fromY);
  await page.mouse.down();
  await page.mouse.move(fromX + dx, fromY + dy, { steps: 10 });
  await page.mouse.up();
}

async function dragLocator(page: Page, locator: Locator, dx: number, dy: number): Promise<void> {
  const box = await locator.boundingBox();
  if (box === null) throw new Error("element has no bounding box");
  await drag(page, box.x + box.width / 2, box.y + box.height / 2, dx, dy);
}

async function enterCrop(page: Page): Promise<void> {
  await page.locator(".image-editor-toolbar").getByRole("button", { name: "裁切" }).click();
  await expect(page.locator(".image-editor-cropbar")).toBeVisible();
}

async function leaveCrop(page: Page): Promise<void> {
  await page.locator(".image-editor-toolbar").getByRole("button", { name: "選取" }).click();
  await expect(page.locator(".image-editor-cropbar")).toHaveCount(0);
}

function cropFrame(page: Page): Locator {
  return page.locator('svg.image-editor-stage rect[data-drag="crop-move"]');
}

/** Rendered screen box (unaffected by stroke width) of one SVG element. */
async function screenBox(locator: Locator): Promise<[number, number, number, number]> {
  return locator.evaluate((element) => {
    const graphics = element as SVGGraphicsElement;
    const bbox = graphics.getBBox();
    const matrix = graphics.getScreenCTM();
    if (matrix === null) throw new Error("no screen matrix");
    const points = [
      new DOMPoint(bbox.x, bbox.y),
      new DOMPoint(bbox.x + bbox.width, bbox.y),
      new DOMPoint(bbox.x + bbox.width, bbox.y + bbox.height),
      new DOMPoint(bbox.x, bbox.y + bbox.height),
    ].map((point) => point.matrixTransform(matrix));
    return [
      Math.min(...points.map((point) => point.x)),
      Math.min(...points.map((point) => point.y)),
      Math.max(...points.map((point) => point.x)),
      Math.max(...points.map((point) => point.y)),
    ] as [number, number, number, number];
  });
}

/** Content-space point currently under the crop frame centre. */
async function cropCentreContentPoint(page: Page): Promise<{ x: number; y: number }> {
  return page.evaluate(() => {
    const frame = document.querySelector('svg.image-editor-stage rect[data-drag="crop-move"]');
    const content = document.querySelector("svg.image-editor-stage g[transform]");
    if (!(frame instanceof SVGGraphicsElement) || !(content instanceof SVGGraphicsElement)) {
      throw new Error("crop frame or content group missing");
    }
    const x = Number(frame.getAttribute("x"));
    const y = Number(frame.getAttribute("y"));
    const width = Number(frame.getAttribute("width"));
    const height = Number(frame.getAttribute("height"));
    const onScreen = new DOMPoint(x + width / 2, y + height / 2).matrixTransform(
      frame.getScreenCTM()!,
    );
    const point = onScreen.matrixTransform(content.getScreenCTM()!.inverse());
    return { x: point.x, y: point.y };
  });
}

async function contentTransform(page: Page): Promise<string> {
  return (
    (await page.locator("svg.image-editor-stage g[transform]").getAttribute("transform")) ?? ""
  );
}

test.beforeAll(async () => {
  await fs.mkdir(parentRoot, { recursive: true });
});

test.afterAll(async () => {
  await fs.rm(parentRoot, { recursive: true, force: true });
});

test("旋轉後標註紅框與選取框重合，且自動儲存成功", async ({ page, request }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 720 });
  await openProjectPhoto(page, request, "rotate-annotation");

  // Rotate first: the invalid scale-with-centre transform used to be dropped by
  // the browser, leaving the annotation in content space and the selection in
  // plane space.
  await enterCrop(page);
  await page.locator(".image-editor-cropbar").getByRole("button", { name: "右轉 90 度" }).click();
  await leaveCrop(page);

  const stage = page.locator("svg.image-editor-stage");
  const stageBox = await stage.boundingBox();
  if (stageBox === null) throw new Error("no stage");
  // Autosave path: the gesture's debounce writes only this photo's edit.
  const save = page.waitForResponse(
    (response) =>
      response.url().includes("/api/projects/photos/edit") && response.request().method() === "PUT",
  );
  await page.locator(".image-editor-toolbar").getByRole("button", { name: "矩形" }).click();
  await drag(
    page,
    stageBox.x + stageBox.width / 2 - 60,
    stageBox.y + stageBox.height / 2 - 40,
    140,
    120,
  );

  const annotation = page.locator('svg.image-editor-stage rect[data-drag="annotation-move"]');
  const selection = page.locator(
    "svg.image-editor-stage g > rect[stroke='#0969da'][stroke-dasharray]",
  );
  await expect(annotation).toHaveCount(1);
  await expect(selection).toHaveCount(1);

  const [ax, ay, ax2, ay2] = await screenBox(annotation);
  const [sx, sy, sx2, sy2] = await screenBox(selection);
  expect(Math.abs(ax - sx), "標註紅框與選取框左緣應重合").toBeLessThan(0.5);
  expect(Math.abs(ay - sy), "標註紅框與選取框上緣應重合").toBeLessThan(0.5);
  expect(Math.abs(ax2 - ax - (sx2 - sx)), "標註紅框與選取框寬度應相同").toBeLessThan(0.5);
  expect(Math.abs(ay2 - ay - (sy2 - sy)), "標註紅框與選取框高度應相同").toBeLessThan(0.5);

  const response = await save;
  expect(response.ok()).toBeTruthy();
  await expect(page.locator(".image-editor-save")).toContainText("已儲存");
});

test("旋轉以裁切中心為軸，框住的內容不會跳出畫面", async ({ page, request }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 720 });
  await openProjectPhoto(page, request, "rotate-centre");

  await enterCrop(page);
  // The south-east handle anchors the top-left corner, so the shrunk crop
  // centre is well away from the image centre.
  await dragLocator(page, page.locator('[data-drag="crop-resize"][data-handle="se"]'), -120, -100);

  const before = await cropCentreContentPoint(page);
  await page.locator(".image-editor-cropbar").getByRole("button", { name: "右轉 90 度" }).click();
  const after = await cropCentreContentPoint(page);

  expect(after.x, "旋轉後裁切中心仍對應同一個內容 x").toBeCloseTo(before.x, 0);
  expect(after.y, "旋轉後裁切中心仍對應同一個內容 y").toBeCloseTo(before.y, 0);
});

test("框內拖曳移動裁切框，不平移圖片", async ({ page, request }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 720 });
  await openProjectPhoto(page, request, "crop-drag");

  await enterCrop(page);
  await dragLocator(page, page.locator('[data-drag="crop-resize"][data-handle="se"]'), -120, -100);

  const transformBefore = await contentTransform(page);
  const cropBefore = await cropFrame(page).boundingBox();
  if (cropBefore === null) throw new Error("no crop frame");

  // Start well inside the frame, away from the centre handle.
  await drag(
    page,
    cropBefore.x + cropBefore.width * 0.7,
    cropBefore.y + cropBefore.height * 0.6,
    60,
    40,
  );

  expect(await contentTransform(page), "框內拖曳不得平移圖片").toBe(transformBefore);
  const cropAfter = await cropFrame(page).boundingBox();
  if (cropAfter === null) throw new Error("no crop frame");
  expect(
    Math.abs(cropAfter.x - cropBefore.x) + Math.abs(cropAfter.y - cropBefore.y),
    "框內拖曳應移動裁切框",
  ).toBeGreaterThan(1);
});

/**
 * The save-failure message used to be inserted between the toolbar and the
 * stage, so flipping into the failed state shortened the stage and moved the
 * picture. The stage box, not just its content, has to be identical across the
 * saved and failed states at both supported viewport sizes.
 */
for (const viewport of [
  { width: 1280, height: 720 },
  { width: 1920, height: 1080 },
]) {
  test(`儲存失敗橫幅不改變舞台範圍 ${viewport.width}x${viewport.height}`, async ({
    page,
    request,
  }) => {
    test.setTimeout(120_000);
    await page.setViewportSize(viewport);
    await openProjectPhoto(page, request, `save-fail-${viewport.width}`);

    const stageWrap = page.locator(".image-editor-stage-wrap");
    const stage = page.locator("svg.image-editor-stage");
    const beforeWrap = await stageWrap.boundingBox();
    const beforeStage = await stage.boundingBox();
    if (beforeWrap === null || beforeStage === null) throw new Error("no stage box");

    await page.route("**/api/projects/photos/edit", async (route) => {
      if (route.request().method() !== "PUT") {
        await route.continue();
        return;
      }
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ code: "inspection_work_save_failed", message: "forced failure" }),
      });
    });

    // One finished gesture schedules the autosave that now fails.
    await page.locator(".image-editor-toolbar").getByRole("button", { name: "矩形" }).click();
    await drag(
      page,
      beforeStage.x + beforeStage.width / 2 - 60,
      beforeStage.y + beforeStage.height / 2 - 40,
      140,
      120,
    );
    await expect(page.locator(".image-editor-error")).toBeVisible({ timeout: 10_000 });
    await expect(page.locator(".image-editor-save")).toContainText("儲存失敗");

    const afterWrap = await stageWrap.boundingBox();
    const afterStage = await stage.boundingBox();
    if (afterWrap === null || afterStage === null) throw new Error("stage box vanished");

    for (const [name, before, after] of [
      ["舞台外框", beforeWrap, afterWrap],
      ["舞台", beforeStage, afterStage],
    ] as const) {
      expect(Math.abs(after.x - before.x), `${name} x 不變`).toBeLessThan(0.5);
      expect(Math.abs(after.y - before.y), `${name} y 不變`).toBeLessThan(0.5);
      expect(Math.abs(after.width - before.width), `${name} 寬度不變`).toBeLessThan(0.5);
      expect(Math.abs(after.height - before.height), `${name} 高度不變`).toBeLessThan(0.5);
    }
    await page.unroute("**/api/projects/photos/edit");
  });
}

/** Resolve a plain (untransformed) clip rect applied to the stage, if any. */
async function stageViewClip(page: Page): Promise<number[] | null> {
  return page.evaluate(() => {
    const stage = document.querySelector("svg.image-editor-stage");
    if (!(stage instanceof SVGSVGElement)) return null;
    for (const group of Array.from(stage.querySelectorAll(":scope > g[clip-path]"))) {
      const value = group.getAttribute("clip-path") ?? "";
      const match = /^url\(#(.+)\)$/.exec(value);
      if (match === null) continue;
      const clip = stage.querySelector(`clipPath[id="${match[1]}"] rect`);
      if (!(clip instanceof SVGRectElement) || clip.hasAttribute("transform")) continue;
      return ["x", "y", "width", "height"].map((name) => Number(clip.getAttribute(name)));
    }
    return null;
  });
}

test("套用裁切後只顯示裁切框圈住的區域", async ({ page, request }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 720 });
  await openProjectPhoto(page, request, "crop-applied-view");

  await enterCrop(page);
  // An off-centre crop: shrink from the south-east, then move the frame.
  await dragLocator(page, page.locator('[data-drag="crop-resize"][data-handle="se"]'), -170, -130);
  const frame = await cropFrame(page).boundingBox();
  if (frame === null) throw new Error("no crop frame");
  await drag(page, frame.x + frame.width * 0.65, frame.y + frame.height * 0.65, 70, 45);
  // A small rotation and a flip make the applied view collide with the
  // letterbox margins if it is not clipped to the crop window.
  const slider = page.getByRole("slider", { name: "角度" });
  await slider.focus();
  await page.keyboard.press("ArrowRight");
  await page.locator(".image-editor-cropbar").getByRole("button", { name: "水平翻轉" }).click();
  await page.waitForTimeout(300);

  const cropRect = await cropFrame(page).evaluate((element) => ({
    x: Number(element.getAttribute("x")),
    y: Number(element.getAttribute("y")),
    width: Number(element.getAttribute("width")),
    height: Number(element.getAttribute("height")),
  }));

  await leaveCrop(page);
  const stage = page.locator("svg.image-editor-stage");
  const viewBox = ((await stage.getAttribute("viewBox")) ?? "").split(/\s+/).map(Number);
  expect(viewBox[0]).toBeCloseTo(cropRect.x, 2);
  expect(viewBox[1]).toBeCloseTo(cropRect.y, 2);
  expect(viewBox[2]).toBeCloseTo(cropRect.width, 2);
  expect(viewBox[3]).toBeCloseTo(cropRect.height, 2);

  // The viewBox alone is not enough: with xMidYMid meet the SVG viewport can
  // be wider than the crop and paint content into the empty margins. The
  // stage content must be clipped to exactly the crop window.
  const clip = await stageViewClip(page);
  expect(clip).not.toBeNull();
  expect(clip![0]).toBeCloseTo(cropRect.x, 2);
  expect(clip![1]).toBeCloseTo(cropRect.y, 2);
  expect(clip![2]).toBeCloseTo(cropRect.width, 2);
  expect(clip![3]).toBeCloseTo(cropRect.height, 2);

  // Closing waits for the autosave; reopening and reloading read that state.
  await page.locator(".image-editor-toolbar").getByRole("button", { name: "關閉" }).click();
  await expect(page.locator(".image-editor-modal")).toHaveCount(0);
  const reopen = page.getByRole("button", { name: "編輯照片：UAV 正面" });
  await expect(reopen).toBeVisible();
  await reopen.click();
  await expect(page.locator("svg.image-editor-stage")).toHaveAttribute("viewBox", /\d/);
  await page.waitForTimeout(300);
  const reopenedView = ((await stage.getAttribute("viewBox")) ?? "").split(/\s+/).map(Number);
  expect(reopenedView[0]).toBeCloseTo(cropRect.x, 2);
  expect(reopenedView[1]).toBeCloseTo(cropRect.y, 2);
  expect(reopenedView[2]).toBeCloseTo(cropRect.width, 2);
  expect(reopenedView[3]).toBeCloseTo(cropRect.height, 2);
  await page.locator(".image-editor-toolbar").getByRole("button", { name: "關閉" }).click();
  await expect(page.locator(".image-editor-modal")).toHaveCount(0);

  await page.reload();
  await expect(page.getByRole("navigation", { name: "專案主導覽" })).toBeVisible();
  await openProjectInformation(page);
  const reloaded = page.getByRole("button", { name: "編輯照片：UAV 正面" });
  await expect(reloaded).toBeVisible();
  await reloaded.click();
  await expect(page.locator("svg.image-editor-stage")).toHaveAttribute("viewBox", /\d/);
  await page.waitForTimeout(300);
  const reloadedView = ((await stage.getAttribute("viewBox")) ?? "").split(/\s+/).map(Number);
  expect(reloadedView[0]).toBeCloseTo(cropRect.x, 2);
  expect(reloadedView[1]).toBeCloseTo(cropRect.y, 2);
  expect(reloadedView[2]).toBeCloseTo(cropRect.width, 2);
  expect(reloadedView[3]).toBeCloseTo(cropRect.height, 2);
});

test("專案照片自動儲存後預覽仍在、可點開並保留標註", async ({ page, request }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 720 });
  const projectPath = await openProjectPhoto(page, request, "photo-preview-reopen");

  // One crop and one annotation: both go through the per-photo autosave.
  await enterCrop(page);
  await dragLocator(page, page.locator('[data-drag="crop-resize"][data-handle="se"]'), -90, -70);
  await leaveCrop(page);
  const stage = page.locator("svg.image-editor-stage");
  const stageBox = await stage.boundingBox();
  if (stageBox === null) throw new Error("no stage");
  const save = page.waitForResponse(
    (response) =>
      response.url().includes("/api/projects/photos/edit") && response.request().method() === "PUT",
  );
  await page.locator(".image-editor-toolbar").getByRole("button", { name: "矩形" }).click();
  await drag(
    page,
    stageBox.x + stageBox.width / 2 - 60,
    stageBox.y + stageBox.height / 2 - 40,
    140,
    110,
  );
  expect((await save).ok()).toBeTruthy();
  await expect(page.locator(".image-editor-save")).toContainText("已儲存", { timeout: 10_000 });
  // A successful per-photo save is not a project-level unsaved change.
  await expect(page.locator(".app-header-save")).toContainText("已儲存");

  const opened = await request.post("/api/projects/open", { data: { path: projectPath } });
  expect(opened.ok()).toBeTruthy();
  const stored = (await opened.json()) as {
    photo_edits?: Record<string, Record<string, { annotations?: unknown[] }>>;
  };
  expect(stored.photo_edits?.["uav.photos"]?.["uav.front"]?.annotations).toHaveLength(1);

  await page.locator(".image-editor-toolbar").getByRole("button", { name: "關閉" }).click();
  await expect(page.locator(".image-editor-modal")).toHaveCount(0);

  const preview = page.getByRole("button", { name: "編輯照片：UAV 正面" });
  await expect(preview).toBeVisible();
  const previewBox = await preview.boundingBox();
  if (previewBox === null) throw new Error("preview has no box");
  expect(previewBox.width).toBeGreaterThan(20);
  expect(previewBox.height).toBeGreaterThan(20);

  const previewSvg = preview.locator("svg.project-photo-preview");
  await expect(previewSvg).toBeVisible();
  const svgBox = await previewSvg.boundingBox();
  if (svgBox === null) throw new Error("preview svg has no box");
  expect(svgBox.width).toBeGreaterThan(20);
  expect(svgBox.height).toBeGreaterThan(20);
  const href = await previewSvg
    .locator("image")
    .evaluate((element) => (element as SVGImageElement).href.baseVal);
  const content = await page.request.get(href);
  expect(content.status()).toBe(200);

  await preview.click();
  await expect(page.locator(".image-editor-modal")).toBeVisible();
  await expect(
    page.locator('svg.image-editor-stage rect[data-drag="annotation-move"]'),
  ).toHaveCount(1);
});

/** Client point for one plane coordinate, honoring the stage's meet fit. */
async function stagePoint(page: Page, x: number, y: number): Promise<{ x: number; y: number }> {
  const stage = page.locator("svg.image-editor-stage");
  const box = await stage.boundingBox();
  const view = ((await stage.getAttribute("viewBox")) ?? "").split(/\s+/).map(Number);
  if (box === null) throw new Error("no stage box");
  const scale = Math.min(box.width / (view[2] ?? 1), box.height / (view[3] ?? 1));
  return {
    x: box.x + (box.width - (view[2] ?? 1) * scale) / 2 + (x - (view[0] ?? 0)) * scale,
    y: box.y + (box.height - (view[3] ?? 1) * scale) / 2 + (y - (view[1] ?? 0)) * scale,
  };
}

test("裁切外的標註可從提示切回裁切模式拖回範圍內", async ({ page, request }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 720 });
  await openProjectPhoto(page, request, "annotation-recover");

  // Draw an annotation in the top-left, then crop it out from that corner.
  const save = page.waitForResponse(
    (response) =>
      response.url().includes("/api/projects/photos/edit") && response.request().method() === "PUT",
  );
  await page.locator(".image-editor-toolbar").getByRole("button", { name: "矩形" }).click();
  const drawStart = await stagePoint(page, 40, 40);
  const drawEnd = await stagePoint(page, 170, 150);
  await page.mouse.move(drawStart.x, drawStart.y);
  await page.mouse.down();
  await page.mouse.move(drawEnd.x, drawEnd.y, { steps: 10 });
  await page.mouse.up();
  await expect(
    page.locator('svg.image-editor-stage rect[data-drag="annotation-move"]'),
  ).toHaveCount(1);
  expect((await save).ok()).toBeTruthy();
  await expect(page.locator(".image-editor-save")).toContainText("已儲存", { timeout: 10_000 });

  await enterCrop(page);
  const northWest = await stagePoint(page, 0, 0);
  const shrink = await stagePoint(page, 320, 260);
  await drag(page, northWest.x, northWest.y, shrink.x - northWest.x, shrink.y - northWest.y);
  await expect
    .poll(async () => Number(await cropFrame(page).getAttribute("x")))
    .toBeGreaterThan(250);
  await leaveCrop(page);

  await expect(page.getByText("有 1 個標註位於裁切範圍外")).toBeVisible();
  await page.getByRole("button", { name: "前往裁切模式" }).click();
  await expect(page.locator(".image-editor-cropbar")).toBeVisible();

  const annotation = page.locator('svg.image-editor-stage rect[data-drag="annotation-move"]');
  await expect(annotation).toHaveCount(1);
  const cropBefore = await cropFrame(page).evaluate((element) => ({
    x: element.getAttribute("x"),
    y: element.getAttribute("y"),
    width: element.getAttribute("width"),
    height: element.getAttribute("height"),
  }));
  // The annotation takes the gesture over the crop frame: the frame stays put.
  const from = await stagePoint(page, 105, 95);
  const to = await stagePoint(page, 520, 400);
  await drag(page, from.x, from.y, to.x - from.x, to.y - from.y);
  const cropAfter = await cropFrame(page).evaluate((element) => ({
    x: element.getAttribute("x"),
    y: element.getAttribute("y"),
    width: element.getAttribute("width"),
    height: element.getAttribute("height"),
  }));
  expect(cropAfter).toEqual(cropBefore);

  await leaveCrop(page);
  await expect(page.getByText("有 1 個標註位於裁切範圍外")).toHaveCount(0);
  await expect(annotation).toHaveCount(1);
});
