import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import "../i18n";
import type {
  ImageEditState,
  InspectionCanvasNode,
  InspectionFigureGroup,
  InspectionScenario,
} from "../api/inspectionWork";
import { ProjectInspectionWorkTab } from "./ProjectInspectionWorkTab";

// React Flow rendering plus modal interactions makes these heavier than
// average, and the shared machine load pushes the default 5s limit around.
vi.setConfig({ testTimeout: 15000 });

function jsonResponse(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body } as Response;
}

function errorResponse(status: number, body: unknown): Response {
  return { ok: false, status, json: async () => body } as Response;
}

const workspaceBody = {
  project_id: "project-1",
  standard_version_id: "standard-1",
  chapter_ids: ["6"],
  chapters: [
    {
      chapter_id: "6",
      name: "無人機系統",
      test_items: [
        {
          test_item_id: "6.1.1",
          name: "機體盤查",
          targets: ["UAV"],
          mode: null,
          works: [
            {
              target: "UAV",
              work_id: "work-1",
              status: "not_started",
              revision: 0,
              is_active: true,
            },
          ],
        },
      ],
    },
  ],
};

type ServerMaterial = {
  material_id: string;
  kind: "photo" | "file";
  serial: number;
  display_name: string;
  description: string;
  original_filename: string;
  size_bytes: number;
  content_type: string;
  presence: "normal";
  content_version: string;
};

type ServerWork = {
  project_id: string;
  chapter_id: string;
  test_item_id: string;
  target: string;
  work_id: string;
  status: string;
  revision: number;
  note: string;
  common_steps: InspectionCanvasNode[];
  scenarios: InspectionScenario[];
};

function photo(id: string, serial: number): ServerMaterial {
  return {
    material_id: id,
    kind: "photo",
    serial,
    display_name: `照片_00${serial}`,
    description: "",
    original_filename: `${id}.png`,
    size_bytes: 128,
    content_type: "image/png",
    presence: "normal",
    content_version: "version-1",
  };
}

function isUsed(server: ServerWork, photos: ServerMaterial[], materialId: string): boolean {
  const referenced = [
    ...server.common_steps,
    ...server.scenarios.flatMap((entry) => entry.nodes ?? []),
  ]
    .flatMap((node) => (node.figure_groups ?? []) as InspectionFigureGroup[])
    .some((group) => (group.usages ?? []).some((usage) => usage.material_id === materialId));
  return referenced && photos.some((entry) => entry.material_id === materialId);
}

type RecordedRequest = { path: string; body: Record<string, unknown>; method: string };

/** Rebuild image edit objects in the same key order the backend serializes.

  Pydantic writes `flip_x/flip_y` before `translate`, while the editor builds
  new states with `translate` before the flips. A key-order sensitive
  comparison therefore sees a difference that is not a content difference.
*/
function backendOrder<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((entry) => backendOrder(entry)) as T;
  }
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    if ("annotation_id" in record) {
      return {
        annotation_id: record["annotation_id"],
        cx: record["cx"],
        cy: record["cy"],
        width: record["width"],
        height: record["height"],
        rotation: record["rotation"],
        color: record["color"],
        line_width: record["line_width"],
      } as T;
    }
    if ("source_width" in record && "annotations" in record) {
      return {
        source_width: record["source_width"],
        source_height: record["source_height"],
        crop: backendOrder(record["crop"]),
        rotation: record["rotation"],
        scale: record["scale"],
        flip_x: record["flip_x"],
        flip_y: record["flip_y"],
        translate: backendOrder(record["translate"]),
        annotations: backendOrder(record["annotations"]),
      } as T;
    }
    const ordered: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(record)) {
      ordered[key] = backendOrder(entry);
    }
    return ordered as T;
  }
  return value;
}

