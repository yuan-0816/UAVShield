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

afterEach(() => {
  vi.restoreAllMocks();
});

describe("編輯器工作區版面", () => {
  it("工具列只有圖示與可讀名稱，懸停顯示名稱，且沒有數值輸入框", async () => {
    const user = userEvent.setup();
    const { dialog } = renderEditor();

    const names = ["選取", "裁切", "新增標註", "復原", "重做", "重設圖片變換", "關閉"];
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

  it("框內拖曳平移圖片，滾輪縮放後仍以游標下的像素為錨點", async () => {
    const user = userEvent.setup();
    const { dialog, onCommit } = renderEditor();
    await user.click(within(dialog).getByRole("button", { name: "裁切" }));

    const pan = dialog.querySelector('[data-drag="crop-pan"]')!;
    fireEvent.mouseDown(pan, { clientX: 300, clientY: 300 });
    fireEvent.mouseMove(window, { clientX: 360, clientY: 320 });
    fireEvent.mouseUp(window);
    await waitFor(() => expect(onCommit).toHaveBeenCalledTimes(1));
    const panned = lastCommit(onCommit);
    expect(panned.translate.x).not.toBe(0);
    // The image must still overlap the crop window.
    const pannedBounds = transformedBounds(panned);
    expect(pannedBounds.x).toBeLessThan(panned.crop.x + panned.crop.width);
    expect(pannedBounds.x + pannedBounds.width).toBeGreaterThan(panned.crop.x);

    fireEvent.wheel(stage(dialog), { deltaY: -240, clientX: 320, clientY: 280 });
    await waitFor(() => expect(onCommit).toHaveBeenCalledTimes(2), { timeout: 2000 });
    expect(lastCommit(onCommit).scale).toBeGreaterThan(1);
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
    expect(group?.getAttribute("transform")).toContain("rotate(90,400,300)");
    expect(group?.getAttribute("transform")).toContain("scale(-1,1,400,300)");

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
    expect(group?.getAttribute("transform")).toContain("rotate(45,400,300)");
    expect(group?.getAttribute("transform")).toContain("scale(1,1,400,300)");
  });
});

describe("標註與儲存狀態", () => {
  it("新增標註落在裁切中心並自動選取，Delete 只刪除選取的標註", async () => {
    const user = userEvent.setup();
    const { dialog, onCommit } = renderEditor();

    await user.click(within(dialog).getByRole("button", { name: "新增標註" }));
    await waitFor(() => expect(onCommit).toHaveBeenCalledTimes(1));
    const added = lastCommit(onCommit);
    expect(added.annotations).toHaveLength(1);
    expect(added.annotations[0]!.cx).toBeCloseTo(400, 4);
    expect(added.annotations[0]!.cy).toBeCloseTo(300, 4);

    fireEvent.keyDown(document.body, { key: "Delete" });
    await waitFor(() => expect(onCommit).toHaveBeenCalledTimes(2));
    expect(lastCommit(onCommit).annotations).toHaveLength(0);
  });

  it("Esc 取消選取，儲存失敗訊息留在編輯器內並可重新儲存", async () => {
    const user = userEvent.setup();
    const { dialog, onCommit } = renderEditor({ saveState: "failed" });

    expect(within(dialog).getByText("儲存失敗，圖片編輯狀態仍保留在本機")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "重新儲存" })).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "新增標註" }));
    await waitFor(() => expect(onCommit).toHaveBeenCalledTimes(1));
    fireEvent.keyDown(document.body, { key: "Escape" });
    // Esc cleared the selection: Delete no longer removes anything.
    fireEvent.keyDown(document.body, { key: "Delete" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(onCommit).toHaveBeenCalledTimes(1);
  });
});
