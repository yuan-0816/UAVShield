import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import "../i18n";
import type { ImageEditState } from "../api/inspectionWork";
import { InspectionImageEditor, type ImageEditorSaveState } from "./InspectionImageEditor";
import {
  normalizeEditState,
  planeToContent,
  transformedBounds,
  type EditState,
} from "./imageEditState";

vi.setConfig({ testTimeout: 15000 });

function fixture(overrides: Partial<EditState> = {}): EditState {
  return {
    source_width: 800,
    source_height: 600,
    crop: { x: 0, y: 0, width: 800, height: 600 },
    rotation: 0,
    scale: 1,
    translate: { x: 0, y: 0 },
    flip_x: false,
    flip_y: false,
    annotations: [],
    ...overrides,
  };
}

function renderEditor(
  overrides: {
    initialEdit?: ImageEditState | null;
    saveState?: ImageEditorSaveState;
  } = {},
) {
  const onCommit = vi.fn();
  const onClose = vi.fn(async () => true);
  render(
    <InspectionImageEditor
      name="證據.png"
      contentUrl="blob:evidence"
      initialEdit={overrides.initialEdit === undefined ? fixture() : overrides.initialEdit}
      saveState={overrides.saveState ?? "saved"}
      onCommit={onCommit}
      onRetrySave={() => {}}
      onClose={onClose}
    />,
  );
  const dialog = screen.getByRole("dialog");
  return { dialog, onCommit, onClose };
}

function lastCommit(onCommit: ReturnType<typeof vi.fn>): EditState {
  const calls = onCommit.mock.calls;
  return calls[calls.length - 1]![0] as EditState;
}

function stage(dialog: HTMLElement): SVGSVGElement {
  const svg = dialog.querySelector("svg.image-editor-stage");
  if (!(svg instanceof SVGSVGElement)) {
    throw new Error("stage not rendered");
  }
  return svg;
}

function numbers(value: string | null): number[] {
  return (value ?? "").trim().split(/\s+/).map(Number);
}

/** Plane point -> client point for the jsdom fallback stage (900x520). */
function clientPoint(x: number, y: number): { clientX: number; clientY: number } {
  const width = 900;
  const height = 520;
  const view = { x: 0, y: 0, width: 800, height: 600 };
  const scale = Math.min(width / view.width, height / view.height);
  const offsetX = (width - view.width * scale) / 2;
  const offsetY = (height - view.height * scale) / 2;
  return { clientX: offsetX + (x - view.x) * scale, clientY: offsetY + (y - view.y) * scale };
}

function dragOnStage(
  element: Element,
  from: { x: number; y: number },
  to: { x: number; y: number },
  altKey = false,
): void {
  const start = clientPoint(from.x, from.y);
  const end = clientPoint(to.x, to.y);
  fireEvent.mouseDown(element, start);
  fireEvent.mouseMove(window, { ...end, altKey });
  fireEvent.mouseUp(window);
}

/** Plane point -> client point using the stage's current viewBox. */
function clientPointInView(
  stageElement: SVGSVGElement,
  x: number,
  y: number,
): { clientX: number; clientY: number } {
  const viewBox = numbers(stageElement.getAttribute("viewBox"));
  const width = 900;
  const height = 520;
  const scale = Math.min(width / (viewBox[2] ?? 1), height / (viewBox[3] ?? 1));
  const offsetX = (width - (viewBox[2] ?? 1) * scale) / 2;
  const offsetY = (height - (viewBox[3] ?? 1) * scale) / 2;
  return {
    clientX: offsetX + (x - (viewBox[0] ?? 0)) * scale,
    clientY: offsetY + (y - (viewBox[1] ?? 0)) * scale,
  };
}

