import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import "../i18n";
import type { InspectionCanvasNode, InspectionScenario } from "../api/inspectionWork";
import { ProjectInspectionWorkTab } from "./ProjectInspectionWorkTab";

// React Flow rendering makes these interaction tests heavier than average, and
// the shared machine load pushes the default 5s limit into flake territory.
vi.setConfig({ testTimeout: 15000 });

// The canvas props are captured so a test can observe whether one keystroke
// re-renders the whole flow (ticket 28, root cause one).
const capturedFlow = vi.hoisted(() => ({
  current: null as Record<string, unknown> | null,
}));

vi.mock("@xyflow/react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@xyflow/react")>();
  const React = await import("react");
  return {
    ...actual,
    ReactFlow: (props: Record<string, unknown>) => {
      capturedFlow.current = props;
      return React.createElement(actual.ReactFlow as never, props as never);
    },
  };
});

function jsonResponse(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body } as Response;
}

/** The text the canvas currently hands to the entry node, read from props. */
function canvasNodeText(): unknown {
  const nodes = (
    capturedFlow.current as
      { nodes?: Array<{ id: string; data?: { text?: string } }> } | null | undefined
  )?.nodes;
  return nodes?.find((node) => node.id === "entry-1")?.data?.text;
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
    common_steps: [],
    scenarios: [],
  };
}

type ApiMockOptions = {
  onPut?: (
    body: Record<string, unknown>,
    server: ServerWork,
  ) => Response | null | Promise<Response | null>;
};

