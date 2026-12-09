import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import "../i18n";
import type { InspectionCanvasNode, InspectionScenario } from "../api/inspectionWork";
import { normalizeWorkStructure } from "./inspectionCanvasLayout";
import { collectFlowProblems } from "./inspectionFlowProblems";
import { ProjectInspectionWorkTab } from "./ProjectInspectionWorkTab";
import { subscribeOpenUploadCenter } from "./uploadCenterBus";

// React Flow rendering makes these interaction tests heavier than average, and
// the shared machine load pushes the default 5s limit into flake territory.
vi.setConfig({ testTimeout: 15000 });

const capturedFlow = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }));
const fitViewSpy = vi.hoisted(() => vi.fn());

vi.mock("@xyflow/react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@xyflow/react")>();
  const React = await import("react");
  return {
    ...actual,
    ReactFlow: (props: Record<string, unknown>) => {
      capturedFlow.current = props;
      return React.createElement(actual.ReactFlow as never, props as never);
    },
    useReactFlow: () => {
      const flow = actual.useReactFlow();
      return new Proxy(flow, {
        get(target, property, receiver) {
          if (property === "fitView") {
            return fitViewSpy;
          }
          const value = Reflect.get(target, property, receiver);
          return typeof value === "function" ? value.bind(target) : value;
        },
      });
    },
  };
});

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

type ScenarioConnection = NonNullable<InspectionScenario["connections"]>[number];

function connection(id: string, source: string, target: string): ScenarioConnection {
  return {
    connection_id: id,
    source_node_id: source,
    target_node_id: target,
    source_handle: "right",
    target_handle: "left",
  };
}

/** One scenario with reversed stored positions: layout must rebuild the order. */
function reversedScenario(): InspectionScenario[] {
  return [
    {
      scenario_id: "scenario-1",
      name: "分支情境",
      excluded: false,
      nodes: [
        { node_id: "entry", kind: "operation", text: "開始執行", position: { x: 600, y: 80 } },
        { node_id: "mid", kind: "operation", text: "檢查中", position: { x: 300, y: 80 } },
        {
          node_id: "done",
          kind: "result",
          text: "通過",
          result_type: "pass",
          position: { x: 40, y: 80 },
        },
      ],
      connections: [connection("conn-1", "entry", "mid"), connection("conn-2", "mid", "done")],
      answers: {},
    },
  ];
}

/** Entry plus two blank spare nodes, for selection and delete-key checks. */
function sparesScenario(): InspectionScenario[] {
  return [
    {
      scenario_id: "scenario-1",
      name: "測試情境",
      excluded: false,
      nodes: [
        { node_id: "entry", kind: "operation", text: "開始執行" },
        { node_id: "spare-1", kind: "operation", text: "" },
        { node_id: "spare-2", kind: "operation", text: "" },
      ],
      connections: [
        connection("conn-1", "entry", "spare-1"),
        connection("conn-2", "spare-1", "spare-2"),
      ],
      answers: {},
    },
  ];
}

/** A blank entry is one flow problem; a filled reachable flow has none. */
function blankEntryScenario(): InspectionScenario[] {
  return [
    {
      scenario_id: "scenario-1",
      name: "空白情境",
      excluded: false,
      nodes: [
        { node_id: "entry", kind: "operation", text: "" },
        { node_id: "done", kind: "result", text: "通過", result_type: "pass" },
      ],
      connections: [connection("conn-1", "entry", "done")],
      answers: {},
    },
  ];
}

function validScenario(): InspectionScenario[] {
  return [
    {
      scenario_id: "scenario-1",
      name: "正常情境",
      excluded: false,
      nodes: [
        { node_id: "entry", kind: "operation", text: "開始執行" },
        { node_id: "done", kind: "result", text: "檢查通過", result_type: "pass" },
      ],
      connections: [connection("conn-1", "entry", "done")],
      answers: {},
    },
  ];
}

type BlockingUpload = {
  upload_id: string;
  original_filename: string;
  status: string;
  source: string;
};