async function drawRect(
  user: ReturnType<typeof userEvent.setup>,
  dialog: HTMLElement,
  from: { x: number; y: number },
  to: { x: number; y: number },
): Promise<void> {
  await user.click(within(dialog).getByRole("button", { name: "矩形" }));
  dragOnStage(stage(dialog), from, to);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("編輯器工作區版面", () => {
  it("工具列只有圖示與可讀名稱，懸停顯示名稱，且沒有數值輸入框", async () => {
    const user = userEvent.setup();
    const { dialog } = renderEditor();

    const names = ["選取", "裁切", "矩形", "復原", "重做", "重設圖片變換", "關閉"];
    for (const name of names) {
      const button = within(dialog).getByRole("button", { name });
      expect(button).toBeInTheDocument();
      // Icon-only: the readable name lives in aria-label, not visible text.
      expect(button.textContent).toBe("");
    }

    await user.hover(within(dialog).getByRole("button", { name: "裁切" }));
    const tooltips = await within(document.body).findAllByText("裁切");
    expect(tooltips.length).toBeGreaterThanOrEqual(1);

    // Tickets 07/08 removed every numeric field: rotation, scale, translate
    // and crop are mouse-only now.
    expect(within(dialog).queryAllByRole("textbox")).toHaveLength(0);
    expect(within(dialog).queryAllByRole("spinbutton")).toHaveLength(0);
  });

  it("Modal 尺寸與內容上限固定，舞台撐滿剩餘空間且不產生捲動容器", () => {
    const { dialog } = renderEditor();
    const container = dialog.querySelector(".ant-modal-container");
    expect(container).not.toBeNull();
    const style = (container as HTMLElement).getAttribute("style") ?? "";
    expect(style).toContain("min(880px, 92vh)");
    expect(style).toContain("overflow: hidden");
    expect(style).toContain("flex-direction: column");

    const root = dialog.querySelector(".image-editor");
    expect(root).not.toBeNull();
    const stageWrap = dialog.querySelector(".image-editor-stage-wrap");
    expect(stageWrap).not.toBeNull();
    // The stage wraps the only flexible row; nothing below it can add height.
    expect(stageWrap!.nextElementSibling?.className).toContain("image-editor-contextbar");
  });

  it("切換裁切模式不重建舞台與脈絡列，舞台尺寸來源不變", async () => {
    const user = userEvent.setup();
    const { dialog } = renderEditor();
    const wrap = dialog.querySelector(".image-editor-stage-wrap");
    const context = dialog.querySelector(".image-editor-contextbar");
    const svg = stage(dialog);

    await user.click(within(dialog).getByRole("button", { name: "裁切" }));
    expect(dialog.querySelector(".image-editor-stage-wrap")).toBe(wrap);
    expect(dialog.querySelector(".image-editor-contextbar")).toBe(context);
    expect(stage(dialog)).toBe(svg);
    // Crop mode swaps the row content for the crop controls.
    expect(within(dialog).getByRole("button", { name: "右轉 90 度" })).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "選取" }));
    expect(dialog.querySelector(".image-editor-stage-wrap")).toBe(wrap);
    expect(dialog.querySelector(".image-editor-contextbar")).toBe(context);
  });
});