function mockInspectionApi(
  options: {
    groups?: InspectionFigureGroup[];
    failWorkSaves?: number;
    holdWorkSaves?: boolean;
    backendOrderedResponses?: boolean;
  } = {},
) {
  const server: ServerWork = {
    project_id: "project-1",
    chapter_id: "6",
    test_item_id: "6.1.1",
    target: "UAV",
    work_id: "work-1",
    status: "not_started",
    revision: 0,
    note: "",
    common_steps:
      options.groups === undefined
        ? [{ node_id: "step-1", kind: "operation", text: "" }]
        : [{ node_id: "step-1", kind: "operation", text: "", figure_groups: options.groups }],
    scenarios: [],
  };
  const photos = [photo("photo-1", 1)];
  const putBodies: Record<string, unknown>[] = [];
  const requests: RecordedRequest[] = [];
  let failures = options.failWorkSaves ?? 0;
  const hold = options.holdWorkSaves === true;
  let heldSaves = 0;
  let holdResolve: (() => void) | null = null;
  let workspaceGets = 0;

  function responseWork(): unknown {
    return options.backendOrderedResponses === true ? backendOrder(server) : { ...server };
  }

  function materialsBody(): unknown {
    return {
      project_id: "project-1",
      test_item_id: "6.1.1",
      target: "UAV",
      photos: photos.map((entry) => ({
        ...entry,
        used: isUsed(server, photos, entry.material_id),
      })),
      files: [],
    };
  }

  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const body =
      init?.body === undefined || init.body === ""
        ? {}
        : (JSON.parse(String(init.body)) as Record<string, unknown>);
    if (url.includes("/api/inspection-work/workspace")) {
      workspaceGets += 1;
      return jsonResponse(workspaceBody);
    }
    if (url.includes("/api/inspection-work/materials") && !url.includes("upload")) {
      return jsonResponse(materialsBody());
    }
    if (url.includes("/api/inspection-work/fields")) {
      return jsonResponse({
        project_id: "project-1",
        test_item_id: "6.1.1",
        target: "UAV",
        revision: server.revision,
        common_fields: [],
        scenario_fields: [],
      });
    }
    if (method !== "GET") {
      requests.push({ path: url, body, method });
    }
    if (method === "PUT" && url.includes("/api/inspection-work/work")) {
      // A held save keeps the request in flight so the close flow can be
      // observed waiting for it.
      if (hold) {
        heldSaves += 1;
        await new Promise<void>((resolve) => {
          holdResolve = resolve;
        });
      }
      if (failures > 0) {
        failures -= 1;
        return errorResponse(500, {
          code: "inspection_work_save_failed",
          message_key: "errors.internal",
          field_path: null,
          params: {},
          issues: [],
        });
      }
      if (Number(body["expected_revision"]) !== server.revision) {
        return errorResponse(409, {
          code: "inspection_work_revision_conflict",
          message_key: "errors.inspectionWork.revisionConflict",
          field_path: null,
          params: {
            expected: String(body["expected_revision"]),
            actual: String(server.revision),
          },
          issues: [],
        });
      }
      putBodies.push(body);
      server.revision += 1;
      server.note = String(body["note"] ?? "");
      if (Array.isArray(body["common_steps"])) {
        server.common_steps = body["common_steps"] as InspectionCanvasNode[];
      }
      if (Array.isArray(body["scenarios"])) {
        server.scenarios = body["scenarios"] as InspectionScenario[];
      }
      return jsonResponse(responseWork());
    }
    if (method === "GET" && url.includes("/api/inspection-work/work")) {
      return jsonResponse(responseWork());
    }
    throw new Error(`unexpected ${method} ${url}`);
  });

  return {
    server,
    putBodies,
    requests,
    heldSaves: () => heldSaves,
    workspaceGets: () => workspaceGets,
    releaseHold: () => {
      const resolve = holdResolve;
      holdResolve = null;
      resolve?.();
    },
  };
}

/** Identity state of the 800x600 fixture photo, with optional overrides. */
function editFixture(overrides: Partial<ImageEditState> = {}): ImageEditState {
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

function renderTab() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <ProjectInspectionWorkTab projectPath="C:\projects\測試專案" />
    </QueryClientProvider>,
  );
}

async function openWork(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: "6 無人機系統" }));
  await user.click(await screen.findByRole("button", { name: /機體盤查/ }));
}

function nodeOf(nodeId: string): HTMLElement {
  const node = document.querySelector(`.react-flow__node[data-id="${nodeId}"]`);
  if (!(node instanceof HTMLElement)) {
    throw new Error(`node ${nodeId} not found`);
  }
  return node;
}

function thumbs(): HTMLElement[] {
  return Array.from(nodeOf("step-1").querySelectorAll<HTMLElement>(".inspection-figure__thumb"));
}

async function openEditorAt(
  user: ReturnType<typeof userEvent.setup>,
  thumbIndex: number,
): Promise<HTMLElement> {
  const thumb = thumbs()[thumbIndex];
  if (thumb === undefined) {
    throw new Error(`thumb ${thumbIndex} not found`);
  }
  await user.click(within(thumb).getByRole("button", { name: "編輯圖片" }));
  const title = await screen.findByText("圖片編輯：照片_001");
  const dialog = title.closest('[role="dialog"]');
  if (!(dialog instanceof HTMLElement)) {
    throw new Error("editor dialog not found");
  }
  return dialog;
}

/** The editor modal is gone once its own title left the document; a closed
  confirmation modal can linger in jsdom where CSS transitions never end. */