function mockInspectionApi(
  initial: { scenarios?: InspectionScenario[]; blockingUploads?: BlockingUpload[] } = {},
) {
  let blockingUploads = [...(initial.blockingUploads ?? [])];
  let receivingPaused = false;
  const server: ServerWork = {
    project_id: "project-1",
    chapter_id: "6",
    test_item_id: "6.1.1",
    target: "UAV",
    work_id: "work-1",
    status: "not_started",
    revision: 0,
    note: "",
    common_steps: [],
    scenarios: initial.scenarios ?? [],
  };
  const putBodies: Record<string, unknown>[] = [];
  const posts: { path: string; body: Record<string, unknown> }[] = [];
  const deletes: { path: string; body: Record<string, unknown> }[] = [];

  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const body =
      init?.body === undefined || init.body === null
        ? {}
        : (JSON.parse(String(init.body)) as Record<string, unknown>);
    if (url.includes("/api/inspection-work/workspace")) {
      return jsonResponse(workspaceBody);
    }
    if (url.includes("/api/inspection-work/materials")) {
      return jsonResponse({
        project_id: "project-1",
        test_item_id: "6.1.1",
        target: "UAV",
        photos: [],
        files: [],
      });
    }
    if (method === "DELETE") {
      deletes.push({ path: url, body });
      server.revision += 1;
      if (url.includes("scenario-node")) {
        const scenarioId = String(body["scenario_id"]);
        const nodeId = String(body["node_id"]);
        server.scenarios = server.scenarios.map((entry) =>
          entry.scenario_id !== scenarioId
            ? entry
            : {
                ...entry,
                nodes: (entry.nodes ?? []).filter((node) => node.node_id !== nodeId),
                connections: (entry.connections ?? []).filter(
                  (link) => link.source_node_id !== nodeId && link.target_node_id !== nodeId,
                ),
              },
        );
      }
      return jsonResponse({ ...server });
    }
    if (method === "POST") {
      posts.push({ path: url, body });
      if (url.includes("/projects/upload-jobs/receiving/pause")) {
        receivingPaused = true;
        return jsonResponse({ test_item_id: "6.1.1", target: "UAV", paused: true });
      }
      if (url.includes("/projects/upload-jobs/receiving/resume")) {
        receivingPaused = false;
        return jsonResponse({ test_item_id: "6.1.1", target: "UAV", paused: false });
      }
      if (url.includes("/projects/upload-jobs/") && url.includes("/cancel")) {
        const uploadId = url.split("/projects/upload-jobs/")[1]?.split("/")[0] ?? "";
        const cancelled = blockingUploads.find((job) => job.upload_id === uploadId);
        blockingUploads = blockingUploads.filter((job) => job.upload_id !== uploadId);
        return jsonResponse({
          upload_id: uploadId,
          test_item_id: "6.1.1",
          test_item_name: "機體盤查",
          target: "UAV",
          target_active: true,
          original_filename: cancelled?.original_filename ?? "",
          size_bytes: 1,
          chunk_size: 1,
          confirmed_offset: 0,
          status: "cancelled",
          source: "device-one",
          cancel_reason: "inspector_cancelled",
          material_id: null,
          derived_status: null,
          created_at: "2026-12-09T10:00:00",
          expires_at: "2026-12-10T10:00:00",
        });
      }
      if (url.includes("/inspection-work/complete")) {
        if (blockingUploads.length > 0) {
          return errorResponse(409, {
            code: "inspection_work_uploads_pending",
            message_key: "errors.inspectionWork.uploadsPending",
            field_path: null,
            params: {
              count: String(blockingUploads.length),
              upload_ids: blockingUploads.map((job) => job.upload_id).join(","),
            },
            issues: [],
            jobs: blockingUploads,
          });
        }
        // Mini completion backend: flow gaps block with the whole set.
        const structure = normalizeWorkStructure({
          common_steps: server.common_steps,
          scenarios: server.scenarios,
        });
        const flow = collectFlowProblems(structure);
        if (flow.length > 0) {
          return errorResponse(422, {
            code: "inspection_work_incomplete",
            message_key: "errors.inspectionWork.incomplete",
            field_path: null,
            params: {},
            issues: [],
            problems: flow,
          });
        }
        server.revision += 1;
        server.status = "completed";
        return jsonResponse({ ...server });
      }
      if (url.includes("/inspection-work/reopen")) {
        server.revision += 1;
        server.status = "in_progress";
        return jsonResponse({ ...server });
      }
      server.revision += 1;
      if (url.includes("/inspection-work/scenario-step")) {
        const scenarioId = String(body["scenario_id"]);
        server.scenarios = server.scenarios.map((entry) =>
          entry.scenario_id !== scenarioId
            ? entry
            : {
                ...entry,
                nodes: [
                  ...(entry.nodes ?? []),
                  { node_id: `node-${server.revision}`, kind: "operation", text: "" },
                ],
              },
        );
      } else if (url.includes("/inspection-work/common-step")) {
        server.common_steps = [
          ...server.common_steps,
          { node_id: `step-${server.revision}`, kind: "operation", text: "" },
        ];
      } else if (url.includes("/inspection-work/scenario")) {
        server.scenarios = [
          ...server.scenarios,
          {
            scenario_id: `scenario-${server.revision}`,
            name: "",
            excluded: false,
            nodes: [],
            connections: [],
          },
        ];
      }
      return jsonResponse({ ...server });
    }
    if (method === "PUT") {
      putBodies.push(body);
      if (Number(body["expected_revision"]) !== server.revision) {
        return errorResponse(409, {
          code: "inspection_work_revision_conflict",
          message_key: "errors.inspectionWork.revisionConflict",
          field_path: null,
          params: { expected: String(body["expected_revision"]), actual: String(server.revision) },
          issues: [],
        });
      }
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
    if (url.includes("/api/inspection-work/work")) {
      return jsonResponse({ ...server });
    }
    throw new Error(`unexpected ${url}`);
  });

  return {
    server,
    putBodies,
    posts,
    deletes,
    blockingUploads: () => blockingUploads,
    receivingPaused: () => receivingPaused,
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

function toolbarOf(): HTMLElement {
  return screen.getByRole("toolbar", { name: "畫布工具列" });
}

function groupOf(name: string): HTMLElement {
  return within(toolbarOf()).getByRole("group", { name });
}

function nodeElement(nodeId: string): HTMLElement {
  const node = document.querySelector(`.react-flow__node[data-id="${nodeId}"]`);
  if (!(node instanceof HTMLElement)) {
    throw new Error(`node ${nodeId} not found`);
  }
  return node;
}

function flowNodeProps(nodeId: string): { selected?: boolean } | undefined {
  const nodes = capturedFlow.current?.nodes as { id: string; selected?: boolean }[] | undefined;
  return nodes?.find((node) => node.id === nodeId);
}

function driveChanges(changes: unknown[]): void {
  const onNodesChange = capturedFlow.current?.onNodesChange as
    ((changes: unknown[]) => void) | undefined;
  expect(onNodesChange).toBeTypeOf("function");
  act(() => {
    onNodesChange?.(changes);
  });
}

function driveEdgeChanges(changes: unknown[]): void {
  const onEdgesChange = capturedFlow.current?.onEdgesChange as
    ((changes: unknown[]) => void) | undefined;
  expect(onEdgesChange).toBeTypeOf("function");
  act(() => {
    onEdgesChange?.(changes);
  });
}

function scenariosOfPut(index: number, putBodies: Record<string, unknown>[]): InspectionScenario[] {
  return (putBodies[index]?.["scenarios"] ?? []) as InspectionScenario[];
}

function nodesOfPut(
  index: number,
  putBodies: Record<string, unknown>[],
  scenarioIndex = 0,
): InspectionCanvasNode[] {
  return scenariosOfPut(index, putBodies)[scenarioIndex]?.nodes ?? [];
}

function nodeInPut(
  index: number,
  putBodies: Record<string, unknown>[],
  nodeId: string,
): InspectionCanvasNode | undefined {
  return nodesOfPut(index, putBodies).find((node) => node.node_id === nodeId);
}

afterEach(() => {
  vi.restoreAllMocks();
  fitViewSpy.mockReset();
});

describe("畫布工具列", () => {
  it("七組依序呈現且完成檢測是最右側主要文字按鈕", async () => {
    mockInspectionApi();
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const flow = document.querySelector(".inspection-work-canvas__flow");
    expect(flow).not.toBeNull();
    const toolbar = toolbarOf();
    const followsCanvas =
      flow !== null &&
      (flow.compareDocumentPosition(toolbar) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    expect(followsCanvas).toBe(true);

    const labels = Array.from(toolbar.querySelectorAll('[role="group"][aria-label]')).map((group) =>
      group.getAttribute("aria-label"),
    );
    expect(labels).toEqual([
      "復原與重做",
      "縮放與顯示全部",
      "自動排列",
      "情境定位與管理",
      "圖例與檢測作業問題",
      "完成檢測",
    ]);

    const buttons = within(toolbar).getAllByRole("button");
    const complete = buttons[buttons.length - 1];
    expect(complete).toHaveTextContent("完成檢測");
    expect(complete).toHaveClass("ant-btn-primary");
    // 沒有任何畫布命令時歷史為空，復原與重做不可按。
    expect(within(groupOf("復原與重做")).getByRole("button", { name: "復原" })).toBeDisabled();
    expect(within(groupOf("復原與重做")).getByRole("button", { name: "重做" })).toBeDisabled();
  });

  it("所有命令直接可見沒有「更多」，圖示按鈕具無障礙名稱與懸浮、聚焦提示", async () => {
    mockInspectionApi();
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const toolbar = toolbarOf();
    expect(within(toolbar).queryByRole("button", { name: "畫布更多操作" })).toBeNull();
    for (const name of [
      "復原",
      "重做",
      "縮小",
      "放大",
      "顯示全部",
      "自動排列目前情境",
      "自動排列全部",
      "新增情境",
      "已移除情境",
    ]) {
      expect(within(toolbar).getByRole("button", { name })).toBeInTheDocument();
    }
    expect(within(toolbar).getByRole("combobox", { name: "情境定位" })).toBeInTheDocument();
    expect(within(toolbar).getByRole("button", { name: /作業問題/ })).toBeInTheDocument();
    expect(within(toolbar).getByRole("button", { name: "完成檢測" })).toBeInTheDocument();

    const zoomIn = within(groupOf("縮放與顯示全部")).getByRole("button", { name: "放大" });
    await user.hover(zoomIn);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("放大");

    const add = within(groupOf("情境定位與管理")).getByRole("button", { name: "新增情境" });
    add.focus();
    await waitFor(() =>
      expect(
        screen.getAllByRole("tooltip").some((tooltip) => tooltip.textContent === "新增情境"),
      ).toBe(true),
    );
  });

  it("固定單一互動：空白拖曳框選，按住 Ctrl 暫時平移，放開立即恢復", async () => {
    mockInspectionApi();
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    expect(capturedFlow.current?.selectionOnDrag).toBe(true);
    expect(capturedFlow.current?.panOnDrag).toBe(false);
    expect(capturedFlow.current?.nodesDraggable).toBe(true);
    expect(capturedFlow.current?.nodesConnectable).toBe(true);
    expect(capturedFlow.current?.selectionKeyCode).toBeNull();
    // 票 19：拖曳期間不得由 React Flow 自行平移畫布，靠近邊緣的框選也一樣。
    expect(capturedFlow.current?.autoPanOnNodeDrag).toBe(false);
    expect(capturedFlow.current?.autoPanOnSelection).toBe(false);
    expect(screen.queryByRole("radio", { name: "拖移" })).toBeNull();
    expect(screen.queryByRole("radio", { name: "選取" })).toBeNull();

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Control" }));
    });
    await waitFor(() => expect(capturedFlow.current?.selectionOnDrag).toBe(false));
    // 平移由畫布自己的指標處理負責，React Flow 不再以 panOnDrag 接管。
    expect(capturedFlow.current?.panOnDrag).toBe(false);
    expect(capturedFlow.current?.nodesDraggable).toBe(false);
    expect(capturedFlow.current?.nodesConnectable).toBe(false);

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keyup", { key: "Control" }));
    });
    await waitFor(() => expect(capturedFlow.current?.selectionOnDrag).toBe(true));
    expect(capturedFlow.current?.panOnDrag).toBe(false);
    expect(capturedFlow.current?.nodesDraggable).toBe(true);
    expect(capturedFlow.current?.nodesConnectable).toBe(true);
  });

  it("縮小與放大改變比例，點擊比例回到 100%", async () => {
    mockInspectionApi();
    const user = userEvent.setup();
    renderTab();
    await openWork(user);
    // 重新進入作業時 React Flow 以 fitView 顯示全部。
    expect(capturedFlow.current?.fitView).toBe(true);

    const zoomGroup = groupOf("縮放與顯示全部");
    const percentButton = within(zoomGroup).getByRole("button", { name: /縮放比例/ });
    expect(percentButton).toHaveTextContent("100%");

    await user.click(within(zoomGroup).getByRole("button", { name: "縮小" }));
    await waitFor(() => expect(percentButton).toHaveTextContent("90%"));
    await user.click(within(zoomGroup).getByRole("button", { name: "放大" }));
    await waitFor(() => expect(percentButton).toHaveTextContent("100%"));

    await user.click(percentButton);
    expect(percentButton).toHaveTextContent("100%");
    await user.click(within(zoomGroup).getByRole("button", { name: "顯示全部" }));
    expect(percentButton).toHaveTextContent("100%");
  });

  it("沒有目前情境時自動排列要求先選擇且不送出保存", async () => {
    const api = mockInspectionApi({ scenarios: reversedScenario() });
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    await user.click(within(groupOf("自動排列")).getByRole("button", { name: "自動排列目前情境" }));
    expect(
      await screen.findByText("尚未選擇目前情境，請先在情境定位選擇要排列的情境。"),
    ).toBeInTheDocument();
    expect(api.putBodies).toHaveLength(0);
  });

  it("情境定位只調整視角；排列目前情境保存一次並可一次復原重做", async () => {
    const api = mockInspectionApi({ scenarios: reversedScenario() });
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    // 定位：只動視角，不改資料。
    await user.click(within(groupOf("情境定位與管理")).getByRole("combobox"));
    await user.click(await screen.findByRole("option", { name: "分支情境" }));
    await waitFor(() =>
      expect(fitViewSpy).toHaveBeenCalledWith(
        expect.objectContaining({ nodes: [{ id: "scenario-1" }] }),
      ),
    );
    expect(api.putBodies).toHaveLength(0);

    // 排列：一次保存，入口到結果由左至右。
    await user.click(within(groupOf("自動排列")).getByRole("button", { name: "自動排列目前情境" }));
    await waitFor(() => expect(api.putBodies).toHaveLength(1));
    const laid = nodesOfPut(0, api.putBodies);
    const entry = laid.find((node) => node.node_id === "entry");
    const mid = laid.find((node) => node.node_id === "mid");
    const done = laid.find((node) => node.node_id === "done");
    expect(entry?.position?.x ?? 0).toBeLessThan(mid?.position?.x ?? Number.MAX_VALUE);
    expect(mid?.position?.x ?? 0).toBeLessThan(done?.position?.x ?? Number.MAX_VALUE);
    // 原本的反向座標被重排取代。
    expect(entry?.position?.x).not.toBe(600);

    // 復原：回到排列前位置，而且只有一個復原項目。
    const historyGroup = groupOf("復原與重做");
    const undoButton = within(historyGroup).getByRole("button", { name: "復原" });
    const redoButton = within(historyGroup).getByRole("button", { name: "重做" });
    await waitFor(() => expect(undoButton).toBeEnabled());
    await user.click(undoButton);
    await waitFor(() => expect(api.putBodies).toHaveLength(2));
    expect(nodeInPut(1, api.putBodies, "entry")?.position?.x).toBe(600);
    expect(nodeInPut(1, api.putBodies, "mid")?.position?.x).toBe(300);
    expect(nodeInPut(1, api.putBodies, "done")?.position?.x).toBe(40);
    // 保存完成後歷史只剩重做堆疊，證明排列是單一復原項目。
    await waitFor(() => expect(redoButton).toBeEnabled());
    expect(undoButton).toBeDisabled();

    await user.click(redoButton);
    await waitFor(() => expect(api.putBodies).toHaveLength(3));
    expect(nodeInPut(2, api.putBodies, "entry")?.position?.x).toBe(
      nodeInPut(0, api.putBodies, "entry")?.position?.x,
    );
  });

  it("新增情境後可復原與重做，復原內容會保存", async () => {
    const api = mockInspectionApi();
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    await user.click(within(groupOf("情境定位與管理")).getByRole("button", { name: "新增情境" }));
    await waitFor(() =>
      expect(document.querySelector('.react-flow__node[data-id="scenario-1"]')).not.toBeNull(),
    );

    const historyGroup = groupOf("復原與重做");
    const undoButton = within(historyGroup).getByRole("button", { name: "復原" });
    const redoButton = within(historyGroup).getByRole("button", { name: "重做" });
    await waitFor(() => expect(undoButton).toBeEnabled());

    await user.click(undoButton);
    await waitFor(() => expect(api.putBodies).toHaveLength(1));
    expect(scenariosOfPut(0, api.putBodies)).toHaveLength(0);
    await waitFor(() =>
      expect(document.querySelector('.react-flow__node[data-id="scenario-1"]')).toBeNull(),
    );

    await waitFor(() => expect(redoButton).toBeEnabled());
    await user.click(redoButton);
    await waitFor(() => expect(api.putBodies).toHaveLength(2));
    expect(scenariosOfPut(1, api.putBodies)).toHaveLength(1);
    await waitFor(() =>
      expect(document.querySelector('.react-flow__node[data-id="scenario-1"]')).not.toBeNull(),
    );
  });

  it("文字欄位取得焦點時 Ctrl+Z 只作用於編輯器，不觸發畫布復原", async () => {
    const api = mockInspectionApi({ scenarios: reversedScenario() });
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const editor = nodeElement("entry").querySelector(".inspection-step-text__content");
    expect(editor).not.toBeNull();
    (editor as HTMLElement).focus();
    await user.type(editor as HTMLElement, "X");
    expect(editor).toHaveTextContent("X");

    const pane = document.querySelector(".react-flow__pane");
    expect(pane).not.toBeNull();
    await user.click(pane as Element);
    await waitFor(() => expect(api.putBodies).toHaveLength(1));
    expect(nodeInPut(0, api.putBodies, "entry")?.text).toContain("X");

    // 文字欄位再次取得焦點：Ctrl+Z 只復原編輯器內容，畫布層不新增命令。
    (editor as HTMLElement).focus();
    await user.keyboard("{Control>}z{/Control}");
    expect(api.putBodies).toHaveLength(1);
    expect(editor).not.toHaveTextContent("X");
  });

  it("Ctrl+A 選取全部、Esc 清除，Delete 批次刪除並一次復原", async () => {
    const api = mockInspectionApi({ scenarios: sparesScenario() });
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    // Ctrl+A 選取目前畫布所有情境節點。
    await user.keyboard("{Control>}a{/Control}");
    expect(flowNodeProps("entry")?.selected).toBe(true);
    expect(flowNodeProps("spare-1")?.selected).toBe(true);
    expect(flowNodeProps("spare-2")?.selected).toBe(true);

    // 多選再加入一條連線與不可刪除的系統入口，Delete 一次處理整個選取。
    driveEdgeChanges([{ type: "select", id: "conn-1", selected: true }]);
    driveChanges([
      { type: "select", id: "system-start", selected: true },
      { type: "select", id: "system-add-common-step", selected: true },
    ]);
    await user.keyboard("{Delete}");

    await waitFor(() => expect(api.putBodies).toHaveLength(1));
    expect(api.deletes).toHaveLength(0);
    // 票 18：情境第一步是入口，批次刪除時與系統入口一起跳過。
    expect(nodesOfPut(0, api.putBodies).map((node) => node.node_id)).toEqual(["entry"]);
    expect(scenariosOfPut(0, api.putBodies)[0]?.connections ?? []).toHaveLength(0);
    expect(document.querySelector('.react-flow__node[data-id="entry"]')).not.toBeNull();
    expect(document.querySelector('.react-flow__node[data-id="spare-2"]')).toBeNull();
    expect(
      await screen.findByText("已略過 3 個不可刪除的項目，其他選取內容已刪除。"),
    ).toBeInTheDocument();

    // 批次刪除只建立一個復原命令：Ctrl+Z 一次還原所有節點與連線。
    await waitFor(() => expect(screen.getByText("已儲存")).toBeInTheDocument());
    await user.keyboard("{Control>}z{/Control}");
    await waitFor(() => expect(api.putBodies).toHaveLength(2));
    expect(nodesOfPut(1, api.putBodies).map((node) => node.node_id)).toEqual([
      "entry",
      "spare-1",
      "spare-2",
    ]);
    expect(scenariosOfPut(1, api.putBodies)[0]?.connections ?? []).toHaveLength(2);
    await waitFor(() =>
      expect(document.querySelector('.react-flow__node[data-id="entry"]')).not.toBeNull(),
    );
    expect(document.querySelectorAll(".react-flow__node.selected")).toHaveLength(0);

    // Esc 仍會清除選取。
    await user.keyboard("{Control>}a{/Control}");
    expect(flowNodeProps("entry")?.selected).toBe(true);
    expect(flowNodeProps("spare-2")?.selected).toBe(true);
    await user.keyboard("{Escape}");
    expect(flowNodeProps("entry")?.selected).toBe(false);
    expect(flowNodeProps("spare-2")?.selected).toBe(false);
  });

  it("多選拖曳一起移動並只保存一次", async () => {
    const api = mockInspectionApi({ scenarios: reversedScenario() });
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    driveChanges([
      { type: "select", id: "entry", selected: true },
      { type: "select", id: "mid", selected: true },
    ]);
    driveChanges([
      { type: "position", id: "entry", position: { x: 700, y: 120 }, dragging: true },
      { type: "position", id: "mid", position: { x: 500, y: 120 }, dragging: true },
    ]);
    const onNodeDragStop = capturedFlow.current?.onNodeDragStop as
      ((event: unknown, node: { id: string }) => void) | undefined;
    expect(onNodeDragStop).toBeTypeOf("function");
    act(() => {
      onNodeDragStop?.(null, { id: "entry" });
    });

    await waitFor(() => expect(api.putBodies).toHaveLength(1));
    const entry = nodeInPut(0, api.putBodies, "entry");
    const mid = nodeInPut(0, api.putBodies, "mid");
    expect(entry?.position).not.toEqual({ x: 600, y: 80 });
    expect(mid?.position).not.toEqual({ x: 300, y: 80 });
    expect(api.putBodies).toHaveLength(1);
  });

  it("專案共用步驟可被選取，但群組拖曳不會寫回位置", async () => {
    const api = mockInspectionApi({ scenarios: reversedScenario() });
    api.server.common_steps = [{ node_id: "step-1", kind: "operation", text: "共用" }];
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    expect(nodeElement("step-1")).toBeInTheDocument();
    driveChanges([
      { type: "select", id: "entry", selected: true },
      { type: "select", id: "step-1", selected: true },
    ]);
    expect(flowNodeProps("entry")?.selected).toBe(true);
    expect(flowNodeProps("step-1")?.selected).toBe(true);

    driveChanges([
      { type: "position", id: "entry", position: { x: 700, y: 120 }, dragging: true },
      { type: "position", id: "step-1", position: { x: 900, y: 0 }, dragging: true },
    ]);
    const onNodeDragStop = capturedFlow.current?.onNodeDragStop as
      ((event: unknown, node: { id: string }) => void) | undefined;
    act(() => {
      onNodeDragStop?.(null, { id: "entry" });
    });

    await waitFor(() => expect(api.putBodies).toHaveLength(1));
    const savedSteps = api.putBodies[0]?.["common_steps"] as InspectionCanvasNode[];
    expect(savedSteps[0]?.position ?? null).toBeNull();
    expect(nodeInPut(0, api.putBodies, "entry")?.position).not.toEqual({ x: 600, y: 80 });
    expect(api.putBodies).toHaveLength(1);
  });

  it("重新載入後畫布歷史清除，最後保存的內容保持不變", async () => {
    const api = mockInspectionApi();
    const user = userEvent.setup();
    const view = renderTab();
    await openWork(user);

    await user.click(within(groupOf("情境定位與管理")).getByRole("button", { name: "新增情境" }));
    await waitFor(() =>
      expect(document.querySelector('.react-flow__node[data-id="scenario-1"]')).not.toBeNull(),
    );
    const historyGroup = groupOf("復原與重做");
    await waitFor(() =>
      expect(within(historyGroup).getByRole("button", { name: "復原" })).toBeEnabled(),
    );

    // 離開頁面：歷史不持久化，重新進入時從乾淨狀態開始。
    view.unmount();
    renderTab();
    await openWork(user);
    await waitFor(() =>
      expect(document.querySelector('.react-flow__node[data-id="scenario-1"]')).not.toBeNull(),
    );
    const reloadedHistory = groupOf("復原與重做");
    expect(within(reloadedHistory).getByRole("button", { name: "復原" })).toBeDisabled();
    expect(within(reloadedHistory).getByRole("button", { name: "重做" })).toBeDisabled();
    expect(api.putBodies).toHaveLength(0);
  });

  it("完成檢測有作業問題時回傳問題並在工具列浮層自動展開清單", async () => {
    const api = mockInspectionApi({ scenarios: blankEntryScenario() });
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const toolbar = toolbarOf();
    const complete = within(toolbar).getByRole("button", { name: "完成檢測" });
    const countButton = within(toolbar).getByRole("button", { name: /作業問題/ });
    expect(countButton).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("dialog", { name: "檢測作業問題" })).not.toBeInTheDocument();
    await user.click(complete);
    await waitFor(() => expect(countButton).toHaveAttribute("aria-expanded", "true"));
    const list = await screen.findByRole("dialog", { name: "檢測作業問題" });
    expect(within(list).getByText("操作內容尚未填寫")).toBeInTheDocument();
    expect(api.server.status).toBe("not_started");
    expect(within(toolbarOf()).queryByRole("button", { name: "重新開啟檢測" })).toBeNull();
  });

  it("沒有作業問題時按鈕顯示 0，展開後顯示空狀態", async () => {
    mockInspectionApi({ scenarios: validScenario() });
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    expect(within(groupOf("圖例與檢測作業問題")).getByText("0")).toBeInTheDocument();
    const countButton = within(toolbarOf()).getByRole("button", { name: "作業問題 0" });
    await user.click(countButton);
    const list = await screen.findByRole("dialog", { name: "檢測作業問題" });
    expect(within(list).getByText("目前沒有檢測作業問題")).toBeInTheDocument();
    expect(countButton).toHaveAttribute("aria-expanded", "true");

    await user.click(countButton);
    await waitFor(() => expect(countButton).toHaveAttribute("aria-expanded", "false"));
  });

  it("作業問題按鈕按 Esc 不會開啟浮層，已開啟時只關閉", async () => {
    mockInspectionApi({ scenarios: validScenario() });
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const countButton = within(toolbarOf()).getByRole("button", { name: "作業問題 0" });
    countButton.focus();
    await user.keyboard("{Escape}");
    expect(countButton).toHaveAttribute("aria-expanded", "false");

    await user.keyboard("{Enter}");
    await waitFor(() => expect(countButton).toHaveAttribute("aria-expanded", "true"));

    await user.keyboard("{Escape}");
    await waitFor(() => expect(countButton).toHaveAttribute("aria-expanded", "false"));
  });

  it("作業問題按鈕在懸浮與鍵盤聚焦時顯示名稱提示", async () => {
    mockInspectionApi({ scenarios: validScenario() });
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const countButton = within(toolbarOf()).getByRole("button", { name: "作業問題 0" });
    await user.hover(countButton);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("作業問題 0");
    await user.unhover(countButton);

    countButton.focus();
    await waitFor(() =>
      expect(
        screen.getAllByRole("tooltip").some((tooltip) => tooltip.textContent === "作業問題 0"),
      ).toBe(true),
    );
  });

  it("完成檢測沒有問題時鎖定作業並可重新開啟", async () => {
    const api = mockInspectionApi({ scenarios: validScenario() });
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const toolbar = toolbarOf();
    expect(within(groupOf("圖例與檢測作業問題")).getByText("0")).toBeInTheDocument();
    await user.click(within(toolbar).getByRole("button", { name: "完成檢測" }));

    expect(await screen.findByText("完成檢測成功，本作業已鎖定")).toBeInTheDocument();
    expect(api.server.status).toBe("completed");

    // The locked work offers reopening in the same toolbar slot.
    const reopen = within(toolbarOf()).getByRole("button", { name: "重新開啟檢測" });
    await user.click(reopen);
    expect(await screen.findByText("已重新開啟檢測，本作業回到進行中")).toBeInTheDocument();
    expect(api.server.status).toBe("in_progress");
    expect(within(toolbarOf()).getByRole("button", { name: "完成檢測" })).toBeInTheDocument();
  });

  it("未完成上傳保留完成按鈕、在工具列顯示警告並可前往上傳中心", async () => {
    mockInspectionApi({
      scenarios: validScenario(),
      blockingUploads: [
        {
          upload_id: "upload-1",
          original_filename: "外部.bin",
          status: "uploading",
          source: "device-one",
        },
      ],
    });
    const user = userEvent.setup();
    const openCenter = vi.fn();
    const unsubscribe = subscribeOpenUploadCenter(openCenter);
    renderTab();
    await openWork(user);

    const toolbar = toolbarOf();
    const complete = within(toolbar).getByRole("button", { name: "完成檢測" });
    expect(complete).toBeEnabled();
    await user.click(complete);

    const warning = await screen.findByRole("dialog", { name: "未完成上傳" });
    expect(within(warning).getByText("外部.bin")).toBeInTheDocument();
    expect(within(warning).getByText("傳輸中")).toBeInTheDocument();
    // Uploads stay outside the inspection problem count.
    expect(within(toolbarOf()).getByRole("button", { name: "作業問題 0" })).toBeInTheDocument();

    await user.click(within(warning).getByRole("button", { name: "查看上傳中心" }));
    expect(openCenter).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  it("可暫停接收並批次取消未完成上傳，取消前再次確認", async () => {
    const api = mockInspectionApi({
      scenarios: validScenario(),
      blockingUploads: [
        {
          upload_id: "upload-1",
          original_filename: "第一.bin",
          status: "pending",
          source: "device-one",
        },
        {
          upload_id: "upload-2",
          original_filename: "第二.bin",
          status: "paused",
          source: "device-two",
        },
      ],
    });
    const user = userEvent.setup();
    renderTab();
    await openWork(user);
    await user.click(within(toolbarOf()).getByRole("button", { name: "完成檢測" }));

    const warning = await screen.findByRole("dialog", { name: "未完成上傳" });
    await user.click(within(warning).getByRole("button", { name: "暫停接收" }));
    await waitFor(() =>
      expect(api.posts.some((post) => post.path.includes("/receiving/pause"))).toBe(true),
    );
    expect(api.receivingPaused()).toBe(true);
    expect(within(warning).getByRole("button", { name: "恢復接收" })).toBeInTheDocument();

    await user.click(within(warning).getByRole("button", { name: "取消未完成" }));
    expect(await screen.findByText("取消未完成上傳？")).toBeInTheDocument();
    expect(screen.getByText(/將取消本作業 2 個未完成上傳/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "確認取消" }));

    await waitFor(() => expect(api.blockingUploads()).toHaveLength(0));
    expect(api.posts.filter((post) => post.path.includes("/cancel"))).toHaveLength(2);

    // After the jobs are gone the same button completes the work.
    await user.click(within(toolbarOf()).getByRole("button", { name: "完成檢測" }));
    expect(await screen.findByText("完成檢測成功，本作業已鎖定")).toBeInTheDocument();
  });
});