describe("裁切模式的滑鼠操作", () => {
  it("顯示四角與四邊共八個把手、可平移的中心點與棋盤格，沒有暗色遮罩", async () => {
    const user = userEvent.setup();
    const { dialog } = renderEditor();
    await user.click(within(dialog).getByRole("button", { name: "裁切" }));

    const handles = Array.from(dialog.querySelectorAll('[data-drag="crop-resize"]'));
    expect(handles).toHaveLength(8);
    expect(new Set(handles.map((handle) => handle.getAttribute("data-handle")))).toEqual(
      new Set(["nw", "n", "ne", "e", "se", "s", "sw", "w"]),
    );
    expect(dialog.querySelector('[data-drag="crop-pan"]')).not.toBeNull();
    expect(dialog.querySelector('[data-drag="crop-move"]')).not.toBeNull();
    // Transparency is shown with a checkerboard instead of a dimmed overlay.
    expect(dialog.querySelector("pattern")).not.toBeNull();
    expect(dialog.querySelectorAll('path[fill-rule="evenodd"]')).toHaveLength(0);
  });

  it("拖曳邊把手縮小裁切框，離開裁切後畫面只顯示裁切結果", async () => {
    const user = userEvent.setup();
    const { dialog, onCommit } = renderEditor();
    await user.click(within(dialog).getByRole("button", { name: "裁切" }));

    const handle = dialog.querySelector('[data-drag="crop-resize"][data-handle="se"]')!;
    fireEvent.mouseDown(handle, { clientX: 800, clientY: 600 });
    fireEvent.mouseMove(window, { clientX: 560, clientY: 420 });
    fireEvent.mouseUp(window);
    await waitFor(() => expect(onCommit).toHaveBeenCalledTimes(1));
    const saved = lastCommit(onCommit);
    expect(saved.crop.width).toBeLessThan(800);
    expect(saved.crop.height).toBeLessThan(600);

    await user.click(within(dialog).getByRole("button", { name: "選取" }));
    const view = numbers(stage(dialog).getAttribute("viewBox"));
    expect(view[0]).toBeCloseTo(saved.crop.x, 3);
    expect(view[1]).toBeCloseTo(saved.crop.y, 3);
    expect(view[2]).toBeCloseTo(saved.crop.width, 3);
    expect(view[3]).toBeCloseTo(saved.crop.height, 3);
  });

  it("把手無法把裁切框拉出旋轉後圖片的軸對齊範圍", async () => {
    const user = userEvent.setup();
    const { dialog, onCommit } = renderEditor();
    await user.click(within(dialog).getByRole("button", { name: "裁切" }));

    // Rotate first so the footprint is taller than the source.
    await user.click(within(dialog).getByRole("button", { name: "右轉 90 度" }));
    await waitFor(() => expect(onCommit).toHaveBeenCalled());

    const handle = dialog.querySelector('[data-drag="crop-resize"][data-handle="se"]')!;
    fireEvent.mouseDown(handle, { clientX: 500, clientY: 500 });
    fireEvent.mouseMove(window, { clientX: 4000, clientY: 4000 });
    fireEvent.mouseUp(window);
    await waitFor(() => expect(onCommit.mock.calls.length).toBeGreaterThan(1));

    const saved = lastCommit(onCommit);
    const bounds = transformedBounds(saved);
    expect(saved.crop.x).toBeGreaterThanOrEqual(bounds.x - 1e-3);
    expect(saved.crop.y).toBeGreaterThanOrEqual(bounds.y - 1e-3);
    expect(saved.crop.x + saved.crop.width).toBeLessThanOrEqual(bounds.x + bounds.width + 1e-3);
    expect(saved.crop.y + saved.crop.height).toBeLessThanOrEqual(bounds.y + bounds.height + 1e-3);
  });

  it("拖曳裁切框外圍平移圖片，滾輪縮放後仍以游標下的像素為錨點", async () => {
    const user = userEvent.setup();
    // A crop smaller than the image so the pan has room inside its bounds.
    const { dialog, onCommit } = renderEditor({
      initialEdit: fixture({ crop: { x: 100, y: 100, width: 400, height: 300 } }),
    });
    await user.click(within(dialog).getByRole("button", { name: "裁切" }));

    const svg = stage(dialog);
    const viewBefore = svg.getAttribute("viewBox");
    const frame = dialog.querySelector('rect[data-drag="crop-move"]')!;
    const frameBefore = ["x", "y", "width", "height"].map((name) => frame.getAttribute(name));

    const pan = dialog.querySelector('[data-drag="crop-pan"]')!;
    fireEvent.mouseDown(pan, { clientX: 300, clientY: 300 });
    fireEvent.mouseMove(window, { clientX: 360, clientY: 320 });
    fireEvent.mouseUp(window);
    await waitFor(() => expect(onCommit).toHaveBeenCalledTimes(1));
    const panned = lastCommit(onCommit);
    expect(panned.translate.x).not.toBe(0);
    // The crop must stay inside the translated image bounds.
    const pannedBounds = transformedBounds(panned);
    expect(panned.crop.x).toBeGreaterThanOrEqual(pannedBounds.x - 1e-3);
    expect(panned.crop.x + panned.crop.width).toBeLessThanOrEqual(
      pannedBounds.x + pannedBounds.width + 1e-3,
    );
    // Panning the photo does not move the crop frame or refit the viewport.
    expect(svg.getAttribute("viewBox")).toBe(viewBefore);
    expect(["x", "y", "width", "height"].map((name) => frame.getAttribute(name))).toEqual(
      frameBefore,
    );

    fireEvent.wheel(svg, { deltaY: -240, clientX: 320, clientY: 280 });
    await waitFor(() => expect(onCommit).toHaveBeenCalledTimes(2), { timeout: 2000 });
    expect(lastCommit(onCommit).scale).toBeGreaterThan(1);
  });

  it("滾輪只縮放照片內容，裁切框與固定視野都不動", async () => {
    const user = userEvent.setup();
    const { dialog, onCommit } = renderEditor({
      initialEdit: fixture({ crop: { x: 100, y: 100, width: 400, height: 300 } }),
    });
    await user.click(within(dialog).getByRole("button", { name: "裁切" }));

    const svg = stage(dialog);
    const viewBefore = svg.getAttribute("viewBox");
    const frame = dialog.querySelector('rect[data-drag="crop-move"]')!;
    const frameBefore = ["x", "y", "width", "height"].map((name) => frame.getAttribute(name));

    fireEvent.wheel(svg, { deltaY: -240, clientX: 320, clientY: 280 });
    await waitFor(() => expect(onCommit).toHaveBeenCalledTimes(1), { timeout: 2000 });

    const zoomed = lastCommit(onCommit);
    expect(zoomed.scale).toBeGreaterThan(1);
    expect(zoomed.crop).toEqual({ x: 100, y: 100, width: 400, height: 300 });
    expect(svg.getAttribute("viewBox")).toBe(viewBefore);
    expect(["x", "y", "width", "height"].map((name) => frame.getAttribute(name))).toEqual(
      frameBefore,
    );
  });

  it("框內拖曳只移動裁切框，不平移圖片", async () => {
    const user = userEvent.setup();
    const { dialog, onCommit } = renderEditor({
      initialEdit: fixture({ crop: { x: 100, y: 100, width: 400, height: 300 } }),
    });
    await user.click(within(dialog).getByRole("button", { name: "裁切" }));

    const frame = dialog.querySelector('rect[data-drag="crop-move"]');
    expect(frame).not.toBeNull();
    fireEvent.mouseDown(frame!, clientPoint(300, 300));
    fireEvent.mouseMove(window, clientPoint(360, 340));
    fireEvent.mouseUp(window);
    await waitFor(() => expect(onCommit).toHaveBeenCalledTimes(1));

    const moved = lastCommit(onCommit);
    expect(moved.translate).toEqual({ x: 0, y: 0 });
    expect(moved.crop.x).toBeGreaterThan(100);
    expect(moved.crop.y).toBeGreaterThan(100);
  });
});

