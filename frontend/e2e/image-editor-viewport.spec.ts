import fs from "node:fs/promises";
import path from "node:path";
import zlib from "node:zlib";

import { expect, test, type Locator, type Page } from "@playwright/test";

import { createProject, gotoWorkspace, seedActiveStandard, seedCatalog } from "./seed-helpers";
import { openProjectInformation } from "./workspace-helpers";

/**
 * Real-browser acceptance for the image editor layout and gestures.
 *
 * The editor must fit 1280x720 and 1920x1080 without adding a page scrollbar or
 * scrolling inside the modal, keep the stage fully visible, and support a crop
 * drag and a rectangle drag. The canvas figure case also checks that closing the
 * editor updates the 52px thumbnail and that reopening the work keeps the edit.
 */

const parentRoot = path.resolve("test-results/e2e-image-editor");
const projectsRoot = path.join(parentRoot, "projects");
const photoPath = path.join(parentRoot, "photo.png");

const TEST_ITEM = {
  test_item_id: "6.1.1",
  name: "機體盤查",
  targets: ["UAV"],
  purpose: "確認機體外觀與隨附文件",
  method: "目視檢查與文件核對",
  criteria: ["外觀無損傷"],
  criteria_logic: "AND",
};

function crc32(buffer: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([length, body, crc]);
}