function editorOpen(): boolean {
  return screen.queryByText("圖片編輯：照片_001") !== null;
}

/** jsdom never loads images, so the source dimensions are provided by hand. */
function loadSourceImage(width = 800, height = 600): void {
  const image = document.querySelector<HTMLImageElement>("img.image-editor__source");
  if (image === null) {
    throw new Error("source image not rendered");
  }
  Object.defineProperty(image, "naturalWidth", { value: width, configurable: true });
  Object.defineProperty(image, "naturalHeight", { value: height, configurable: true });
  fireEvent.load(image);
}

async function enterCrop(
  user: ReturnType<typeof userEvent.setup>,
  dialog: HTMLElement,
): Promise<void> {
  await user.click(within(dialog).getByRole("button", { name: "裁切" }));
  await within(dialog).findByRole("button", { name: "右轉 90 度" });
}

function transformGroup(dialog: HTMLElement): Element {
  const group = dialog.querySelector("svg.image-editor-stage g[transform]");
  if (!(group instanceof Element)) {
    throw new Error("content transform group not found");
  }
  return group;
}

function cropFrame(dialog: HTMLElement): { x: number; y: number; width: number; height: number } {
  const frame = dialog.querySelector('rect[data-drag="crop-move"]');
  if (!(frame instanceof Element)) {
    throw new Error("crop frame not found");
  }
  return {
    x: Number(frame.getAttribute("x")),
    y: Number(frame.getAttribute("y")),
    width: Number(frame.getAttribute("width")),
    height: Number(frame.getAttribute("height")),
  };
}

function dragHandle(
  dialog: HTMLElement,
  handle: "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w",
  dx: number,
  dy: number,
): void {
  const element = dialog.querySelector(`[data-drag="crop-resize"][data-handle="${handle}"]`);
  if (element === null) {
    throw new Error(`handle ${handle} not found`);
  }
  fireEvent.mouseDown(element, { clientX: 400, clientY: 300 });
  fireEvent.mouseMove(window, { clientX: 400 + dx, clientY: 300 + dy });
  fireEvent.mouseUp(window);
}

/** Plane point -> client point for the jsdom fallback stage (900x520). */
function clientPoint(x: number, y: number): { clientX: number; clientY: number } {
  const width = 900;
  const height = 520;
  const scale = Math.min(width / 800, height / 600);
  const offsetX = (width - 800 * scale) / 2;
  const offsetY = (height - 600 * scale) / 2;
  return { clientX: offsetX + x * scale, clientY: offsetY + y * scale };
}

/** Draw one rectangle on the stage in plane coordinates (rect tool). */
async function drawRect(
  user: ReturnType<typeof userEvent.setup>,
  dialog: HTMLElement,
  from: { x: number; y: number },
  to: { x: number; y: number },
): Promise<void> {
  await user.click(within(dialog).getByRole("button", { name: "矩形" }));
  const stage = dialog.querySelector("svg.image-editor-stage");
  if (stage === null) {
    throw new Error("stage not rendered");
  }
  fireEvent.mouseDown(stage, clientPoint(from.x, from.y));
  fireEvent.mouseMove(window, clientPoint(to.x, to.y));
  fireEvent.mouseUp(window);
}

/** The persisted edit state of one usage inside the latest saved payload. */
function savedEdit(
  body: Record<string, unknown>,
  groupIndex = 0,
  usageIndex = 0,
): ImageEditState | null {
  const steps = body["common_steps"] as InspectionCanvasNode[];
  const groups = (steps[0]?.figure_groups ?? []) as InspectionFigureGroup[];
  const usage = (groups[groupIndex]?.usages ?? [])[usageIndex];
  return (usage?.edit as ImageEditState | undefined) ?? null;
}

