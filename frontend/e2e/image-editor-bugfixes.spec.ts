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
): Promise<void> {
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
    const content = document.querySelector("svg.image-editor-stage > g[transform]");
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
    (await page.locator("svg.image-editor-stage > g[transform]").getAttribute("transform")) ?? ""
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
    "svg.image-editor-stage > g > rect[stroke='#0969da'][stroke-dasharray]",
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
