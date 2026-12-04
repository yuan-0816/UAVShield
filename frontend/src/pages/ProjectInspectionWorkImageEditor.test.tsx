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

function mockInspectionApi(
  options: {
    groups?: InspectionFigureGroup[];
    failWorkSaves?: number;
    holdWorkSaves?: boolean;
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
      return jsonResponse({ ...server });
    }
    if (method === "GET" && url.includes("/api/inspection-work/work")) {
      return jsonResponse({ ...server });
    }
    throw new Error(`unexpected ${method} ${url}`);
  });

  return {
    server,
    putBodies,
    requests,
    heldSaves: () => heldSaves,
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

function numberField(dialog: HTMLElement, label: string): HTMLInputElement {
  return within(dialog).getByLabelText(label) as HTMLInputElement;
}

function commitNumber(dialog: HTMLElement, label: string, value: string): void {
  const field = numberField(dialog, label);
  fireEvent.change(field, { target: { value } });
  fireEvent.blur(field);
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

    const dialog = await openEditorAt(user, 0);
    const source = dialog.querySelector<HTMLImageElement>("img.image-editor__source");
    expect(source).not.toBeNull();
    expect(source?.getAttribute("src")).toContain("photo-1");
    expect(source?.getAttribute("src")).not.toContain("variant=thumb");
  });

  it("載入原始素材與預設狀態，旋轉後以覆蓋裁切的最低縮放保存，重載後延續編輯", async () => {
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
    expect(within(dialog).queryByLabelText("旋轉角度")).toBeNull();
    loadSourceImage();
    expect((numberField(dialog, "裁切寬") as HTMLInputElement).value).toBe("800");

    commitNumber(dialog, "旋轉角度", "90");
    await waitFor(() => expect(api.putBodies).toHaveLength(1));
    const edit = savedEdit(api.putBodies[0]!);
    expect(edit).not.toBeNull();
    expect(edit!.rotation).toBe(90);
    expect(edit!.source_width).toBe(800);
    // A 90 degree turn of the full window must zoom in enough to cover it.
    expect(edit!.scale).toBeGreaterThanOrEqual(1.33);
    await waitFor(() => expect(within(dialog).getByText("已儲存")).toBeInTheDocument());

    await user.click(within(dialog).getByRole("button", { name: /關閉/ }));
    await waitFor(() => expect(editorOpen()).toBe(false));

    // A reload re-reads the persisted state instead of any editor internals.
    view.unmount();
    renderTab();
    await openWork(user);
    const reopened = await openEditorAt(user, 0);
    expect(numberField(reopened, "旋轉角度").value).toBe("90");
    expect(numberField(reopened, "裁切寬").value).toBe("800");
    expect(api.putBodies).toHaveLength(1);
  });

  it("拖曳期間不保存，手勢結束時保存一次；裁切模式的角落拖曳也是單次保存", async () => {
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

    const stage = dialog.querySelector("svg.image-editor__stage");
    expect(stage).not.toBeNull();
    const panTarget = stage!.querySelector('[data-drag="pan"]');
    expect(panTarget).not.toBeNull();

    fireEvent.mouseDown(panTarget!, { clientX: 200, clientY: 200 });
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

    fireEvent.click(within(dialog).getByRole("radio", { name: "裁切" }));
    const handle = dialog.querySelector('[data-corner="se"]');
    expect(handle).not.toBeNull();
    fireEvent.mouseDown(handle!, { clientX: 500, clientY: 300 });
    fireEvent.mouseMove(window, { clientX: 460, clientY: 270 });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(workPutCount(api)).toBe(1);
    fireEvent.mouseUp(window);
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
                    line_width: "medium",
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
    expect(preview.querySelectorAll("rect")).toHaveLength(0);

    const dialog = await openEditorAt(user, 0);
    expect(within(dialog).getByText("有 1 個標註位於裁切範圍外")).toBeInTheDocument();

    commitNumber(dialog, "裁切寬", "800");
    await waitFor(() => expect(api.putBodies).toHaveLength(1));
    commitNumber(dialog, "裁切高", "600");
    await waitFor(() => expect(api.putBodies).toHaveLength(2));
    expect(within(dialog).queryByText("有 1 個標註位於裁切範圍外")).toBeNull();

    await user.click(within(dialog).getByRole("button", { name: /關閉/ }));
    await waitFor(() => expect(editorOpen()).toBe(false));

    // The annotation was kept the whole time, not dropped when it was hidden.
    const last = savedEdit(api.putBodies[1]!);
    expect(last!.annotations).toHaveLength(1);
    expect(last!.annotations![0]!.annotation_id).toBe("far");

    const shown = within(thumbs()[0]!).getByRole("img", { name: "第 1 張圖片" });
    expect(shown.querySelectorAll("rect")).toHaveLength(1);
  });

  it("新增標註落在裁切中心，重設圖片變換與移除所有標註互相獨立", async () => {
    const annotation = {
      annotation_id: "seeded",
      cx: 400,
      cy: 300,
      width: 120,
      height: 80,
      rotation: 15,
      color: "#ff0000",
      line_width: "thick" as const,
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
    expect(numberField(dialog, "旋轉角度").value).toBe("30");

    await user.click(within(dialog).getByRole("button", { name: "新增標註" }));
    await waitFor(() => expect(api.putBodies).toHaveLength(1));
    const added = savedEdit(api.putBodies[0]!);
    expect(added!.annotations).toHaveLength(2);
    // Half of the crop window: centered on the crop in content coordinates.
    expect(added!.annotations![1]!.cx).toBeCloseTo(400, 4);
    expect(added!.annotations![1]!.cy).toBeCloseTo(300, 4);
    expect(added!.annotations![1]!.width).toBeCloseTo(100, 4);

    await user.click(within(dialog).getByRole("button", { name: "重設圖片變換" }));
    await waitFor(() => expect(api.putBodies).toHaveLength(2));
    const reset = savedEdit(api.putBodies[1]!);
    expect(reset!.rotation).toBe(0);
    expect(reset!.scale).toBe(1);
    expect(reset!.crop).toEqual({ x: 0, y: 0, width: 800, height: 600 });
    // Resetting the transform must not touch the annotations.
    expect(reset!.annotations).toHaveLength(2);

    commitNumber(dialog, "旋轉角度", "45");
    await waitFor(() => expect(api.putBodies).toHaveLength(3));
    expect(savedEdit(api.putBodies[2]!)!.rotation).toBe(45);

    await user.click(within(dialog).getByRole("button", { name: "移除所有標註" }));
    await user.click(await screen.findByRole("button", { name: "刪除" }));
    await waitFor(() => expect(api.putBodies).toHaveLength(4));
    const cleared = savedEdit(api.putBodies[3]!);
    expect(cleared!.annotations).toEqual([]);
    // Clearing the annotations must not touch the transform.
    expect(cleared!.rotation).toBe(45);
    expect(cleared!.crop).toEqual({ x: 0, y: 0, width: 800, height: 600 });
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
    expect(numberField(first, "旋轉角度").value).toBe("30");
    commitNumber(first, "旋轉角度", "45");
    await waitFor(() => expect(api.putBodies).toHaveLength(1));
    await waitFor(() => expect(within(first).getByText("已儲存")).toBeInTheDocument());
    await user.click(within(first).getByRole("button", { name: /關閉/ }));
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
    expect(numberField(second, "旋轉角度").value).toBe("0");
    await user.click(within(second).getByRole("button", { name: /關閉/ }));
    await waitFor(() => expect(editorOpen()).toBe(false));
    // Opening and closing the untouched usage saved nothing.
    expect(api.putBodies).toHaveLength(1);

    const reopened = await openEditorAt(user, 0);
    expect(numberField(reopened, "旋轉角度").value).toBe("45");
    expect(numberField(reopened, "縮放").value).toBe("2");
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
    commitNumber(dialog, "旋轉角度", "90");
    const failure = await within(dialog).findByText("儲存失敗，圖片編輯狀態仍保留在本機");
    expect(failure).toBeInTheDocument();
    expect(within(dialog).getByText("儲存失敗")).toBeInTheDocument();
    // The local state survives the failure instead of reverting.
    expect(numberField(dialog, "旋轉角度").value).toBe("90");

    // Closing while the save is failed keeps the editor open.
    await user.click(within(dialog).getByRole("button", { name: /關閉/ }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(editorOpen()).toBe(true);

    await user.click(within(dialog).getByRole("button", { name: "重新儲存" }));
    await waitFor(() => expect(within(dialog).getByText("已儲存")).toBeInTheDocument());
    expect(within(dialog).queryByText("儲存失敗，圖片編輯狀態仍保留在本機")).toBeNull();
    expect(api.putBodies).toHaveLength(1);
    expect(savedEdit(api.putBodies[0]!)!.rotation).toBe(90);

    await user.click(within(dialog).getByRole("button", { name: /關閉/ }));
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
    commitNumber(dialog, "旋轉角度", "90");
    await waitFor(() => expect(api.heldSaves()).toBe(1));
    expect(within(dialog).getByText("儲存中")).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: /關閉/ }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    // The editor stays until the in-flight save it started has finished.
    expect(editorOpen()).toBe(true);

    api.releaseHold();
    await waitFor(() => expect(editorOpen()).toBe(false));
    expect(api.putBodies).toHaveLength(1);
    expect(savedEdit(api.putBodies[0]!)!.rotation).toBe(90);
  });

  it("復原與重做在工作階段內行作，離開後只保留最後保存的狀態", async () => {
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
    commitNumber(dialog, "旋轉角度", "90");
    await waitFor(() => expect(api.putBodies).toHaveLength(1));
    commitNumber(dialog, "旋轉角度", "45");
    await waitFor(() => expect(api.putBodies).toHaveLength(2));

    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
    await waitFor(() => expect(api.putBodies).toHaveLength(3));
    expect(savedEdit(api.putBodies[2]!)!.rotation).toBe(90);
    expect(numberField(dialog, "旋轉角度").value).toBe("90");

    await user.click(within(dialog).getByRole("button", { name: "重做" }));
    await waitFor(() => expect(api.putBodies).toHaveLength(4));
    expect(savedEdit(api.putBodies[3]!)!.rotation).toBe(45);
    expect(numberField(dialog, "旋轉角度").value).toBe("45");

    await waitFor(() => expect(within(dialog).getByText("已儲存")).toBeInTheDocument());
    await user.click(within(dialog).getByRole("button", { name: /關閉/ }));
    await waitFor(() => expect(editorOpen()).toBe(false));

    // Reopening starts a fresh session: the last saved state but no history.
    const reopened = await openEditorAt(user, 0);
    expect(numberField(reopened, "旋轉角度").value).toBe("45");
    expect(within(reopened).getByRole("button", { name: "復原" })).toBeDisabled();
    expect(within(reopened).getByRole("button", { name: "重做" })).toBeDisabled();
    expect(api.putBodies).toHaveLength(4);
  });
});