describe("路徑圖例（票 22）", () => {
  const legendTexts = [
    "有效路徑",
    "待選擇（尚未回答的分支）",
    "未啟用（非目前答案，資料保留）",
    "結構錯誤",
  ];

  function legendButtonOf(): HTMLElement {
    return within(groupOf("圖例與檢測作業問題")).getByRole("button", { name: "圖例" });
  }

  it("畫布不再固定顯示圖例，工具列按鈕預設收起且具無障礙名稱", async () => {
    mockInspectionApi({ scenarios: validScenario() });
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    expect(document.querySelector(".inspection-work-canvas__legend")).toBeNull();
    const legendButton = legendButtonOf();
    expect(legendButton).toHaveAttribute("aria-expanded", "false");
    expect(legendButton).toHaveAttribute("aria-haspopup", "dialog");
    for (const text of legendTexts) {
      expect(screen.queryByText(text)).toBeNull();
    }
  });

  it("點擊圖例按鈕開啟四種路徑說明，再次點擊關閉", async () => {
    mockInspectionApi({ scenarios: validScenario() });
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const legendButton = legendButtonOf();
    await user.click(legendButton);
    await waitFor(() => expect(legendButton).toHaveAttribute("aria-expanded", "true"));
    for (const text of legendTexts) {
      expect(await screen.findByText(text)).toBeInTheDocument();
    }
    expect(screen.getByRole("dialog", { name: "路徑圖例" })).toBeInTheDocument();

    await user.click(legendButton);
    await waitFor(() => expect(legendButton).toHaveAttribute("aria-expanded", "false"));
  });

  it("鍵盤聚焦後按 Enter 開啟、Esc 關閉，點擊外部也關閉", async () => {
    mockInspectionApi({ scenarios: validScenario() });
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const legendButton = legendButtonOf();
    legendButton.focus();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(legendButton).toHaveAttribute("aria-expanded", "true"));
    expect(await screen.findByText("結構錯誤")).toBeInTheDocument();

    await user.keyboard("{Escape}");
    await waitFor(() => expect(legendButton).toHaveAttribute("aria-expanded", "false"));

    await user.click(legendButton);
    await waitFor(() => expect(legendButton).toHaveAttribute("aria-expanded", "true"));
    const pane = document.querySelector(".react-flow__pane");
    expect(pane).not.toBeNull();
    await user.click(pane as Element);
    await waitFor(() => expect(legendButton).toHaveAttribute("aria-expanded", "false"));
  });

  it("圖例按鈕在懸浮與鍵盤聚焦時顯示名稱提示", async () => {
    mockInspectionApi({ scenarios: validScenario() });
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const legendButton = legendButtonOf();
    await user.hover(legendButton);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("圖例");
    await user.unhover(legendButton);

    legendButton.focus();
    await waitFor(() =>
      expect(screen.getAllByRole("tooltip").some((tooltip) => tooltip.textContent === "圖例")).toBe(
        true,
      ),
    );
  });
});