/** Build a real 640x480 RGB PNG so the upload pipeline has a usable photo. */
function makePhoto(width = 640, height = 480): Buffer {
  const stride = width * 3 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    const row = y * stride;
    raw[row] = 0;
    for (let x = 0; x < width; x += 1) {
      const offset = row + 1 + x * 3;
      raw[offset] = Math.round((x / width) * 255);
      raw[offset + 1] = Math.round((y / height) * 255);
      raw[offset + 2] = 160;
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  header[10] = 0;
  header[11] = 0;
  header[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", header),
    pngChunk("IDAT", zlib.deflateSync(raw, { level: 6 })),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

type ScrollMetrics = {
  documentOverflowY: number;
  documentOverflowX: number;
  viewportWidth: number;
  viewportHeight: number;
};

async function scrollMetrics(page: Page): Promise<ScrollMetrics> {
  return page.evaluate(() => {
    const root = document.documentElement;
    return {
      documentOverflowY: root.scrollHeight - root.clientHeight,
      documentOverflowX: root.scrollWidth - root.clientWidth,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
    };
  });
}

function boxOf(locator: Locator): Promise<{ x: number; y: number; width: number; height: number }> {
  return locator.boundingBox().then((box) => {
    expect(box).not.toBeNull();
    if (box === null) throw new Error("element has no bounding box");
    return box;
  });
}

async function expectEditorFitsViewport(page: Page, before: ScrollMetrics): Promise<void> {
  const after = await scrollMetrics(page);
  expect(after.documentOverflowY, "編輯器不得讓頁面多出垂直卷軸").toBeLessThanOrEqual(
    Math.max(0, before.documentOverflowY) + 1,
  );
  expect(after.documentOverflowX, "編輯器不得讓頁面多出水平卷軸").toBeLessThanOrEqual(
    Math.max(0, before.documentOverflowX) + 1,
  );

  const dialog = page.locator(".image-editor-modal .ant-modal-container");
  await expect(dialog).toBeVisible();
  const modal = await boxOf(dialog);
  expect(modal.x).toBeGreaterThanOrEqual(-1);
  expect(modal.y).toBeGreaterThanOrEqual(-1);
  expect(modal.x + modal.width).toBeLessThanOrEqual(after.viewportWidth + 1);
  expect(modal.y + modal.height).toBeLessThanOrEqual(after.viewportHeight + 1);

  for (const selector of [
    ".image-editor-modal .ant-modal-body",
    ".image-editor",
    ".image-editor-stage-wrap",
  ]) {
    const metrics = await page.locator(selector).evaluate((element) => ({
      scrollHeight: element.scrollHeight,
      clientHeight: element.clientHeight,
    }));
    expect(metrics.scrollHeight, `${selector} 不應出現垂直卷軸`).toBeLessThanOrEqual(
      metrics.clientHeight + 1,
    );
  }

  const stage = await boxOf(page.locator("svg.image-editor-stage"));
  expect(stage.width).toBeGreaterThan(200);
  expect(stage.height).toBeGreaterThan(120);
  expect(stage.x).toBeGreaterThanOrEqual(0);
  expect(stage.y).toBeGreaterThanOrEqual(0);
  expect(stage.x + stage.width).toBeLessThanOrEqual(after.viewportWidth + 1);
  expect(stage.y + stage.height).toBeLessThanOrEqual(after.viewportHeight + 1);
}

async function waitForEditor(page: Page): Promise<Locator> {
  const dialog = page.locator(".image-editor-modal");
  await expect(dialog).toBeVisible();
  const stage = page.locator("svg.image-editor-stage");
  await expect(stage).toBeVisible();
  await expect(stage).toHaveAttribute("viewBox", /\d/);
  // Let the ResizeObserver and the source-image load settle before measuring.
  await page.waitForTimeout(400);
  return dialog;
}

async function dragBy(page: Page, locator: Locator, dx: number, dy: number): Promise<void> {
  const box = await boxOf(locator);
  const startX = box.x + box.width / 2;
  const startY = box.y + box.height / 2;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX + dx, startY + dy, { steps: 8 });
  await page.mouse.up();
}

async function cropAndAnnotate(page: Page): Promise<void> {
  const stage = page.locator("svg.image-editor-stage");
  const stageBefore = await boxOf(stage);
  const viewBoxBefore = await stage.getAttribute("viewBox");
  expect(viewBoxBefore).not.toBeNull();
  const before = (viewBoxBefore ?? "").split(/\s+/).map(Number);

  const toolbar = page.locator(".image-editor-toolbar");
  await toolbar.getByRole("button", { name: "裁切" }).click();
  await expect(page.locator(".image-editor-cropbar")).toBeVisible();
  const stageInCrop = await boxOf(stage);
  expect(
    Math.abs(stageInCrop.width - stageBefore.width),
    `切到裁切模式舞台寬度不變（${stageBefore.width} -> ${stageInCrop.width}）`,
  ).toBeLessThanOrEqual(1);
  expect(
    Math.abs(stageInCrop.height - stageBefore.height),
    `切到裁切模式舞台高度不變（${stageBefore.height} -> ${stageInCrop.height}）`,
  ).toBeLessThanOrEqual(1);

  await dragBy(page, page.locator('[data-drag="crop-resize"][data-handle="se"]'), -40, -30);
  await toolbar.getByRole("button", { name: "選取" }).click();
  await expect(page.locator(".image-editor-cropbar")).toHaveCount(0);
  await expect
    .poll(async () => (await stage.getAttribute("viewBox")) ?? "")
    .not.toBe(viewBoxBefore ?? "");

  const viewBoxAfter = (await stage.getAttribute("viewBox")) ?? "";
  const after = viewBoxAfter.split(/\s+/).map(Number);
  expect(after[2], "裁切後顯示寬度應變小").toBeLessThan(before[2] ?? 0);
  expect(after[3], "裁切後顯示高度應變小").toBeLessThan(before[3] ?? 0);

  await toolbar.getByRole("button", { name: "矩形" }).click();
  await expect(page.getByText("在圖片上拖曳繪製矩形標註")).toBeVisible();
  const stageBox = await boxOf(stage);
  const centerX = stageBox.x + stageBox.width / 2;
  const centerY = stageBox.y + stageBox.height / 2;
  await page.mouse.move(centerX - 40, centerY - 30);
  await page.mouse.down();
  await page.mouse.move(centerX + 100, centerY + 70, { steps: 10 });
  await page.mouse.up();

  await expect(
    page.locator('svg.image-editor-stage rect[data-drag="annotation-move"]'),
  ).toHaveCount(1);
  await expect(page.locator(".image-editor-propertybar")).toBeVisible();
  await expect(
    page.locator(".image-editor-propertybar").getByRole("button", { name: "刪除標註" }),
  ).toBeVisible();
  const stageAfterDraw = await boxOf(stage);
  expect(Math.abs(stageAfterDraw.width - stageBefore.width)).toBeLessThanOrEqual(1);
  expect(Math.abs(stageAfterDraw.height - stageBefore.height)).toBeLessThanOrEqual(1);
}

async function seedProject(
  request: import("@playwright/test").APIRequestContext,
  standardKey: string,
  name: string,
) {
  await seedCatalog(request, {
    groupId: "e2e.editor.general",
    groupName: "E2E 圖片編輯一般",
    fieldId: "e2e.editor.client",
    fieldName: "委託單位",
    photoGroupId: "e2e.editor.photos",
    requiredPhotoGroups: 3,
  });
  const standardVersionId = await seedActiveStandard(
    request,
    `e2e-editor-${standardKey}`,
    "E2E 圖片編輯規範",
    [TEST_ITEM],
  );
  return createProject(request, standardVersionId, projectsRoot, name);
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
    await inspectionNav.getByRole("button", { name: "6 無人機系統" }).click();
  }
  await itemButton.click();
  await expect(page.getByRole("heading", { name: /測項 6\.1\.1 機體盤查・UAV/ })).toBeVisible();
}

function toolbarOf(page: Page): Locator {
  return page.getByRole("toolbar", { name: "畫布工具列" });
}

async function fitCanvas(page: Page): Promise<void> {
  await toolbarOf(page).getByRole("button", { name: "顯示全部" }).click();
  await page.waitForTimeout(200);
}

test.beforeAll(async () => {
  await fs.mkdir(parentRoot, { recursive: true });
  await fs.writeFile(photoPath, makePhoto());
});

test.afterAll(async () => {
  await fs.rm(parentRoot, { recursive: true, force: true });
});

for (const viewport of [
  { width: 1280, height: 720 },
  { width: 1920, height: 1080 },
]) {
  test(`專案照片編輯器在 ${viewport.width}x${viewport.height} 不捲動且裁切與標註可用`, async ({
    page,
    request,
  }) => {
    test.setTimeout(120_000);
    await page.setViewportSize(viewport);
    const projectPath = await seedProject(
      request,
      `viewport-${viewport.width}`,
      `圖片編輯-${viewport.width}`,
    );
    await gotoWorkspace(page, projectPath);
    await openProjectInformation(page);

    await page.getByLabel("選擇照片：UAV 正面").setInputFiles(photoPath);
    await expect(page.getByText("未儲存・新照片")).toBeVisible();
    await page.getByRole("button", { name: "儲存專案" }).click();
    await expect(page.getByText("專案已儲存")).toBeVisible();
    await expect(page.getByText("uav.front.png", { exact: true })).toBeVisible();

    const before = await scrollMetrics(page);
    const editPhoto = page.getByRole("button", { name: "編輯照片：UAV 正面" });
    await expect(editPhoto).toBeEnabled({ timeout: 15_000 });
    await editPhoto.click();
    await waitForEditor(page);

    await expectEditorFitsViewport(page, before);
    await cropAndAnnotate(page);

    await page.locator(".image-editor-toolbar").getByRole("button", { name: "關閉" }).click();
    await expect(page.locator(".image-editor-modal")).toHaveCount(0);

    const previewAnnotation = page.locator(
      ".project-photo-preview-button svg rect[data-annotation-id]",
    );
    await expect(previewAnnotation).toHaveCount(1);

    await page.reload();
    await expect(page.getByRole("navigation", { name: "專案主導覽" })).toBeVisible();
    await openProjectInformation(page);
    await expect(
      page.locator(".project-photo-preview-button svg rect[data-annotation-id]"),
    ).toHaveCount(1);
  });
}

test("畫布圖組縮圖開啟編輯器、標註、關閉後縮圖更新且重開保留", async ({ page, request }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 720 });
  const projectPath = await seedProject(request, "canvas", "圖片編輯-畫布");
  await gotoWorkspace(page, projectPath);
  await gotoSection(page, "檢測作業");
  await openWorkItem(page, "機體盤查");

  await toolbarOf(page).getByRole("button", { name: "新增情境" }).click();
  await expect(page.locator(".inspection-canvas-scenario")).toHaveCount(1);
  await fitCanvas(page);
  await page
    .locator(".inspection-canvas-scenario")
    .getByRole("button", { name: "新增第一個步驟" })
    .click();
  const operation = page.locator(".inspection-canvas-node--operation");
  await expect(operation).toHaveCount(1);
  await fitCanvas(page);

  await operation.getByRole("button", { name: "新增圖組" }).click();
  const figureDrop = operation.locator(".inspection-figure__drop");
  await expect(figureDrop).toHaveCount(1);
  await fitCanvas(page);
  const uploadResponse = page.waitForResponse(
    (response) => response.url().includes("/api/inspection-work/materials/upload"),
    { timeout: 30_000 },
  );
  await figureDrop.evaluate(
    (element, bytes: number[]) => {
      const file = new File([new Uint8Array(bytes)], "畫布編輯照片.png", { type: "image/png" });
      const transfer = new DataTransfer();
      transfer.items.add(file);
      element.dispatchEvent(
        new ClipboardEvent("paste", {
          bubbles: true,
          cancelable: true,
          clipboardData: transfer,
        }),
      );
    },
    Array.from(await fs.readFile(photoPath)),
  );
  expect((await uploadResponse).ok()).toBeTruthy();
  await expect(operation.locator(".inspection-figure__image")).toHaveCount(1);
  await fitCanvas(page);

  await operation.getByRole("button", { name: "編輯圖片" }).click();
  await waitForEditor(page);
  await expect(
    page.locator('svg.image-editor-stage rect[data-drag="annotation-move"]'),
  ).toHaveCount(0);
  await page.locator(".image-editor-toolbar").getByRole("button", { name: "矩形" }).click();
  const stage = page.locator("svg.image-editor-stage");
  const stageBox = await boxOf(stage);
  const centerX = stageBox.x + stageBox.width / 2;
  const centerY = stageBox.y + stageBox.height / 2;
  await page.mouse.move(centerX - 60, centerY - 40);
  await page.mouse.down();
  await page.mouse.move(centerX + 120, centerY + 90, { steps: 12 });
  await page.mouse.up();
  await expect(
    page.locator('svg.image-editor-stage rect[data-drag="annotation-move"]'),
  ).toHaveCount(1);
  // A successful figure autosave must leave both the editor tag and the work
  // header saved, not just the autosave coordinator.
  await expect(page.locator(".image-editor-save")).toContainText("已儲存", { timeout: 10_000 });

  // Crop on the canvas path too: shrink the frame and apply it before closing.
  await page.locator(".image-editor-toolbar").getByRole("button", { name: "裁切" }).click();
  await expect(page.locator(".image-editor-cropbar")).toBeVisible();
  await dragBy(page, page.locator('[data-drag="crop-resize"][data-handle="se"]'), -60, -45);
  await page.locator(".image-editor-toolbar").getByRole("button", { name: "選取" }).click();

  await page.locator(".image-editor-toolbar").getByRole("button", { name: "關閉" }).click();
  await expect(page.locator(".image-editor-modal")).toHaveCount(0);
  await expect(operation.locator(".inspection-figure svg rect[data-annotation-id]")).toHaveCount(1);
  // The 52px thumbnail now projects the crop instead of the full source.
  const thumbnail = operation.locator(".inspection-figure svg.inspection-figure__image");
  await expect(thumbnail).toHaveCount(1);
  const croppedView = ((await thumbnail.getAttribute("viewBox")) ?? "").split(/\s+/).map(Number);
  expect(croppedView[2], "關閉後縮圖應反映裁切後的寬度").toBeLessThan(640);
  expect(croppedView[3], "關閉後縮圖應反映裁切後的高度").toBeLessThan(480);

  await page.reload();
  await expect(page.getByRole("navigation", { name: "專案主導覽" })).toBeVisible();
  await gotoSection(page, "檢測作業");
  await openWorkItem(page, "機體盤查");
  await fitCanvas(page);
  await expect(
    page.locator(
      ".inspection-canvas-node--operation .inspection-figure svg rect[data-annotation-id]",
    ),
  ).toHaveCount(1);
  await page
    .locator(".inspection-canvas-node--operation")
    .getByRole("button", { name: "編輯圖片" })
    .click();
  await waitForEditor(page);
  await expect(
    page.locator('svg.image-editor-stage rect[data-drag="annotation-move"]'),
  ).toHaveCount(1);
});