describe("裁切比例的記憶與自由角度", () => {
  it("再次進入裁切模式時保留先前選定的比例", async () => {
    const user = userEvent.setup();
    const { dialog } = renderEditor();
    await user.click(within(dialog).getByRole("button", { name: "裁切" }));

    const select = within(dialog).getByRole("combobox", { name: "比例" });
    expect(within(dialog).getByText("自由")).toBeInTheDocument();
    await user.click(select);
    const option = await screen.findByRole("option", { name: "1:1" });
    await user.click(option);

    await user.click(within(dialog).getByRole("button", { name: "選取" }));
    await user.click(within(dialog).getByRole("button", { name: "裁切" }));

    expect(within(dialog).getByText("1:1")).toBeInTheDocument();
  });

  it("自由角度滑桿保留 5 度以內的角度，不強制歸零", async () => {
    const user = userEvent.setup();
    const { dialog } = renderEditor();
    await user.click(within(dialog).getByRole("button", { name: "裁切" }));

    const slider = within(dialog).getByRole("slider", { name: "角度" });
    slider.focus();
    for (let step = 0; step < 3; step += 1) {
      fireEvent.keyDown(slider, { key: "ArrowRight", keyCode: 39, which: 39 });
    }

    await waitFor(() => expect(slider.getAttribute("aria-valuenow")).toBe("3"));
  });
});

