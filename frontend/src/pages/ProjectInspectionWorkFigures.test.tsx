import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import "../i18n";
import type { InspectionCanvasNode, InspectionScenario } from "../api/inspectionWork";
import { FIELD_TOKEN_END, FIELD_TOKEN_START } from "./inspectionFieldTokens";
import { FIGURE_MATERIAL_MIME } from "./inspectionFigureNumbers";
import { ProjectInspectionWorkTab } from "./ProjectInspectionWorkTab";

// React Flow rendering makes these interaction tests heavier than average, and
// the shared machine load pushes the default 5s limit into flake territory.
vi.setConfig({ testTimeout: 15000 });

function jsonResponse(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body } as Response;
}

function errorResponse(status: number, body: unknown): Response {
  return { ok: false, status, json: async () => body } as Response;
}

function figureToken(groupId: string): string {
  return `${FIELD_TOKEN_START}g:${groupId}${FIELD_TOKEN_END}`;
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

type FigureUsage = { usage_id: string; material_id: string };

type FigureGroup = {
  group_id: string;
  layout: "single" | "double";
  caption: string;
  usages: FigureUsage[];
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

function initialServerWork(): ServerWork {
  return {
    project_id: "project-1",
    chapter_id: "6",
    test_item_id: "6.1.1",
    target: "UAV",
    work_id: "work-1",
    status: "not_started",
    revision: 0,
    note: "",
    common_steps: [{ node_id: "step-1", kind: "operation", text: "" }],
    scenarios: [],
  };
}

function everyNode(server: ServerWork): InspectionCanvasNode[] {
  return [...server.common_steps, ...server.scenarios.flatMap((entry) => entry.nodes ?? [])];
}

function allGroups(server: ServerWork): FigureGroup[] {
  return everyNode(server).flatMap((node) => (node.figure_groups ?? []) as FigureGroup[]);
}

function isUsed(server: ServerWork, photos: ServerMaterial[], materialId: string): boolean {
  const referenced = allGroups(server).some((group) =>
    group.usages.some((usage) => usage.material_id === materialId),
  );
  return referenced && photos.some((entry) => entry.material_id === materialId);
}

type RecordedRequest = { path: string; body: Record<string, unknown>; method: string };

function mutateAddressedNode(
  server: ServerWork,
  body: Record<string, unknown>,
  update: (node: InspectionCanvasNode) => InspectionCanvasNode,
): void {
  const nodeId = String(body["node_id"]);
  const scenarioId = body["scenario_id"];
  server.common_steps = server.common_steps.map((node) =>
    node.node_id === nodeId && scenarioId === null ? update(node) : node,
  );
  server.scenarios = server.scenarios.map((scenario) =>
    scenario.scenario_id === scenarioId
      ? {
          ...scenario,
          nodes: (scenario.nodes ?? []).map((node) =>
            node.node_id === nodeId ? update(node) : node,
          ),
        }
      : scenario,
  );
}

function mockInspectionApi(options: { photos?: ServerMaterial[] } = {}) {
  const server = initialServerWork();
  const photos = options.photos ?? [photo("photo-1", 1)];
  const putBodies: Record<string, unknown>[] = [];
  const requests: RecordedRequest[] = [];
  let figureCounter = 0;
  let usageCounter = 0;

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
    if (url.includes("/api/inspection-work/materials")) {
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
    if (method === "POST" && url.includes("/inspection-work/figure-group")) {
      server.revision += 1;
      const group: FigureGroup = {
        group_id: `group-${++figureCounter}`,
        layout: "single",
        caption: "",
        usages: [],
      };
      mutateAddressedNode(server, body, (node) => ({
        ...node,
        figure_groups: [...((node.figure_groups ?? []) as FigureGroup[]), group],
      }));
      return jsonResponse({ ...server });
    }
    if (method === "DELETE" && url.includes("/inspection-work/figure-group")) {
      const groupId = String(body["group_id"]);
      const token = figureToken(groupId);
      const location = everyNode(server).findIndex((node) => (node.text ?? "").includes(token));
      if (location >= 0) {
        return errorResponse(409, {
          code: "inspection_figure_group_in_use",
          message_key: "errors.inspectionWork.figureGroupInUse",
          field_path: "group_id",
          params: {},
          issues: [
            {
              field_path: "group_id",
              message_key: "errors.inspectionWork.figureGroupInUseLocation",
              params: { location: "共用步驟 2" },
            },
          ],
        });
      }
      server.revision += 1;
      mutateAddressedNode(server, body, (node) => ({
        ...node,
        figure_groups: ((node.figure_groups ?? []) as FigureGroup[]).filter(
          (group) => group.group_id !== groupId,
        ),
      }));
      return jsonResponse({ ...server });
    }
    if (method === "POST" && url.includes("/inspection-work/figure-usage")) {
      server.revision += 1;
      const usage: FigureUsage = {
        usage_id: `usage-${++usageCounter}`,
        material_id: String(body["material_id"]),
      };
      const groupId = String(body["group_id"]);
      mutateAddressedNode(server, body, (node) => ({
        ...node,
        figure_groups: ((node.figure_groups ?? []) as FigureGroup[]).map((group) =>
          group.group_id === groupId ? { ...group, usages: [...group.usages, usage] } : group,
        ),
      }));
      return jsonResponse({ ...server });
    }
    if (method === "DELETE" && url.includes("/inspection-work/figure-usage")) {
      server.revision += 1;
      const usageId = String(body["usage_id"]);
      const strip = (node: InspectionCanvasNode): InspectionCanvasNode => ({
        ...node,
        figure_groups: ((node.figure_groups ?? []) as FigureGroup[]).map((group) => ({
          ...group,
          usages: group.usages.filter((usage) => usage.usage_id !== usageId),
        })),
      });
      server.common_steps = server.common_steps.map(strip);
      server.scenarios = server.scenarios.map((scenario) => ({
        ...scenario,
        nodes: (scenario.nodes ?? []).map(strip),
      }));
      return jsonResponse({ ...server });
    }
    if (method === "GET" && url.includes("/api/inspection-work/work")) {
      return jsonResponse({ ...server });
    }
    throw new Error(`unexpected ${method} ${url}`);
  });

  return { server, photos, putBodies, requests };
}

type ProgressEventLike = { lengthComputable: boolean; loaded: number; total: number };

class FakeUploadRequest {
  static latest: FakeUploadRequest | null = null;
  static all: FakeUploadRequest[] = [];

  status = 0;
  response: unknown = null;
  responseType = "";
  method = "";
  url = "";
  body: unknown = null;
  upload = {
    listeners: [] as Array<(event: ProgressEventLike) => void>,
    addEventListener: (type: string, listener: (event: ProgressEventLike) => void) => {
      if (type === "progress") this.upload.listeners.push(listener);
    },
  };
  listeners = {} as Record<string, Array<() => void>>;

  open(method: string, url: string): void {
    this.method = method;
    this.url = url;
  }

  send(body: unknown): void {
    this.body = body;
    FakeUploadRequest.latest = this;
    FakeUploadRequest.all.push(this);
  }

  abort(): void {
    for (const listener of this.listeners["abort"] ?? []) {
      listener();
    }
  }

  addEventListener(type: string, listener: () => void): void {
    (this.listeners[type] ??= []).push(listener);
  }

  respond(status: number, response: unknown): void {
    this.status = status;
    this.response = response;
    for (const listener of this.listeners["load"] ?? []) {
      listener();
    }
  }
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

/** Let queued timers and microtasks run so "nothing happened" is meaningful. */
async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}

function nodeOf(nodeId: string): HTMLElement {
  const node = document.querySelector(`.react-flow__node[data-id="${nodeId}"]`);
  if (!(node instanceof HTMLElement)) {
    throw new Error(`node ${nodeId} not found`);
  }
  return node;
}

/** Figure group blocks of one node, in saved order. */
function groupBoxes(nodeId: string): HTMLElement[] {
  return Array.from(nodeOf(nodeId).querySelectorAll<HTMLElement>(".inspection-figure"));
}

function dataTransferStub(materialId: string) {
  return {
    effectAllowed: "" as DataTransfer["effectAllowed"],
    dropEffect: "" as DataTransfer["dropEffect"],
    setData: vi.fn(),
    getData: vi.fn((type: string) => (type === FIGURE_MATERIAL_MIME ? materialId : "")),
    files: [] as File[],
    types: [] as string[],
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  FakeUploadRequest.all = [];
  FakeUploadRequest.latest = null;
});

describe("報告圖組", () => {
  it("圖說注音組字期間失焦不觸發儲存，組字結束後才保存", async () => {
    const api = mockInspectionApi();
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    await user.click(await within(nodeOf("step-1")).findByRole("button", { name: "新增圖組" }));
    const captionInput = (await within(nodeOf("step-1")).findByLabelText(
      "圖說",
    )) as HTMLInputElement;
    const saved = api.putBodies.length;

    captionInput.focus();
    fireEvent.compositionStart(captionInput);
    fireEvent.change(captionInput, { target: { value: "中" } });
    fireEvent.blur(captionInput);

    await settle();
    expect(api.putBodies).toHaveLength(saved);
    expect(captionInput).toHaveValue("中");

    fireEvent.compositionEnd(captionInput);
    await waitFor(() => expect(api.putBodies).toHaveLength(saved + 1));
    const steps = api.putBodies[api.putBodies.length - 1]?.[
      "common_steps"
    ] as InspectionCanvasNode[];
    expect(steps[0]?.figure_groups?.[0]?.caption).toBe("中");
  });

  it("新增圖組、設定排列與圖說，並插入指向空圖組的未解決圖號引用", async () => {
    const api = mockInspectionApi();
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    await user.click(await within(nodeOf("step-1")).findByRole("button", { name: "新增圖組" }));
    const groupId = await waitFor(() => {
      const group = api.server.common_steps[0]?.figure_groups?.[0];
      expect(group).toBeDefined();
      return group?.group_id ?? "";
    });
    expect(groupId).not.toBe("");
    expect(
      await within(nodeOf("step-1")).findByRole("button", { name: "新增圖組" }),
    ).toBeInTheDocument();
    expect(within(nodeOf("step-1")).getByText("圖組 1")).toBeInTheDocument();
    // An empty group takes no figure number and needs no caption yet.
    expect(within(nodeOf("step-1")).queryByText(/^圖 /)).toBeNull();
    expect(within(nodeOf("step-1")).queryByText("有照片的圖組必須填寫圖說")).toBeNull();

    // antd hides the radio-button input underneath its label, so the click is
    // dispatched directly instead of through pointer interaction.
    fireEvent.click(within(nodeOf("step-1")).getByRole("radio", { name: "雙欄" }));
    await waitFor(() =>
      expect(
        api.putBodies.some(
          (body) =>
            (body["common_steps"] as InspectionCanvasNode[] | undefined)?.[0]?.figure_groups?.[0]
              ?.layout === "double",
        ),
      ).toBe(true),
    );

    const captionInput = within(nodeOf("step-1")).getByLabelText("圖說") as HTMLInputElement;
    fireEvent.change(captionInput, { target: { value: "外觀照片" } });
    fireEvent.blur(captionInput);
    await waitFor(() =>
      expect(
        api.putBodies.some(
          (body) =>
            (body["common_steps"] as InspectionCanvasNode[] | undefined)?.[0]?.figure_groups?.[0]
              ?.caption === "外觀照片",
        ),
      ).toBe(true),
    );
    await waitFor(() =>
      expect(
        api.putBodies.some(
          (body) =>
            (body["common_steps"] as InspectionCanvasNode[] | undefined)?.[0]?.figure_groups?.[0]
              ?.caption === "外觀照片",
        ),
      ).toBe(true),
    );

    await user.click(within(nodeOf("step-1")).getByRole("button", { name: "插入圖號" }));
    await user.click(await screen.findByRole("menuitem", { name: "共用步驟 1 的圖組 1" }));
    await waitFor(() =>
      expect(
        api.putBodies.some((body) =>
          String(
            (body["common_steps"] as InspectionCanvasNode[] | undefined)?.[0]?.text ?? "",
          ).includes(`g:${groupId}`),
        ),
      ).toBe(true),
    );
    // The group is still empty, so the reference reports itself as unresolved.
    expect(await within(nodeOf("step-1")).findByText("圖號引用未解決")).toBeInTheDocument();
  });

  it("相鄰插入的圖號引用在畫布上合併顯示，刪除第一個後下一個補上如圖", async () => {
    const api = mockInspectionApi({ photos: [photo("photo-1", 1), photo("photo-2", 2)] });
    api.server.common_steps = [
      {
        node_id: "step-1",
        kind: "operation",
        text: "",
        figure_groups: [
          {
            group_id: "group-a",
            layout: "single",
            caption: "圖組一",
            usages: [{ usage_id: "usage-1", material_id: "photo-1" }],
          },
          {
            group_id: "group-b",
            layout: "single",
            caption: "圖組二",
            usages: [{ usage_id: "usage-2", material_id: "photo-2" }],
          },
        ],
      },
    ];
    const user = userEvent.setup();
    renderTab();
    await openWork(user);
    const node = within(nodeOf("step-1"));

    await user.click(node.getByRole("button", { name: "插入圖號" }));
    await user.click(await screen.findByRole("menuitem", { name: "圖 6.1.1-1" }));
    await user.click(node.getByRole("button", { name: "插入圖號" }));
    await user.click(await screen.findByRole("menuitem", { name: "圖 6.1.1-2" }));

    const editor = node.getByRole("textbox", { name: "操作內容" });
    await waitFor(() => expect(editor).toHaveTextContent("如圖6.1.1-1、6.1.1-2"));
    expect(within(nodeOf("step-1")).getAllByText("如圖")).toHaveLength(1);

    await user.click(
      await within(nodeOf("step-1")).findByRole("button", { name: /圖號引用：如圖6\.1\.1-1/ }),
    );
    await user.click(screen.getByRole("button", { name: "移除圖號引用" }));
    await waitFor(() => expect(editor).toHaveTextContent("如圖6.1.1-2"));
    expect(within(nodeOf("step-1")).getAllByText("如圖")).toHaveLength(1);
    expect(within(nodeOf("step-1")).queryByText("、")).toBeNull();
  });

  it("從照片區拖入照片建立使用關聯，縮圖帶順序標記且素材顯示已使用", async () => {
    const api = mockInspectionApi();
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    await user.click(await within(nodeOf("step-1")).findByRole("button", { name: "新增圖組" }));
    await waitFor(() => expect(api.server.common_steps[0]?.figure_groups).toHaveLength(1));

    const grip = await screen.findByLabelText("拖曳加入圖組");
    const dropZone = within(nodeOf("step-1")).getByLabelText("拖入照片或貼上截圖");
    const dataTransfer = dataTransferStub("photo-1");
    fireEvent.dragStart(grip, { dataTransfer });
    fireEvent.drop(dropZone, { dataTransfer });

    const usageRequest = await waitFor(() => {
      const request = api.requests.find((entry) => entry.path.includes("/figure-usage"));
      expect(request).toBeDefined();
      return request;
    });
    expect(usageRequest?.body).toMatchObject({
      material_id: "photo-1",
      scenario_id: null,
      node_id: "step-1",
    });

    const image = await within(nodeOf("step-1")).findByRole("img", { name: "第 1 張圖片" });
    expect(image.getAttribute("src")).toContain("photo-1");
    expect(within(nodeOf("step-1")).getByText("1")).toBeInTheDocument();
    expect(within(nodeOf("step-1")).getByText("圖 6.1.1-1")).toBeInTheDocument();
    // A group with a picture still lacks its shared caption.
    expect(within(nodeOf("step-1")).getByText("有照片的圖組必須填寫圖說")).toBeInTheDocument();
    expect(await screen.findByText("已使用")).toBeInTheDocument();
  });

  it("排序圖片與排序圖組都會立即保存", async () => {
    const api = mockInspectionApi({ photos: [photo("photo-1", 1), photo("photo-2", 2)] });
    api.server.common_steps = [
      {
        node_id: "step-1",
        kind: "operation",
        text: "",
        figure_groups: [
          {
            group_id: "group-a",
            layout: "single",
            caption: "圖組一",
            usages: [
              { usage_id: "usage-1", material_id: "photo-1" },
              { usage_id: "usage-2", material_id: "photo-2" },
            ],
          },
          {
            group_id: "group-b",
            layout: "single",
            caption: "圖組二",
            usages: [{ usage_id: "usage-3", material_id: "photo-1" }],
          },
        ],
      },
    ];
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    await within(groupBoxes("step-1")[0] as HTMLElement).findByRole("img", {
      name: "第 1 張圖片",
    });
    const moveUp = within(nodeOf("step-1")).getAllByRole("button", { name: "上移圖片" });
    await user.click(moveUp[1] as HTMLElement);
    await waitFor(() => expect(api.putBodies.length).toBeGreaterThan(0));
    const afterImageMove = (
      api.putBodies[api.putBodies.length - 1]?.["common_steps"] as InspectionCanvasNode[]
    )[0]?.figure_groups?.[0]?.usages;
    expect(afterImageMove?.map((usage) => usage.usage_id)).toEqual(["usage-2", "usage-1"]);

    const moveGroupUp = within(nodeOf("step-1")).getAllByRole("button", { name: "上移圖組" });
    await user.click(moveGroupUp[1] as HTMLElement);
    await waitFor(() => expect(api.putBodies.length).toBeGreaterThan(1));
    const afterGroupMove = (
      api.putBodies[api.putBodies.length - 1]?.["common_steps"] as InspectionCanvasNode[]
    )[0]?.figure_groups;
    expect(afterGroupMove?.map((group) => group.group_id)).toEqual(["group-b", "group-a"]);
  });

  it("圖片可移至同作業另一圖組，移除只解除使用關聯", async () => {
    const api = mockInspectionApi({ photos: [photo("photo-1", 1), photo("photo-2", 2)] });
    api.server.common_steps = [
      {
        node_id: "step-1",
        kind: "operation",
        text: "",
        figure_groups: [
          {
            group_id: "group-a",
            layout: "single",
            caption: "圖組一",
            usages: [{ usage_id: "usage-1", material_id: "photo-1" }],
          },
          {
            group_id: "group-b",
            layout: "single",
            caption: "圖組二",
            usages: [{ usage_id: "usage-2", material_id: "photo-2" }],
          },
        ],
      },
    ];
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    await within(groupBoxes("step-1")[0] as HTMLElement).findByRole("img", {
      name: "第 1 張圖片",
    });
    const moveButtons = within(nodeOf("step-1")).getAllByRole("button", { name: "移動圖片" });
    await user.click(moveButtons[0] as HTMLElement);
    await user.click(await screen.findByRole("menuitem", { name: "移至 圖 6.1.1-2" }));
    await waitFor(() => expect(api.putBodies.length).toBeGreaterThan(0));
    const moved = api.putBodies[api.putBodies.length - 1]?.[
      "common_steps"
    ] as InspectionCanvasNode[];
    expect(moved[0]?.figure_groups?.[0]?.usages).toEqual([]);
    expect(moved[0]?.figure_groups?.[1]?.usages?.map((usage) => usage.usage_id)).toEqual([
      "usage-2",
      "usage-1",
    ]);

    await user.click(
      within(nodeOf("step-1")).getAllByRole("button", { name: "移除圖片" })[0] as HTMLElement,
    );
    const removeRequest = await waitFor(() => {
      const request = api.requests.find(
        (entry) => entry.method === "DELETE" && entry.path.includes("/figure-usage"),
      );
      expect(request).toBeDefined();
      return request;
    });
    expect(removeRequest?.body["usage_id"]).toBe("usage-2");
    // The original photo stays in the photo area and only its link is dropped.
    expect(await screen.findByText("照片_002")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText("未使用")).toBeInTheDocument());
  });

  it("貼上截圖先以 PNG 保存素材再建立使用關聯，失敗時不留下引用", async () => {
    vi.stubGlobal("XMLHttpRequest", FakeUploadRequest);
    const api = mockInspectionApi();
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    await user.click(await within(nodeOf("step-1")).findByRole("button", { name: "新增圖組" }));
    await waitFor(() => expect(api.server.common_steps[0]?.figure_groups).toHaveLength(1));

    const dropZone = within(nodeOf("step-1")).getByLabelText("拖入照片或貼上截圖");
    const file = new File([new Uint8Array([1, 2, 3])], "clipboard.png", { type: "image/png" });
    fireEvent.paste(dropZone, { clipboardData: { files: [file] } });

    const upload = await waitFor(() => {
      expect(FakeUploadRequest.all).toHaveLength(1);
      return FakeUploadRequest.all[0] as FakeUploadRequest;
    });
    expect(upload.url).toContain("/api/inspection-work/materials/upload");
    expect(upload.body).toBeInstanceOf(FormData);
    // The usage link is only created after the PNG store succeeded.
    expect(api.requests.some((entry) => entry.path.includes("/figure-usage"))).toBe(false);
    upload.respond(201, { ...photo("photo-9", 9), used: false });
    await waitFor(() =>
      expect(api.requests.some((entry) => entry.path.includes("/figure-usage"))).toBe(true),
    );

    // A failed store leaves neither a photo nor a usage behind.
    fireEvent.paste(within(nodeOf("step-1")).getByLabelText("拖入照片或貼上截圖"), {
      clipboardData: { files: [file] },
    });
    const failing = await waitFor(() => {
      expect(FakeUploadRequest.all).toHaveLength(2);
      return FakeUploadRequest.all[1] as FakeUploadRequest;
    });
    failing.respond(422, {
      code: "material_image_content_invalid",
      message_key: "errors.inspectionWork.imageContentInvalid",
      field_path: "file",
      params: {},
      issues: [],
    });
    expect(
      await screen.findByText(
        "檔案內容不是支援的圖片格式（JPEG、PNG、WebP、HEIC、HEIF），未存入照片區",
      ),
    ).toBeInTheDocument();
    const usageRequests = api.requests.filter((entry) => entry.path.includes("/figure-usage"));
    expect(usageRequests).toHaveLength(1);
  });

  it("仍被文字引用的圖組禁止刪除並列出引用位置", async () => {
    const api = mockInspectionApi();
    api.server.common_steps = [
      {
        node_id: "step-1",
        kind: "operation",
        text: "",
        figure_groups: [{ group_id: "group-a", layout: "single", caption: "", usages: [] }],
      },
      { node_id: "step-2", kind: "operation", text: `參照 ${figureToken("group-a")}` },
    ];
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    await within(nodeOf("step-1")).findByText("圖組 1");
    await user.click(within(nodeOf("step-1")).getByRole("button", { name: "刪除圖組" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "刪除" }));

    expect(await screen.findByText(/引用位置：共用步驟 2/)).toBeInTheDocument();
    expect(within(nodeOf("step-1")).getByText("圖組 1")).toBeInTheDocument();
    const deleteRequests = api.requests.filter(
      (entry) => entry.method === "DELETE" && entry.path.includes("/figure-group"),
    );
    expect(deleteRequests).toHaveLength(1);
  });
});