function mockInspectionApi(options: ApiMockOptions = {}) {
  const server = initialServerWork();
  const putBodies: Record<string, unknown>[] = [];

  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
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
    if (method === "PUT") {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      putBodies.push(body);
      const custom = await options.onPut?.(body, server);
      if (custom !== null && custom !== undefined) {
        return custom;
      }
      if (Number(body["expected_revision"]) !== server.revision) {
        return errorResponse(409, {
          code: "inspection_work_revision_conflict",
          message_key: "errors.inspectionWork.revisionConflict",
          field_path: null,
          params: {},
          issues: [],
        });
      }
      server.revision += 1;
      server.note = String(body["note"]);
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

  return { server, putBodies };
}

/** One scenario with a single entry operation node, ready for text editing. */
function entryScenario(text = ""): InspectionScenario {
  return {
    scenario_id: "scenario-1",
    name: "USB 傳輸情境",
    excluded: false,
    nodes: [{ node_id: "entry-1", kind: "operation", text }],
    connections: [],
    answers: {},
  };
}

/** Entry operation wired into a two-option decision node. */
function decisionScenario(): InspectionScenario {
  return {
    scenario_id: "scenario-1",
    name: "USB 傳輸情境",
    excluded: false,
    nodes: [
      { node_id: "entry-1", kind: "operation", text: "查驗裝置" },
      {
        node_id: "decision-1",
        kind: "decision",
        text: "",
        question: "裝置處於哪種模式？",
        options: [
          { option_id: "opt-a", text: "ADB 除錯模式" },
          { option_id: "opt-b", text: "一般資料傳輸模式" },
        ],
      },
    ],
    connections: [
      {
        connection_id: "conn-1",
        source_node_id: "entry-1",
        target_node_id: "decision-1",
        source_handle: "right",
        target_handle: "left",
      },
    ],
    answers: {},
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
  // 備註、判定與期間收在右欄的其他頁籤。
  await user.click(await screen.findByRole("tab", { name: "其他" }));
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

afterEach(() => {
  vi.restoreAllMocks();
});

describe("節點文字輸入體驗", () => {
  it("節點文字以本地狀態輸入，打字不重繪畫布、失焦後才保存一次", async () => {
    const api = mockInspectionApi();
    api.server.scenarios = [entryScenario()];
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const editor = await screen.findByRole("textbox", { name: "操作內容" });
    editor.focus();

    await user.type(editor, "查驗步驟");
    // A typing burst must not push text into the canvas structure or rebuild
    // the node text (root cause one: one keystroke per canvas render).
    expect(canvasNodeText()).toBe("");
    expect(api.putBodies).toHaveLength(0);
    expect(editor).toHaveTextContent("查驗步驟");

    await user.tab();
    await waitFor(() => expect(api.putBodies).toHaveLength(1));
    const scenarios = api.putBodies[0]?.["scenarios"] as InspectionScenario[];
    expect(scenarios[0]?.nodes?.[0]?.text).toBe("查驗步驟");
    expect(await screen.findByText("已儲存")).toBeInTheDocument();
    expect(editor).toHaveTextContent("查驗步驟");
  });

  it("注音組字期間失焦不觸發儲存，組字結束後才提交保存", async () => {
    const api = mockInspectionApi();
    api.server.scenarios = [entryScenario()];
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const editor = await screen.findByRole("textbox", { name: "操作內容" });
    editor.focus();
    await user.type(editor, "中");
    fireEvent.compositionStart(editor);
    fireEvent.blur(editor);

    // The composition is still open: no snapshot commit, no save request
    // (root cause three: composition is never interrupted by a save).
    await settle();
    expect(api.putBodies).toHaveLength(0);
    expect(screen.getByText("已儲存")).toBeInTheDocument();

    fireEvent.compositionEnd(editor);
    await waitFor(() => expect(api.putBodies).toHaveLength(1));
    const scenarios = api.putBodies[0]?.["scenarios"] as InspectionScenario[];
    expect(scenarios[0]?.nodes?.[0]?.text).toBe("中");
    expect(await screen.findByText("已儲存")).toBeInTheDocument();
  });

  it("組字結束但未失焦時不排程保存，失焦後才保存一次", async () => {
    const api = mockInspectionApi();
    api.server.scenarios = [entryScenario()];
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const editor = await screen.findByRole("textbox", { name: "操作內容" });
    editor.focus();
    await user.type(editor, "中");
    fireEvent.compositionStart(editor);
    fireEvent.compositionEnd(editor);

    await settle();
    expect(api.putBodies).toHaveLength(0);
    expect(screen.getByText("已儲存")).toBeInTheDocument();
    expect(editor).toHaveTextContent("中");

    fireEvent.blur(editor);
    await waitFor(() => expect(api.putBodies).toHaveLength(1));
    const scenarios = api.putBodies[0]?.["scenarios"] as InspectionScenario[];
    expect(scenarios[0]?.nodes?.[0]?.text).toBe("中");
  });

  it("判斷問題以本地狀態組字輸入，組字期間不保存、失焦後保存", async () => {
    const api = mockInspectionApi();
    api.server.scenarios = [decisionScenario()];
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const question = within(nodeOf("decision-1")).getByLabelText("判斷問題");
    question.focus();
    fireEvent.compositionStart(question);
    fireEvent.change(question, { target: { value: "裝置處於哪種模式" } });
    fireEvent.compositionEnd(question);

    await settle();
    expect(api.putBodies).toHaveLength(0);
    expect(question).toHaveValue("裝置處於哪種模式");

    fireEvent.blur(question);
    await waitFor(() => expect(api.putBodies).toHaveLength(1));
    const scenarios = api.putBodies[0]?.["scenarios"] as InspectionScenario[];
    expect(scenarios[0]?.nodes?.find((node) => node.node_id === "decision-1")?.question).toBe(
      "裝置處於哪種模式",
    );
    expect(await screen.findByText("已儲存")).toBeInTheDocument();
  });

  it("自動儲存進行中節點文字框保持可用並可繼續輸入", async () => {
    let releasePut = (): void => {};
    const gate = new Promise<void>((resolve) => {
      releasePut = resolve;
    });
    const api = mockInspectionApi({
      onPut: async () => {
        await gate;
        return null;
      },
    });
    api.server.scenarios = [entryScenario()];
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const editor = await screen.findByRole("textbox", { name: "操作內容" });
    editor.focus();
    await user.type(editor, "查驗");
    await user.tab();

    await waitFor(() => expect(screen.getByText("儲存中")).toBeInTheDocument());
    // Root cause two: the control being edited must never be disabled by an
    // in-flight save, or a quick re-click cannot type.
    expect(editor.getAttribute("contenteditable")).toBe("true");
    editor.focus();
    await user.type(editor, "步");
    expect(editor).toHaveTextContent("步");
    await user.tab();

    act(() => {
      releasePut();
    });
    await waitFor(() => expect(screen.getByText("已儲存")).toBeInTheDocument());
    expect(api.putBodies.length).toBeGreaterThan(1);
    const last = api.putBodies[api.putBodies.length - 1] as Record<string, unknown>;
    const scenarios = last["scenarios"] as InspectionScenario[];
    // The control accepted the resumed typing after an in-flight save.
    expect(scenarios[0]?.nodes?.[0]?.text).toContain("查驗");
    expect(scenarios[0]?.nodes?.[0]?.text).toContain("步");
  });

  it("儲存失敗後節點文字框仍可輸入且保留本機內容", async () => {
    const api = mockInspectionApi({
      onPut: () =>
        errorResponse(500, {
          code: "inspection_work_write_failed",
          message_key: "errors.inspectionWork.writeFailed",
          field_path: null,
          params: {},
          issues: [],
        }),
    });
    api.server.scenarios = [entryScenario()];
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const editor = await screen.findByRole("textbox", { name: "操作內容" });
    editor.focus();
    await user.type(editor, "查驗");
    await user.tab();

    expect(await screen.findByText("儲存失敗")).toBeInTheDocument();
    expect(editor.getAttribute("contenteditable")).toBe("true");
    editor.focus();
    await user.type(editor, "步");
    expect(editor).toHaveTextContent("步");
    expect(screen.getByText("儲存失敗")).toBeInTheDocument();
  });
});

describe("情境名稱與作業備註輸入體驗", () => {
  it("情境名稱以本地狀態輸入，打字不重繪畫布、失焦後才保存一次", async () => {
    const api = mockInspectionApi();
    api.server.scenarios = [entryScenario()];
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const scenarioName = await screen.findByLabelText("情境名稱");
    await user.click(scenarioName);
    const nodesBefore = capturedFlow.current?.nodes;

    fireEvent.change(scenarioName, { target: { value: "USB 傳" } });
    // 逐鍵更新結構會重建整張畫布的節點陣列（與節點文字同一個根因）。
    expect(capturedFlow.current?.nodes).toBe(nodesBefore);
    expect(api.putBodies).toHaveLength(0);

    fireEvent.change(scenarioName, { target: { value: "USB 傳輸情境二" } });
    expect(capturedFlow.current?.nodes).toBe(nodesBefore);
    expect(api.putBodies).toHaveLength(0);
    expect(scenarioName).toHaveValue("USB 傳輸情境二");

    await user.tab();
    await waitFor(() => expect(api.putBodies).toHaveLength(1));
    const scenarios = api.putBodies[0]?.["scenarios"] as InspectionScenario[];
    expect(scenarios[0]?.name).toBe("USB 傳輸情境二");
    expect(await screen.findByText("已儲存")).toBeInTheDocument();
    expect(scenarioName).toHaveValue("USB 傳輸情境二");
  });

  it("情境名稱注音組字期間失焦不觸發儲存，組字結束後才提交保存", async () => {
    const api = mockInspectionApi();
    api.server.scenarios = [entryScenario()];
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const scenarioName = await screen.findByLabelText("情境名稱");
    scenarioName.focus();
    fireEvent.compositionStart(scenarioName);
    fireEvent.change(scenarioName, { target: { value: "中" } });
    fireEvent.blur(scenarioName);

    // 組字中到來的失焦不得打斷候選視窗，也不得送出半成品。
    await settle();
    expect(api.putBodies).toHaveLength(0);
    expect(screen.getByText("已儲存")).toBeInTheDocument();
    expect(scenarioName).toHaveValue("中");

    fireEvent.compositionEnd(scenarioName);
    await waitFor(() => expect(api.putBodies).toHaveLength(1));
    const scenarios = api.putBodies[0]?.["scenarios"] as InspectionScenario[];
    expect(scenarios[0]?.name).toBe("中");
    expect(await screen.findByText("已儲存")).toBeInTheDocument();
  });

  it("作業備註以本地狀態輸入，打字不重繪畫布、失焦後才保存一次", async () => {
    const api = mockInspectionApi();
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const note = await screen.findByLabelText("作業備註");
    await user.click(note);
    const nodesBefore = capturedFlow.current?.nodes;

    fireEvent.change(note, { target: { value: "初步" } });
    expect(capturedFlow.current?.nodes).toBe(nodesBefore);
    expect(api.putBodies).toHaveLength(0);

    fireEvent.change(note, { target: { value: "初步紀錄" } });
    expect(capturedFlow.current?.nodes).toBe(nodesBefore);
    expect(api.putBodies).toHaveLength(0);
    expect(note).toHaveValue("初步紀錄");

    await user.tab();
    await waitFor(() => expect(api.putBodies).toHaveLength(1));
    expect(api.putBodies[0]?.["note"]).toBe("初步紀錄");
    expect(await screen.findByText("已儲存")).toBeInTheDocument();
  });

  it("作業備註注音組字期間失焦不觸發儲存，組字結束後才提交保存", async () => {
    const api = mockInspectionApi();
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const note = await screen.findByLabelText("作業備註");
    note.focus();
    fireEvent.compositionStart(note);
    fireEvent.change(note, { target: { value: "中" } });
    fireEvent.blur(note);

    await settle();
    expect(api.putBodies).toHaveLength(0);
    expect(screen.getByText("已儲存")).toBeInTheDocument();
    expect(note).toHaveValue("中");

    fireEvent.compositionEnd(note);
    await waitFor(() => expect(api.putBodies).toHaveLength(1));
    expect(api.putBodies[0]?.["note"]).toBe("中");
    expect(await screen.findByText("已儲存")).toBeInTheDocument();
  });
});