describe("翻轉、旋轉與裁切預覽共用同一條 transform", () => {
  it("翻轉與旋轉同時套用到預覽與套用後的畫面，離開裁切即顯示相同裁切框", async () => {
    const user = userEvent.setup();
    const { dialog, onCommit } = renderEditor();
    await user.click(within(dialog).getByRole("button", { name: "裁切" }));

    await user.click(within(dialog).getByRole("button", { name: "水平翻轉" }));
    await user.click(within(dialog).getByRole("button", { name: "右轉 90 度" }));
    await waitFor(() => expect(onCommit.mock.calls.length).toBeGreaterThanOrEqual(2));
    const saved = lastCommit(onCommit);
    expect(saved.flip_x).toBe(true);
    expect(saved.flip_y).toBe(false);
    expect(saved.rotation).toBe(90);
    // The preview group owns one transform: flip and rotation together.
    const group = stage(dialog).querySelector("g[transform]");
    expect(group?.getAttribute("transform")).toContain("rotate(90)");
    expect(group?.getAttribute("transform")).toContain("scale(-1,1)");
    expect(group?.getAttribute("transform")).toContain("translate(400,300)");

    await user.click(within(dialog).getByRole("button", { name: "選取" }));
    const view = numbers(stage(dialog).getAttribute("viewBox"));
    expect(view[0]).toBeCloseTo(saved.crop.x, 3);
    expect(view[1]).toBeCloseTo(saved.crop.y, 3);
    expect(view[2]).toBeCloseTo(saved.crop.width, 3);
    expect(view[3]).toBeCloseTo(saved.crop.height, 3);
  });

  it("旋轉後保留縮放 1，裁切框內允許透明角落", () => {
    const footprint = transformedBounds(fixture({ rotation: 45 }));
    const rotated = normalizeEditState(fixture({ rotation: 45, crop: footprint }));
    // The crop covers the rotated footprint, which is larger than the source.
    expect(rotated.scale).toBe(1);
    expect(rotated.crop.width).toBeGreaterThan(800);
    const transparentCorner = planeToContent(rotated, {
      x: rotated.crop.x,
      y: rotated.crop.y + rotated.crop.height,
    });
    expect(
      transparentCorner.x < 0 ||
        transparentCorner.x > rotated.source_width ||
        transparentCorner.y < 0 ||
        transparentCorner.y > rotated.source_height,
    ).toBe(true);

    const { dialog } = renderEditor({ initialEdit: rotated });
    expect(dialog.querySelector("pattern")).not.toBeNull();
    const group = stage(dialog).querySelector("g[transform]");
    expect(group?.getAttribute("transform")).toContain("rotate(45)");
    expect(group?.getAttribute("transform")).toContain("scale(1,1)");
    expect(group?.getAttribute("transform")).toContain("translate(400,300)");
  });
});

function seededState(): EditState {
  return fixture({
    annotations: [
      {
        annotation_id: "seeded",
        cx: 400,
        cy: 300,
        width: 100,
        height: 100,
        rotation: 0,
        color: "#ff0000",
        line_width: 6,
      },
    ],
  });
}

function selectSeeded(dialog: HTMLElement): void {
  const rect = dialog.querySelector('[data-annotation-id="seeded"]');
  if (rect === null) {
    throw new Error("seeded annotation not rendered");
  }
  fireEvent.mouseDown(rect, clientPoint(400, 300));
  fireEvent.mouseUp(window);
}