function workPutCount(api: { requests: RecordedRequest[] }): number {
  return api.requests.filter(
    (entry) => entry.method === "PUT" && entry.path.includes("/api/inspection-work/work"),
  ).length;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("非破壞式圖片編輯器", () => {
  it("畫布縮圖載入縮圖變體，編輯器仍載入原圖", async () => {
    mockInspectionApi({
      groups: [
        {
          group_id: "group-a",
          layout: "single",
          caption: "圖組一",
          usages: [{ usage_id: "usage-1", material_id: "photo-1" }],
        },
      ],
    });
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const canvasImage = await within(nodeOf("step-1")).findByRole("img", {
      name: "第 1 張圖片",
    });
    expect(canvasImage.getAttribute("src")).toContain("variant=thumb");
    expect(canvasImage.getAttribute("src")).toContain("v=version-1");

    const dialog = await openEditorAt(user, 0);
    const source = dialog.querySelector<HTMLImageElement>("img.image-editor__source");
    expect(source).not.toBeNull();
    expect(source?.getAttribute("src")).toContain("photo-1");
    expect(source?.getAttribute("src")).not.toContain("variant=thumb");
  });

  it("載入原始素材與預設狀態；裁切模式旋轉 90 度不放大圖片，重載後延續編輯", async () => {
    const api = mockInspectionApi({
      groups: [
        {
          group_id: "group-a",
          layout: "single",
          caption: "圖組一",
          usages: [{ usage_id: "usage-1", material_id: "photo-1" }],
        },
      ],
    });
    const user = userEvent.setup();
    const view = renderTab();
    await openWork(user);

    const dialog = await openEditorAt(user, 0);
    // Without a stored state the editor measures the original file first.
    expect(within(dialog).getByText("載入原始圖片中")).toBeInTheDocument();
    // No numeric fields exist anymore: the crop is mouse-only.
    expect(within(dialog).queryAllByRole("textbox")).toHaveLength(0);
    loadSourceImage();

    await enterCrop(user, dialog);
    await user.click(within(dialog).getByRole("button", { name: "右轉 90 度" }));
    await waitFor(() => expect(api.putBodies).toHaveLength(1));
    const edit = savedEdit(api.putBodies[0]!);
    expect(edit).not.toBeNull();
    expect(edit!.rotation).toBe(90);
    expect(edit!.source_width).toBe(800);
    // The scale stays 1. The crop shrinks about its centre to fit the rotated
    // footprint, so the framed content does not jump to an edge.
    expect(edit!.scale).toBe(1);
    expect(edit!.crop).toEqual({ x: 100, y: 75, width: 600, height: 450 });
    await waitFor(() => expect(within(dialog).getByText("已儲存")).toBeInTheDocument());

    await user.click(within(dialog).getByRole("button", { name: "關閉" }));
    await waitFor(() => expect(editorOpen()).toBe(false));

    // A reload re-reads the persisted state instead of any editor internals.
    view.unmount();
    renderTab();
    await openWork(user);
    const reopened = await openEditorAt(user, 0);
    await enterCrop(user, reopened);
    expect(cropFrame(reopened)).toMatchObject({ x: 100, y: 75, width: 600, height: 450 });
    expect(api.putBodies).toHaveLength(1);
  });

  it("後端以不同欄位順序回傳圖片編輯後仍顯示已儲存", async () => {
    const api = mockInspectionApi({
      backendOrderedResponses: true,
      groups: [
        {
          group_id: "group-a",
          layout: "single",
          caption: "圖組一",
          usages: [{ usage_id: "usage-1", material_id: "photo-1" }],
        },
      ],
    });
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const dialog = await openEditorAt(user, 0);
    loadSourceImage();
    await enterCrop(user, dialog);
    await user.click(within(dialog).getByRole("button", { name: "右轉 90 度" }));
    await waitFor(() => expect(api.putBodies).toHaveLength(1));
    // The server normalized edit uses a different key order; the editor must
    // adopt it instead of reporting a permanent unsaved state.
    await waitFor(() =>
      expect(dialog.querySelector(".image-editor-save")?.textContent).toBe("已儲存"),
    );
  });

  it("拖曳期間不保存，手勢結束時保存一次；框內平移與把手縮放各自一次保存", async () => {
    const api = mockInspectionApi({
      groups: [
        {
          group_id: "group-a",
          layout: "single",
          caption: "圖組一",
          usages: [
            { usage_id: "usage-1", material_id: "photo-1", edit: editFixture({ scale: 2 }) },
          ],
        },
      ],
    });
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const dialog = await openEditorAt(user, 0);
    // Opening the editor alone schedules nothing.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(workPutCount(api)).toBe(0);

    await enterCrop(user, dialog);
    const pan = dialog.querySelector('[data-drag="crop-pan"]');
    expect(pan).not.toBeNull();
    fireEvent.mouseDown(pan!, { clientX: 200, clientY: 200 });
    fireEvent.mouseMove(window, { clientX: 260, clientY: 220 });
    fireEvent.mouseMove(window, { clientX: 300, clientY: 240 });
    await new Promise((resolve) => setTimeout(resolve, 0));
    // The gesture only updates the stage so far.
    expect(workPutCount(api)).toBe(0);
    fireEvent.mouseUp(window);
    await waitFor(() => expect(api.putBodies).toHaveLength(1));
    const panned = savedEdit(api.putBodies[0]!);
    expect(panned!.translate!.x).toBeGreaterThan(0);
    expect(panned!.crop).toEqual({ x: 0, y: 0, width: 800, height: 600 });
    await waitFor(() => expect(within(dialog).getByText("已儲存")).toBeInTheDocument());

    dragHandle(dialog, "se", -200, -150);
    await waitFor(() => expect(api.putBodies).toHaveLength(2));
    const cropped = savedEdit(api.putBodies[1]!);
    expect(cropped!.crop.width).toBeLessThan(800);
    expect(cropped!.crop.height).toBeLessThan(600);
    // One gesture, one save: nothing else followed.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(api.putBodies).toHaveLength(2);
  });

  it("完全位於裁切外的標註保留並提示，縮圖不顯示，擴大裁切後恢復", async () => {
    const api = mockInspectionApi({
      groups: [
        {
          group_id: "group-a",
          layout: "single",
          caption: "圖組一",
          usages: [
            {
              usage_id: "usage-1",
              material_id: "photo-1",
              edit: editFixture({
                crop: { x: 0, y: 0, width: 400, height: 300 },
                annotations: [
                  {
                    annotation_id: "far",
                    cx: 700,
                    cy: 500,
                    width: 60,
                    height: 40,
                    rotation: 0,
                    color: "#ff0000",
                    line_width: 6,
                  },
                ],
              }),
            },
          ],
        },
      ],
    });
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    // The projection hides the out-of-crop annotation from the thumbnail.
    const thumb = thumbs()[0]!;
    const preview = within(thumb).getByRole("img", { name: "第 1 張圖片" });
    expect(preview.tagName.toLowerCase()).toBe("svg");
    expect(preview.querySelectorAll("[data-annotation-id]")).toHaveLength(0);

    const dialog = await openEditorAt(user, 0);
    expect(within(dialog).getByText("有 1 個標註位於裁切範圍外")).toBeInTheDocument();

    // Widen the crop to the whole image with the east and south handles.
    await enterCrop(user, dialog);
    dragHandle(dialog, "e", 2000, 0);
    await waitFor(() => expect(api.putBodies).toHaveLength(1));
    dragHandle(dialog, "s", 0, 2000);
    await waitFor(() => expect(api.putBodies).toHaveLength(2));

    await user.click(within(dialog).getByRole("button", { name: "選取" }));
    expect(within(dialog).queryByText("有 1 個標註位於裁切範圍外")).toBeNull();

    await user.click(within(dialog).getByRole("button", { name: "關閉" }));
    await waitFor(() => expect(editorOpen()).toBe(false));

    // The annotation was kept the whole time, not dropped when it was hidden.
    const last = savedEdit(api.putBodies[1]!);
    expect(last!.annotations).toHaveLength(1);
    expect(last!.annotations![0]!.annotation_id).toBe("far");

    const shown = within(thumbs()[0]!).getByRole("img", { name: "第 1 張圖片" });
    expect(shown.querySelectorAll("[data-annotation-id]")).toHaveLength(1);
  });

  it("拖曳繪製的標註落在拖曳範圍，重設圖片變換與刪除單一標註互相獨立", async () => {
    const annotation = {
      annotation_id: "seeded",
      cx: 400,
      cy: 300,
      width: 120,
      height: 80,
      rotation: 15,
      color: "#ff0000",
      line_width: 12,
    };
    const api = mockInspectionApi({
      groups: [
        {
          group_id: "group-a",
          layout: "single",
          caption: "圖組一",
          usages: [
            {
              usage_id: "usage-1",
              material_id: "photo-1",
              edit: editFixture({ rotation: 30, scale: 2, annotations: [annotation] }),
            },
          ],
        },
      ],
    });
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const dialog = await openEditorAt(user, 0);
    expect(transformGroup(dialog).getAttribute("transform")).toContain("rotate(30)");

    // Drag a 200x200 plane rectangle centred on the crop; the image is scaled
    // by 2, so the stored annotation is 100x100 and stays axis-aligned.
    await drawRect(user, dialog, { x: 300, y: 200 }, { x: 500, y: 400 });
    await waitFor(() => expect(api.putBodies).toHaveLength(1));
    const added = savedEdit(api.putBodies[0]!);
    expect(added!.annotations).toHaveLength(2);
    expect(added!.annotations![1]!.cx).toBeCloseTo(400, 4);
    expect(added!.annotations![1]!.cy).toBeCloseTo(300, 4);
    expect(added!.annotations![1]!.width).toBeCloseTo(100, 4);
    expect(added!.annotations![1]!.height).toBeCloseTo(100, 4);
    expect(added!.annotations![1]!.rotation).toBeCloseTo(-30, 4);
    expect(added!.annotations![1]!.line_width).toBe(6);

    await user.click(within(dialog).getByRole("button", { name: "重設圖片變換" }));
    await waitFor(() => expect(api.putBodies).toHaveLength(2));
    const reset = savedEdit(api.putBodies[1]!);
    expect(reset!.rotation).toBe(0);
    expect(reset!.scale).toBe(1);
    expect(reset!.flip_x).toBe(false);
    expect(reset!.crop).toEqual({ x: 0, y: 0, width: 800, height: 600 });
    // Resetting the transform must not touch the annotations.
    expect(reset!.annotations).toHaveLength(2);

    // Select one annotation on the stage and delete only that one.
    await user.click(dialog.querySelector('[data-annotation-id="seeded"]')!);
    fireEvent.keyDown(document.body, { key: "Delete" });
    await waitFor(() => expect(api.putBodies).toHaveLength(3));
    const deleted = savedEdit(api.putBodies[2]!);
    expect(deleted!.annotations).toHaveLength(1);
    expect(deleted!.annotations![0]!.annotation_id).not.toBe("seeded");
    // Deleting an annotation must not touch the transform.
    expect(deleted!.crop).toEqual({ x: 0, y: 0, width: 800, height: 600 });
  });

  it("同一素材的不同使用位置保存彼此獨立，重載後依然各自保存", async () => {
    const api = mockInspectionApi({
      groups: [
        {
          group_id: "group-a",
          layout: "single",
          caption: "圖組一",
          usages: [
            {
              usage_id: "usage-1",
              material_id: "photo-1",
              edit: editFixture({ rotation: 30, scale: 2 }),
            },
          ],
        },
        {
          group_id: "group-b",
          layout: "single",
          caption: "圖組二",
          usages: [{ usage_id: "usage-2", material_id: "photo-1" }],
        },
      ],
    });
    const user = userEvent.setup();
    const view = renderTab();
    await openWork(user);

    const first = await openEditorAt(user, 0);
    await enterCrop(user, first);
    await user.click(within(first).getByRole("button", { name: "右轉 90 度" }));
    await waitFor(() => expect(api.putBodies).toHaveLength(1));
    expect(savedEdit(api.putBodies[0]!)!.rotation).toBe(120);
    await waitFor(() => expect(within(first).getByText("已儲存")).toBeInTheDocument());
    await user.click(within(first).getByRole("button", { name: "關閉" }));
    await waitFor(() => expect(editorOpen()).toBe(false));

    // Reload: both usages point at the same original file but keep their own
    // state, visible straight from the persisted projections.
    view.unmount();
    renderTab();
    await openWork(user);
    expect(
      within(thumbs()[0]!).getByRole("img", { name: "第 1 張圖片" }).tagName.toLowerCase(),
    ).toBe("svg");
    const untouched = within(thumbs()[1]!).getByRole("img", { name: "第 1 張圖片" });
    expect(untouched.tagName.toLowerCase()).toBe("img");
    expect(untouched.getAttribute("src")).toContain("photo-1");

    const second = await openEditorAt(user, 1);
    loadSourceImage();
    expect(transformGroup(second).getAttribute("transform")).toContain("rotate(0)");
    await user.click(within(second).getByRole("button", { name: "關閉" }));
    await waitFor(() => expect(editorOpen()).toBe(false));
    // Opening and closing the untouched usage saved nothing.
    expect(api.putBodies).toHaveLength(1);

    const reopened = await openEditorAt(user, 0);
    expect(transformGroup(reopened).getAttribute("transform")).toContain("rotate(120)");
    expect(transformGroup(reopened).getAttribute("transform")).toContain("scale(2,2)");
  });

  it("保存失敗時保留本機狀態並顯示重新儲存，關閉被擋下直到保存成功", async () => {
    const api = mockInspectionApi({
      failWorkSaves: 1,
      groups: [
        {
          group_id: "group-a",
          layout: "single",
          caption: "圖組一",
          usages: [{ usage_id: "usage-1", material_id: "photo-1", edit: editFixture() }],
        },
      ],
    });
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const dialog = await openEditorAt(user, 0);
    await enterCrop(user, dialog);
    await user.click(within(dialog).getByRole("button", { name: "右轉 90 度" }));
    const failure = await within(dialog).findByText("儲存失敗，圖片編輯狀態仍保留在本機");
    expect(failure).toBeInTheDocument();
    expect(within(dialog).getByText("儲存失敗")).toBeInTheDocument();
    // The local state survives the failure instead of reverting.
    expect(transformGroup(dialog).getAttribute("transform")).toContain("rotate(90)");

    // Closing while the save is failed keeps the editor open.
    await user.click(within(dialog).getByRole("button", { name: "關閉" }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(editorOpen()).toBe(true);

    await user.click(within(dialog).getByRole("button", { name: "重新儲存" }));
    await waitFor(() => expect(within(dialog).getByText("已儲存")).toBeInTheDocument());
    expect(within(dialog).queryByText("儲存失敗，圖片編輯狀態仍保留在本機")).toBeNull();
    expect(api.putBodies).toHaveLength(1);
    expect(savedEdit(api.putBodies[0]!)!.rotation).toBe(90);

    await user.click(within(dialog).getByRole("button", { name: "關閉" }));
    await waitFor(() => expect(editorOpen()).toBe(false));
  });

  it("關閉前等待最後保存完成後才離開", async () => {
    const api = mockInspectionApi({
      holdWorkSaves: true,
      groups: [
        {
          group_id: "group-a",
          layout: "single",
          caption: "圖組一",
          usages: [{ usage_id: "usage-1", material_id: "photo-1", edit: editFixture() }],
        },
      ],
    });
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const dialog = await openEditorAt(user, 0);
    await enterCrop(user, dialog);
    await user.click(within(dialog).getByRole("button", { name: "右轉 90 度" }));
    await waitFor(() => expect(api.heldSaves()).toBe(1));
    expect(within(dialog).getByText("儲存中")).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "關閉" }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    // The editor stays until the in-flight save it started has finished.
    expect(editorOpen()).toBe(true);

    api.releaseHold();
    await waitFor(() => expect(editorOpen()).toBe(false));
    expect(api.putBodies).toHaveLength(1);
    expect(savedEdit(api.putBodies[0]!)!.rotation).toBe(90);
  });

  it("復原與重做在工作階段內有效，離開後只保留最後保存的狀態", async () => {
    const api = mockInspectionApi({
      groups: [
        {
          group_id: "group-a",
          layout: "single",
          caption: "圖組一",
          usages: [{ usage_id: "usage-1", material_id: "photo-1", edit: editFixture() }],
        },
      ],
    });
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const dialog = await openEditorAt(user, 0);
    await enterCrop(user, dialog);
    await user.click(within(dialog).getByRole("button", { name: "右轉 90 度" }));
    await waitFor(() => expect(api.putBodies).toHaveLength(1));
    await user.click(within(dialog).getByRole("button", { name: "右轉 90 度" }));
    await waitFor(() => expect(api.putBodies).toHaveLength(2));
    expect(savedEdit(api.putBodies[1]!)!.rotation).toBe(180);

    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
    await waitFor(() => expect(api.putBodies).toHaveLength(3));
    expect(savedEdit(api.putBodies[2]!)!.rotation).toBe(90);
    expect(transformGroup(dialog).getAttribute("transform")).toContain("rotate(90)");

    await user.click(within(dialog).getByRole("button", { name: "重做" }));
    await waitFor(() => expect(api.putBodies).toHaveLength(4));
    expect(savedEdit(api.putBodies[3]!)!.rotation).toBe(180);
    expect(transformGroup(dialog).getAttribute("transform")).toContain("rotate(180)");

    await waitFor(() => expect(within(dialog).getByText("已儲存")).toBeInTheDocument());
    await user.click(within(dialog).getByRole("button", { name: "關閉" }));
    await waitFor(() => expect(editorOpen()).toBe(false));

    // Reopening starts a fresh session: the last saved state but no history.
    const reopened = await openEditorAt(user, 0);
    expect(within(reopened).getByRole("button", { name: "復原" })).toBeDisabled();
    expect(within(reopened).getByRole("button", { name: "重做" })).toBeDisabled();
    expect(api.putBodies).toHaveLength(4);
  });

  it("編輯期間畫布維持凍結，關閉後才套用一次最新結果", async () => {
    const api = mockInspectionApi({
      groups: [
        {
          group_id: "group-a",
          layout: "single",
          caption: "圖組一",
          usages: [{ usage_id: "usage-1", material_id: "photo-1" }],
        },
      ],
    });
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const beforeHtml = thumbs()[0]!.innerHTML;
    const beforeSrc = within(thumbs()[0]!)
      .getByRole("img", { name: "第 1 張圖片" })
      .getAttribute("src");
    const workspaceGetsBefore = api.workspaceGets();

    const dialog = await openEditorAt(user, 0);
    loadSourceImage();
    await enterCrop(user, dialog);
    await user.click(within(dialog).getByRole("button", { name: "右轉 90 度" }));
    await waitFor(() => expect(api.putBodies).toHaveLength(1));
    await waitFor(() => expect(within(dialog).getByText("已儲存")).toBeInTheDocument());

    // 存檔成功但畫布尚未套用：同一個縮圖節點與網址，沒有換成 SVG 投影，
    // 工作區查詢也沒有因為這次存檔失效。
    expect(thumbs()[0]!.innerHTML).toBe(beforeHtml);
    const during = within(thumbs()[0]!).getByRole("img", { name: "第 1 張圖片" });
    expect(during.tagName.toLowerCase()).toBe("img");
    expect(during.getAttribute("src")).toBe(beforeSrc);
    expect(api.workspaceGets()).toBe(workspaceGetsBefore);

    await user.click(within(dialog).getByRole("button", { name: "關閉" }));
    await waitFor(() => expect(editorOpen()).toBe(false));
    // 關閉後套用一次：縮圖改成帶旋轉的 SVG 投影，工作區查詢只更新一次。
    await waitFor(() => {
      const after = within(thumbs()[0]!).getByRole("img", { name: "第 1 張圖片" });
      expect(after.tagName.toLowerCase()).toBe("svg");
      expect(after.querySelector("image")?.getAttribute("transform")).toContain("rotate(90)");
    });
    await waitFor(() => expect(api.workspaceGets()).toBe(workspaceGetsBefore + 1));
  });

  it("存檔失敗時畫布不套用排隊結果，重試成功並關閉後才套用", async () => {
    const api = mockInspectionApi({
      failWorkSaves: 1,
      groups: [
        {
          group_id: "group-a",
          layout: "single",
          caption: "圖組一",
          usages: [{ usage_id: "usage-1", material_id: "photo-1" }],
        },
      ],
    });
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const beforeHtml = thumbs()[0]!.innerHTML;
    const beforeSrc = within(thumbs()[0]!)
      .getByRole("img", { name: "第 1 張圖片" })
      .getAttribute("src");
    const workspaceGetsBefore = api.workspaceGets();

    const dialog = await openEditorAt(user, 0);
    loadSourceImage();
    await enterCrop(user, dialog);
    await user.click(within(dialog).getByRole("button", { name: "右轉 90 度" }));
    await within(dialog).findByText("儲存失敗，圖片編輯狀態仍保留在本機");
    expect(editorOpen()).toBe(true);
    const failed = within(thumbs()[0]!).getByRole("img", { name: "第 1 張圖片" });
    expect(failed.tagName.toLowerCase()).toBe("img");
    expect(failed.getAttribute("src")).toBe(beforeSrc);
    expect(api.workspaceGets()).toBe(workspaceGetsBefore);

    // 失敗時關閉被擋下，本機狀態與重試按鈕都保留。
    await user.click(within(dialog).getByRole("button", { name: "關閉" }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(editorOpen()).toBe(true);

    await user.click(within(dialog).getByRole("button", { name: "重新儲存" }));
    await waitFor(() => expect(within(dialog).getByText("已儲存")).toBeInTheDocument());
    expect(api.putBodies).toHaveLength(1);
    // 重試成功仍在編輯期間，畫布維持凍結。
    expect(thumbs()[0]!.innerHTML).toBe(beforeHtml);
    expect(api.workspaceGets()).toBe(workspaceGetsBefore);

    await user.click(within(dialog).getByRole("button", { name: "關閉" }));
    await waitFor(() => expect(editorOpen()).toBe(false));
    await waitFor(() => {
      const after = within(thumbs()[0]!).getByRole("img", { name: "第 1 張圖片" });
      expect(after.tagName.toLowerCase()).toBe("svg");
      expect(after.querySelector("image")?.getAttribute("transform")).toContain("rotate(90)");
    });
    await waitFor(() => expect(api.workspaceGets()).toBe(workspaceGetsBefore + 1));
  });

  it("未開啟編輯器時一般自動儲存仍會立即刷新工作區快取", async () => {
    const api = mockInspectionApi({
      groups: [
        {
          group_id: "group-a",
          layout: "single",
          caption: "圖組一",
          usages: [{ usage_id: "usage-1", material_id: "photo-1" }],
        },
      ],
    });
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const captionInput = within(nodeOf("step-1")).getByLabelText("圖說");
    const workspaceGetsBefore = api.workspaceGets();
    fireEvent.change(captionInput, { target: { value: "外觀照片" } });
    fireEvent.blur(captionInput);
    await waitFor(() => expect(api.putBodies).toHaveLength(1));
    await waitFor(() =>
      expect(
        (api.putBodies[0]!["common_steps"] as InspectionCanvasNode[])[0]?.figure_groups?.[0]
          ?.caption,
      ).toBe("外觀照片"),
    );
    // 沒有編輯器時，存檔成功照舊通知工作區快取，不會被凍結邏輯跳過。
    await waitFor(() => expect(api.workspaceGets()).toBe(workspaceGetsBefore + 1));
    expect(within(nodeOf("step-1")).getByLabelText("圖說")).toHaveValue("外觀照片");
  });
});