describe("標註工具的滑鼠操作", () => {
  it("在空白處拖曳繪製矩形，完成後自動選取並顯示屬性列", async () => {
    const user = userEvent.setup();
    const { dialog, onCommit } = renderEditor();

    await drawRect(user, dialog, { x: 100, y: 100 }, { x: 300, y: 250 });
    await waitFor(() => expect(onCommit).toHaveBeenCalledTimes(1));
    const added = lastCommit(onCommit);
    expect(added.annotations).toHaveLength(1);
    expect(added.annotations[0]!.cx).toBeCloseTo(200, 4);
    expect(added.annotations[0]!.cy).toBeCloseTo(175, 4);
    expect(added.annotations[0]!.width).toBeCloseTo(200, 4);
    expect(added.annotations[0]!.height).toBeCloseTo(150, 4);
    // Default width is 1% of the source short edge (600px -> 6px).
    expect(added.annotations[0]!.line_width).toBe(6);

    // Annotations are drawn inside the image clip, so their excess never
    // paints outside the source bounds.
    expect(stage(dialog).querySelector("g[clip-path] [data-annotation-id]")).not.toBeNull();

    // The selection-only property bar offers swatches, a numeric width and delete.
    expect(within(dialog).getByLabelText("自訂顏色")).toBeInTheDocument();
    expect(within(dialog).getByRole("slider")).toBeInTheDocument();
    expect(within(dialog).getByText("6 px")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "刪除標註" })).toBeInTheDocument();

    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(within(dialog).queryByRole("button", { name: "刪除標註" })).toBeNull();
    expect(within(dialog).queryByRole("slider")).toBeNull();
  });

  it("選取後有八個把手與旋轉把手，拖曳把手只改對應方向", async () => {
    const { dialog, onCommit } = renderEditor({ initialEdit: seededState() });
    selectSeeded(dialog);

    const handles = Array.from(dialog.querySelectorAll('[data-drag="annotation-resize"]'));
    expect(handles).toHaveLength(8);
    expect(new Set(handles.map((handle) => handle.getAttribute("data-handle")))).toEqual(
      new Set(["nw", "n", "ne", "e", "se", "s", "sw", "w"]),
    );
    expect(dialog.querySelector('[data-drag="annotation-rotate"]')).not.toBeNull();

    const east = dialog.querySelector('[data-drag="annotation-resize"][data-handle="e"]')!;
    dragOnStage(east, { x: 550, y: 300 }, { x: 570, y: 300 });
    await waitFor(() => expect(onCommit).toHaveBeenCalledTimes(1));
    const resized = lastCommit(onCommit).annotations[0]!;
    expect(resized.width).toBeCloseTo(120, 4);
    expect(resized.height).toBeCloseTo(100, 4);

    const north = dialog.querySelector('[data-drag="annotation-resize"][data-handle="n"]')!;
    dragOnStage(north, { x: 400, y: 250 }, { x: 400, y: 240 });
    await waitFor(() => expect(onCommit).toHaveBeenCalledTimes(2));
    const taller = lastCommit(onCommit).annotations[0]!;
    expect(taller.width).toBeCloseTo(120, 4);
    expect(taller.height).toBeCloseTo(110, 4);
  });

  it("旋轉把手吸附 45 度倍數，按住 Alt 不吸附", async () => {
    const startRadius = 50 + 26 * (1 / (520 / 600));
    const target = {
      x: 400 + startRadius * Math.cos((43 * Math.PI) / 180),
      y: 300 + startRadius * Math.sin((43 * Math.PI) / 180),
    };

    const snapped = renderEditor({ initialEdit: seededState() });
    selectSeeded(snapped.dialog);
    const snappedHandle = snapped.dialog.querySelector('[data-drag="annotation-rotate"]')!;
    dragOnStage(snappedHandle, { x: 400, y: 300 - startRadius }, target);
    await waitFor(() => expect(snapped.onCommit).toHaveBeenCalledTimes(1));
    expect(lastCommit(snapped.onCommit).annotations[0]!.rotation).toBeCloseTo(135, 3);
    snapped.dialog.remove();

    const free = renderEditor({ initialEdit: seededState() });
    selectSeeded(free.dialog);
    const freeHandle = free.dialog.querySelector('[data-drag="annotation-rotate"]')!;
    dragOnStage(freeHandle, { x: 400, y: 300 - startRadius }, target, true);
    await waitFor(() => expect(free.onCommit).toHaveBeenCalledTimes(1));
    expect(lastCommit(free.onCommit).annotations[0]!.rotation).toBeCloseTo(133, 3);
  });

  it("標註達到 200 個上限後矩形工具停用，拖曳不再新增", () => {
    const annotations = Array.from({ length: 200 }, (_, index) => ({
      annotation_id: `ann-${index}`,
      cx: 100 + (index % 10) * 20,
      cy: 100 + Math.floor(index / 10) * 10,
      width: 10,
      height: 8,
      rotation: 0,
      color: "#ff0000",
      line_width: 6,
    }));
    const { dialog, onCommit } = renderEditor({ initialEdit: fixture({ annotations }) });

    expect(within(dialog).getByRole("button", { name: "矩形" })).toBeDisabled();
    fireEvent.mouseDown(stage(dialog), clientPoint(300, 300));
    fireEvent.mouseMove(window, clientPoint(400, 400));
    fireEvent.mouseUp(window);
    expect(onCommit).not.toHaveBeenCalled();
  });

  it("Delete 只刪除選取的標註", async () => {
    const user = userEvent.setup();
    const { dialog, onCommit } = renderEditor();

    await drawRect(user, dialog, { x: 100, y: 100 }, { x: 300, y: 250 });
    await waitFor(() => expect(onCommit).toHaveBeenCalledTimes(1));

    fireEvent.keyDown(document.body, { key: "Delete" });
    await waitFor(() => expect(onCommit).toHaveBeenCalledTimes(2));
    expect(lastCommit(onCommit).annotations).toHaveLength(0);
  });

  it("Esc 取消選取，儲存失敗訊息留在編輯器內並可重新儲存", async () => {
    const user = userEvent.setup();
    const { dialog, onCommit } = renderEditor({ saveState: "failed" });

    expect(within(dialog).getByText("儲存失敗，圖片編輯狀態仍保留在本機")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "重新儲存" })).toBeInTheDocument();

    await drawRect(user, dialog, { x: 100, y: 100 }, { x: 300, y: 250 });
    await waitFor(() => expect(onCommit).toHaveBeenCalledTimes(1));
    fireEvent.keyDown(document.body, { key: "Escape" });
    // Esc cleared the selection: Delete no longer removes anything.
    fireEvent.keyDown(document.body, { key: "Delete" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(onCommit).toHaveBeenCalledTimes(1);
  });
});

describe("套用裁切後的可見範圍", () => {
  it("套用檢視以裁切框為可見範圍並裁掉框外內容", () => {
    const { dialog } = renderEditor({
      initialEdit: fixture({ crop: { x: 120, y: 80, width: 400, height: 300 } }),
    });
    const svg = stage(dialog);
    const view = numbers(svg.getAttribute("viewBox"));
    // The viewBox is the crop window itself.
    expect(view[0]).toBeCloseTo(120, 3);
    expect(view[1]).toBeCloseTo(80, 3);
    expect(view[2]).toBeCloseTo(400, 3);
    expect(view[3]).toBeCloseTo(300, 3);

    // The stage must clip its content to that window. Otherwise a stage whose
    // aspect ratio differs from the crop letterboxes and paints content from
    // outside the crop into the empty margins.
    const content = svg.querySelector("g[clip-path]");
    const clipValue = content?.getAttribute("clip-path") ?? "";
    expect(clipValue).toMatch(/^url\(#.+\)$/);
    const clipId = clipValue.slice(5, -1);
    const clipRect = svg.querySelector(`clipPath[id="${clipId}"] rect`);
    expect(clipRect).not.toBeNull();
    const clip = numbers(
      [
        clipRect?.getAttribute("x"),
        clipRect?.getAttribute("y"),
        clipRect?.getAttribute("width"),
        clipRect?.getAttribute("height"),
      ].join(" "),
    );
    expect(clip).toEqual(view);
  });
});

describe("裁切範圍外的標註可恢復", () => {
  it("顯示數量提示與前往裁切的按鈕，切換後可選取並拖回裁切範圍", async () => {
    const user = userEvent.setup();
    const { dialog, onCommit } = renderEditor({
      initialEdit: fixture({
        annotations: [
          {
            annotation_id: "outside",
            cx: 150,
            cy: 150,
            width: 100,
            height: 100,
            rotation: 0,
            color: "#ff0000",
            line_width: 6,
          },
        ],
      }),
    });

    await user.click(within(dialog).getByRole("button", { name: "裁切" }));
    const svg = stage(dialog);
    const northWest = dialog.querySelector('[data-drag="crop-resize"][data-handle="nw"]')!;
    fireEvent.mouseDown(northWest, clientPointInView(svg, 0, 0));
    fireEvent.mouseMove(window, clientPointInView(svg, 350, 250));
    fireEvent.mouseUp(window);
    await waitFor(() => expect(onCommit).toHaveBeenCalledTimes(1));
    const cropped = lastCommit(onCommit);
    expect(cropped.crop.x).toBeGreaterThan(200);
    expect(cropped.crop.y).toBeGreaterThan(200);
    // The annotation is now completely outside the crop.
    expect(
      cropped.annotations.every(
        (annotation) =>
          annotation.cx + annotation.width / 2 < cropped.crop.x ||
          annotation.cy + annotation.height / 2 < cropped.crop.y,
      ),
    ).toBe(true);

    await user.click(within(dialog).getByRole("button", { name: "選取" }));
    expect(within(dialog).getByText("有 1 個標註位於裁切範圍外")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "前往裁切模式" }));
    expect(within(dialog).getByRole("button", { name: "右轉 90 度" })).toBeInTheDocument();

    // Crop mode shows every annotation and lets it take the gesture over the
    // crop frame, so the hidden one can be dragged back inside.
    const annotation = dialog.querySelector('[data-annotation-id="outside"]');
    expect(annotation).not.toBeNull();
    expect(annotation?.getAttribute("data-drag")).toBe("annotation-move");
    fireEvent.mouseDown(annotation!, clientPointInView(svg, 150, 150));
    fireEvent.mouseMove(window, clientPointInView(svg, 500, 450));
    fireEvent.mouseUp(window);
    await waitFor(() => expect(onCommit).toHaveBeenCalledTimes(2));
    const moved = lastCommit(onCommit);
    expect(moved.crop).toEqual(cropped.crop);
    expect(moved.annotations[0]!.cx).toBeGreaterThan(350);
    expect(moved.annotations[0]!.cy).toBeGreaterThan(250);

    await user.click(within(dialog).getByRole("button", { name: "選取" }));
    expect(dialog.querySelector('[data-annotation-id="outside"]')).not.toBeNull();
    expect(within(dialog).queryByText("有 1 個標註位於裁切範圍外")).toBeNull();
  });

  it("照片外的舊標註在裁切模式看得到，拖曳後夾回照片邊界", async () => {
    const user = userEvent.setup();
    const { dialog, onCommit } = renderEditor({
      initialEdit: fixture({
        annotations: [
          {
            annotation_id: "legacy",
            cx: -60,
            cy: 100,
            width: 100,
            height: 80,
            rotation: 0,
            color: "#ff0000",
            line_width: 6,
          },
        ],
      }),
    });

    await user.click(within(dialog).getByRole("button", { name: "裁切" }));
    const svg = stage(dialog);
    const legacy = dialog.querySelector('[data-annotation-id="legacy"]');
    expect(legacy).not.toBeNull();
    // The viewport union includes the annotation, so its point maps on stage.
    const from = clientPointInView(svg, -60, 100);
    const to = clientPointInView(svg, 300, 300);
    fireEvent.mouseDown(legacy!, from);
    fireEvent.mouseMove(window, to);
    fireEvent.mouseUp(window);
    await waitFor(() => expect(onCommit).toHaveBeenCalledTimes(1));

    const moved = lastCommit(onCommit).annotations[0]!;
    expect(moved.cx).toBeGreaterThanOrEqual(50);
    expect(moved.cy).toBeGreaterThanOrEqual(40);
    // The annotation is now inside the photo, not clipped away.
    expect(dialog.querySelector('[data-annotation-id="legacy"]')).not.toBeNull();
  });
});
