import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import "../i18n";
import type {
  InspectionCanvasNode,
  InspectionConnection,
  InspectionScenario,
} from "../api/inspectionWork";
import { ProjectInspectionWorkTab } from "./ProjectInspectionWorkTab";

// React Flow rendering makes these interaction tests heavier than average, and
// the shared machine load pushes the default 5s limit into flake territory.
vi.setConfig({ testTimeout: 15000 });

// jsdom cannot reproduce pointer geometry, so the engine callbacks a real drag
// would invoke are driven directly; everything below them is our code.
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
  onAnswer?: (body: Record<string, unknown>) => Response | null;
};

type RecordedPost = { path: string; body: Record<string, unknown>; method: string };

/** Entry -> decision with two wired options -> operation -> shared pass result. */
function decisionScenario(answers: Record<string, string> = {}): InspectionScenario {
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
      { node_id: "op-1", kind: "operation", text: "查驗傳輸" },
      { node_id: "result-1", kind: "result", text: "", result_type: "pass" },
      { node_id: "orphan-1", kind: "operation", text: "孤立節點" },
    ],
    connections: [
      {
        connection_id: "conn-1",
        source_node_id: "entry-1",
        target_node_id: "decision-1",
        source_handle: "right",
        target_handle: "left",
      },
      {
        connection_id: "conn-2",
        source_node_id: "decision-1",
        target_node_id: "op-1",
        source_handle: "right",
        target_handle: "left",
        source_option_id: "opt-a",
      },
      {
        connection_id: "conn-3",
        source_node_id: "decision-1",
        target_node_id: "result-1",
        source_handle: "bottom",
        target_handle: "left",
        source_option_id: "opt-b",
      },
      {
        connection_id: "conn-4",
        source_node_id: "op-1",
        target_node_id: "result-1",
        source_handle: "right",
        target_handle: "left",
      },
    ],
    answers,
  };
}

function applyNodeCommand(server: ServerWork, body: Record<string, unknown>): void {
  const scenarioId = String(body["scenario_id"]);
  const sourceId = String(body["source_node_id"]);
  const kind = String(body["kind"] ?? "operation");
  const sourceOptionId =
    body["source_option_id"] === null || body["source_option_id"] === undefined
      ? null
      : String(body["source_option_id"]);
  const resultType =
    body["result_type"] === null || body["result_type"] === undefined
      ? null
      : (String(body["result_type"]) as NonNullable<InspectionCanvasNode["result_type"]>);
  server.scenarios = server.scenarios.map((entry) => {
    if (entry.scenario_id !== scenarioId) {
      return entry;
    }
    const nodes = [...(entry.nodes ?? [])];
    const connections = [...(entry.connections ?? [])];
    const sourceIndex = nodes.findIndex((node) => node.node_id === sourceId);
    const successor = connections.find(
      (link) =>
        link.source_node_id === sourceId && (link.source_option_id ?? null) === sourceOptionId,
    );
    let targetId: string;
    if (kind === "result" && resultType !== null) {
      const existing = nodes.find(
        (node) => node.kind === "result" && node.result_type === resultType,
      );
      if (existing !== undefined) {
        targetId = existing.node_id;
      } else {
        targetId = `node-${server.revision}`;
        nodes.push({ node_id: targetId, kind: "result", text: "", result_type: resultType });
      }
    } else if (kind === "decision") {
      targetId = `decision-new-${server.revision}`;
      nodes.splice(sourceIndex + 1, 0, {
        node_id: targetId,
        kind: "decision",
        text: "",
        question: "",
        options: [
          { option_id: `opt-${server.revision}-1`, text: "" },
          { option_id: `opt-${server.revision}-2`, text: "" },
        ],
      });
      if (successor !== undefined) {
        // Inserting a decision keeps the old target but drops its old link.
        const index = connections.findIndex(
          (link) => link.connection_id === successor.connection_id,
        );
        if (index >= 0) {
          connections.splice(index, 1);
        }
      }
    } else {
      targetId = `node-${server.revision}`;
      nodes.splice(sourceIndex + 1, 0, { node_id: targetId, kind: "operation", text: "" });
      if (successor !== undefined) {
        connections.forEach((link) => {
          if (link.connection_id === successor.connection_id) {
            link.source_node_id = targetId;
            link.source_option_id = null;
          }
        });
      }
    }
    connections.push({
      connection_id: `conn-${server.revision}`,
      source_node_id: sourceId,
      target_node_id: targetId,
      source_handle: "right",
      target_handle: "left",
      source_option_id: sourceOptionId,
    });
    return { ...entry, nodes, connections };
  });
}

function applyConnectionCommand(server: ServerWork, body: Record<string, unknown>): void {
  const scenarioId = String(body["scenario_id"]);
  server.scenarios = server.scenarios.map((entry) => {
    if (entry.scenario_id !== scenarioId) {
      return entry;
    }
    const connections = [...(entry.connections ?? [])];
    const connectionId =
      typeof body["connection_id"] === "string"
        ? (body["connection_id"] as string)
        : `conn-${server.revision}`;
    const record = {
      connection_id: connectionId,
      source_node_id: String(body["source_node_id"]),
      target_node_id: String(body["target_node_id"]),
      source_handle: (body["source_handle"] ?? "right") as InspectionConnection["source_handle"],
      target_handle: (body["target_handle"] ?? "left") as InspectionConnection["target_handle"],
      source_option_id:
        body["source_option_id"] === null || body["source_option_id"] === undefined
          ? null
          : String(body["source_option_id"]),
    };
    const index = connections.findIndex((link) => link.connection_id === connectionId);
    if (index >= 0) {
      connections[index] = record;
    } else {
      connections.push(record);
    }
    return { ...entry, connections };
  });
}

function applyNodeDeletion(server: ServerWork, body: Record<string, unknown>): void {
  const scenarioId = String(body["scenario_id"]);
  const nodeId = String(body["node_id"]);
  server.scenarios = server.scenarios.map((entry) => {
    if (entry.scenario_id !== scenarioId) {
      return entry;
    }
    const nodes = (entry.nodes ?? []).filter((node) => node.node_id !== nodeId);
    const links = entry.connections ?? [];
    const incoming = links.filter((link) => link.target_node_id === nodeId);
    const outgoing = links.filter((link) => link.source_node_id === nodeId);
    let connections = links.filter(
      (link) => link.source_node_id !== nodeId && link.target_node_id !== nodeId,
    );
    const inLink = incoming[0];
    const outLink = outgoing[0];
    if (
      incoming.length === 1 &&
      outgoing.length === 1 &&
      inLink !== undefined &&
      outLink !== undefined &&
      inLink.source_node_id !== outLink.target_node_id
    ) {
      connections = [
        ...connections,
        {
          connection_id: `conn-${server.revision}`,
          source_node_id: inLink.source_node_id,
          target_node_id: outLink.target_node_id,
          source_handle: inLink.source_handle,
          target_handle: outLink.target_handle,
          source_option_id: inLink.source_option_id ?? null,
        },
      ];
    }
    const answers = { ...(entry.answers ?? {}) };
    delete answers[nodeId];
    return { ...entry, nodes, connections, answers };
  });
}

function applyConnectionDeletion(server: ServerWork, body: Record<string, unknown>): void {
  const scenarioId = String(body["scenario_id"]);
  const connectionId = String(body["connection_id"]);
  server.scenarios = server.scenarios.map((entry) => {
    if (entry.scenario_id !== scenarioId) {
      return entry;
    }
    return {
      ...entry,
      connections: (entry.connections ?? []).filter((link) => link.connection_id !== connectionId),
    };
  });
}

function applyOptionAddition(server: ServerWork, body: Record<string, unknown>): void {
  const scenarioId = String(body["scenario_id"]);
  const nodeId = String(body["node_id"]);
  server.scenarios = server.scenarios.map((entry) => {
    if (entry.scenario_id !== scenarioId) {
      return entry;
    }
    return {
      ...entry,
      nodes: (entry.nodes ?? []).map((node) =>
        node.node_id === nodeId
          ? {
              ...node,
              options: [...(node.options ?? []), { option_id: `opt-${server.revision}`, text: "" }],
            }
          : node,
      ),
    };
  });
}

function applyOptionDeletion(server: ServerWork, body: Record<string, unknown>): void {
  const scenarioId = String(body["scenario_id"]);
  const nodeId = String(body["node_id"]);
  const optionId = String(body["option_id"]);
  server.scenarios = server.scenarios.map((entry) => {
    if (entry.scenario_id !== scenarioId) {
      return entry;
    }
    const answers = { ...(entry.answers ?? {}) };
    if (answers[nodeId] === optionId) {
      delete answers[nodeId];
    }
    return {
      ...entry,
      nodes: (entry.nodes ?? []).map((node) =>
        node.node_id === nodeId
          ? {
              ...node,
              options: (node.options ?? []).filter((option) => option.option_id !== optionId),
            }
          : node,
      ),
      connections: (entry.connections ?? []).filter(
        (link) => !(link.source_node_id === nodeId && (link.source_option_id ?? null) === optionId),
      ),
      answers,
    };
  });
}

function applyAnswer(server: ServerWork, body: Record<string, unknown>): void {
  const scenarioId = String(body["scenario_id"]);
  const nodeId = String(body["node_id"]);
  const optionId = String(body["option_id"]);
  server.scenarios = server.scenarios.map((entry) =>
    entry.scenario_id === scenarioId
      ? { ...entry, answers: { ...(entry.answers ?? {}), [nodeId]: optionId } }
      : entry,
  );
}

function mockInspectionApi(options: ApiMockOptions = {}) {
  const server = initialServerWork();
  const putBodies: Record<string, unknown>[] = [];
  const posts: RecordedPost[] = [];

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
    if (method === "DELETE") {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      posts.push({ path: url, body, method });
      server.revision += 1;
      if (url.includes("scenario-node")) {
        applyNodeDeletion(server, body);
      } else if (url.includes("scenario-connection")) {
        applyConnectionDeletion(server, body);
      } else if (url.includes("decision-option")) {
        applyOptionDeletion(server, body);
      }
      return jsonResponse({ ...server });
    }
    if (method === "POST") {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      posts.push({ path: url, body, method });
      server.revision += 1;
      if (url.includes("/inspection-work/answer")) {
        const custom = options.onAnswer?.(body);
        if (custom !== null && custom !== undefined) {
          return custom;
        }
        applyAnswer(server, body);
      } else if (url.includes("/inspection-work/decision-option")) {
        applyOptionAddition(server, body);
      } else if (url.includes("/inspection-work/scenario-step")) {
        const scenarioId = String(body["scenario_id"]);
        server.scenarios = server.scenarios.map((entry) =>
          entry.scenario_id === scenarioId
            ? {
                ...entry,
                nodes: [
                  ...(entry.nodes ?? []),
                  { node_id: `node-${server.revision}`, kind: "operation", text: "" },
                ],
              }
            : entry,
        );
      } else if (url.includes("/inspection-work/common-step")) {
        server.common_steps = [
          ...server.common_steps,
          { node_id: `step-${server.revision}`, kind: "operation", text: "" },
        ];
      } else if (url.includes("/inspection-work/scenario-node")) {
        applyNodeCommand(server, body);
      } else if (url.includes("/inspection-work/scenario-connection")) {
        applyConnectionCommand(server, body);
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
          params: {
            expected: String(body["expected_revision"]),
            actual: String(server.revision),
          },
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

  return { server, putBodies, posts };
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

function nodeClassName(nodeId: string): string {
  return nodeOf(nodeId).className;
}

function edgeClassName(edgeId: string): string {
  const flow = capturedFlow.current as { edges?: { id: string; className?: string }[] } | null;
  const edge = flow?.edges?.find((entry) => entry.id === edgeId);
  return edge?.className ?? "";
}

type CapturedEdge = {
  id: string;
  sourceHandle?: string | null;
  targetHandle?: string | null;
};

function capturedEdge(edgeId: string): CapturedEdge | undefined {
  const flow = capturedFlow.current as { edges?: CapturedEdge[] } | null;
  return flow?.edges?.find((entry) => entry.id === edgeId);
}

type HandleSummary = {
  type: "source" | "target";
  side: string | null;
  id: string | null;
};

function summarizeHandleElements(handles: HTMLElement[]): HandleSummary[] {
  return handles.map((handle) => ({
    type: handle.classList.contains("target") ? "target" : "source",
    side: handle.getAttribute("data-handlepos"),
    id: handle.getAttribute("data-handleid"),
  }));
}

function summarizeHandles(container: ParentNode): HandleSummary[] {
  return summarizeHandleElements(
    Array.from(container.querySelectorAll<HTMLElement>(".react-flow__handle")),
  );
}

function handlesOf(nodeId: string): HandleSummary[] {
  return summarizeHandles(nodeOf(nodeId));
}

function answerPosts(posts: RecordedPost[]): RecordedPost[] {
  return posts.filter((post) => post.path.includes("/inspection-work/answer"));
}

afterEach(() => {
  vi.restoreAllMocks();
  capturedFlow.current = null;
});

describe("判斷節點建立與編輯", () => {
  it("操作節點的＋可新增判斷節點，建立後顯示問題、兩個空白選項與路徑圖例", async () => {
    const api = mockInspectionApi();
    api.server.scenarios = [decisionScenario()];
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const orphan = nodeOf("orphan-1");
    await user.click(within(orphan).getByRole("button", { name: "新增後續節點" }));
    expect(await screen.findByRole("menuitem", { name: "新增判斷節點" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "連接至通過結果" })).toBeInTheDocument();

    await user.click(screen.getByRole("menuitem", { name: "新增判斷節點" }));
    await waitFor(() =>
      expect(
        api.posts.some(
          (post) =>
            post.path.includes("/inspection-work/scenario-node") &&
            post.body["kind"] === "decision",
        ),
      ).toBe(true),
    );
    const post = api.posts.find((entry) => entry.path.includes("scenario-node"));
    expect(post?.body).toMatchObject({ source_node_id: "orphan-1", source_option_id: null });

    const decision = await waitFor(() => nodeOf("decision-new-1"));
    await within(decision).findByPlaceholderText("輸入判斷問題（單行文字）");
    expect(within(decision).getAllByPlaceholderText("輸入選項文字")).toHaveLength(2);
    expect(within(decision).getByRole("radiogroup")).toBeInTheDocument();
    expect(await within(decision).findByText("判斷問題尚未填寫")).toBeInTheDocument();
    expect(await screen.findByText("路徑圖例")).toBeInTheDocument();
    expect(await screen.findByText("有效路徑")).toBeInTheDocument();
  });

  it("判斷問題與選項文字失焦後保存，拖曳選項只改變順序並保留識別碼", async () => {
    const api = mockInspectionApi();
    api.server.scenarios = [decisionScenario()];
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const question = within(nodeOf("decision-1")).getByLabelText("判斷問題");
    await user.click(question);
    await user.type(question, "改為新的問題");
    await user.tab();
    await waitFor(() => expect(api.putBodies).toHaveLength(1));
    const firstSave = api.putBodies[0]?.["scenarios"] as InspectionScenario[];
    expect(firstSave[0]?.nodes?.[1]?.question).toBe("裝置處於哪種模式？改為新的問題");

    const optionInput = within(nodeOf("decision-1")).getByLabelText("選項 1");
    await user.clear(optionInput);
    await user.type(optionInput, "Wi-Fi 傳輸");
    await user.tab();
    await waitFor(() => expect(api.putBodies).toHaveLength(2));
    const secondSave = api.putBodies[1]?.["scenarios"] as InspectionScenario[];
    expect(secondSave[0]?.nodes?.[1]?.options?.[0]).toEqual({
      option_id: "opt-a",
      text: "Wi-Fi 傳輸",
    });

    const decision = nodeOf("decision-1");
    const grips = within(decision).getAllByTitle("拖曳調整選項順序");
    const rows = within(decision).getAllByRole("radio");
    fireEvent.dragStart(grips[0] as HTMLElement, {
      dataTransfer: { setData: vi.fn(), effectAllowed: "move" },
    });
    fireEvent.drop(rows[1] as HTMLElement, {
      dataTransfer: { getData: vi.fn() },
    });
    await waitFor(() => expect(api.putBodies).toHaveLength(3));
    const thirdSave = api.putBodies[2]?.["scenarios"] as InspectionScenario[];
    expect(thirdSave[0]?.nodes?.[1]?.options?.map((option) => option.option_id)).toEqual([
      "opt-b",
      "opt-a",
    ]);
    expect(thirdSave[0]?.nodes?.[1]?.options?.[0]?.text).toBe("一般資料傳輸模式");
  });
});

describe("有效路徑與單選答案", () => {
  it("未回答時判斷後方為待選擇，回答後選中分支變為有效路徑", async () => {
    const api = mockInspectionApi();
    api.server.scenarios = [decisionScenario()];
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    await waitFor(() => expect(edgeClassName("conn-1")).toContain("inspection-path--active"));
    expect(edgeClassName("conn-2")).toContain("inspection-path--pending");
    expect(edgeClassName("conn-3")).toContain("inspection-path--pending");
    expect(nodeClassName("decision-1")).toContain("inspection-path--active");
    expect(nodeClassName("op-1")).toContain("inspection-path--pending");
    expect(within(nodeOf("op-1")).getByText("待選擇")).toBeInTheDocument();

    const radio = screen.getByRole("radio", { name: "選擇 ADB 除錯模式" });
    await user.click(radio);
    await waitFor(() =>
      expect(answerPosts(api.posts).map((post) => post.body["option_id"])).toEqual(["opt-a"]),
    );
    const answerPost = answerPosts(api.posts)[0];
    expect(answerPost?.body).toMatchObject({
      scenario_id: "scenario-1",
      node_id: "decision-1",
      expected_revision: 0,
    });

    await waitFor(() => expect(edgeClassName("conn-2")).toContain("inspection-path--active"));
    expect(edgeClassName("conn-3")).toContain("inspection-path--inactive");
    expect(nodeClassName("op-1")).toContain("inspection-path--active");
    expect(nodeClassName("result-1")).toContain("inspection-path--active");
    expect(within(nodeOf("op-1")).queryByText("待選擇")).toBeNull();
    expect(api.server.scenarios[0]?.answers).toEqual({ "decision-1": "opt-a" });
    expect(screen.getByRole("radio", { name: "選擇 ADB 除錯模式" })).toBeChecked();
  });

  it("保存答案失敗時維持原答案與原路徑並顯示錯誤", async () => {
    const api = mockInspectionApi({
      onAnswer: () =>
        errorResponse(422, {
          code: "inspection_work_invalid",
          message_key: "errors.inspectionWork.answerOptionInvalid",
          field_path: "option_id",
          params: {},
          issues: [],
        }),
    });
    api.server.scenarios = [decisionScenario()];
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    await waitFor(() => expect(edgeClassName("conn-1")).toContain("inspection-path--active"));
    await user.click(screen.getByRole("radio", { name: "選擇 ADB 除錯模式" }));

    expect(await screen.findByText(/保存答案失敗，已維持原答案與原路徑/)).toBeInTheDocument();
    expect(edgeClassName("conn-2")).toContain("inspection-path--pending");
    expect(edgeClassName("conn-3")).toContain("inspection-path--pending");
    expect(nodeClassName("op-1")).toContain("inspection-path--pending");
    expect(screen.getByRole("radio", { name: "選擇 ADB 除錯模式" })).not.toBeChecked();
    expect(api.server.scenarios[0]?.answers).toEqual({});
  });

  it("答案送出前先等待目前自動儲存成功", async () => {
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
    api.server.scenarios = [decisionScenario()];
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const question = within(nodeOf("decision-1")).getByLabelText("判斷問題");
    await user.click(question);
    await user.type(question, "先改問題");
    await user.click(screen.getByRole("radio", { name: "選擇 一般資料傳輸模式" }));

    await waitFor(() => expect(api.putBodies).toHaveLength(1));
    expect(answerPosts(api.posts)).toHaveLength(0);

    act(() => {
      releasePut();
    });
    await waitFor(() => expect(answerPosts(api.posts)).toHaveLength(1));
    expect(answerPosts(api.posts)[0]?.body).toMatchObject({
      option_id: "opt-b",
      expected_revision: 1,
    });
    await waitFor(() =>
      expect(api.server.scenarios[0]?.answers).toEqual({ "decision-1": "opt-b" }),
    );
  });
});

describe("判斷選項管理", () => {
  it("新增選項送出命令，刪除目前答案選項後清除答案回到待選擇", async () => {
    const api = mockInspectionApi();
    api.server.scenarios = [decisionScenario({ "decision-1": "opt-a" })];
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    await waitFor(() => expect(edgeClassName("conn-2")).toContain("inspection-path--active"));
    const decision = nodeOf("decision-1");
    await user.click(within(decision).getByRole("button", { name: "新增選項" }));
    await waitFor(() =>
      expect(
        api.posts.some(
          (post) =>
            post.path.includes("/inspection-work/decision-option") && post.method === "POST",
        ),
      ).toBe(true),
    );
    expect(
      await within(nodeOf("decision-1")).findAllByPlaceholderText("輸入選項文字"),
    ).toHaveLength(3);

    await user.click(
      within(nodeOf("decision-1")).getAllByRole("button", { name: "刪除選項" })[0] as HTMLElement,
    );
    expect(
      await screen.findByText("此選項是目前答案，刪除後此判斷回到待選擇。"),
    ).toBeInTheDocument();
    expect(screen.getByText("將同時移除 1 條分支連線，後方節點資料保留。")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "確認刪除" }));

    await waitFor(() =>
      expect(
        api.posts.some(
          (post) =>
            post.path.includes("/inspection-work/decision-option") &&
            post.method === "DELETE" &&
            post.body["option_id"] === "opt-a",
        ),
      ).toBe(true),
    );
    await waitFor(() => expect(api.server.scenarios[0]?.answers).toEqual({}));
    await waitFor(() => expect(edgeClassName("conn-2")).toBe(""));
    expect(edgeClassName("conn-3")).toContain("inspection-path--pending");
    expect(within(nodeOf("result-1")).getByText("待選擇")).toBeInTheDocument();
    // Only the option and its branch disappear; downstream data stays.
    expect(document.querySelector('.react-flow__node[data-id="op-1"]')).not.toBeNull();
    expect(document.querySelector('.react-flow__node[data-id="result-1"]')).not.toBeNull();
    expect(screen.queryByRole("radio", { name: "選擇 ADB 除錯模式" })).toBeNull();
  });
});

describe("連接點只保留左進右出（票 21）", () => {
  it("操作、結果、判斷與共用步驟節點只留下左側 target 與右側 source", async () => {
    const api = mockInspectionApi();
    api.server.common_steps = [{ node_id: "step-1", kind: "operation", text: "" }];
    api.server.scenarios = [decisionScenario()];
    const user = userEvent.setup();
    renderTab();
    await openWork(user);
    await waitFor(() =>
      expect(document.querySelector('.react-flow__node[data-id="decision-1"]')).not.toBeNull(),
    );

    const plainHandles = [
      { type: "target", side: "left", id: "left" },
      { type: "source", side: "right", id: "right" },
    ] as const;
    expect(handlesOf("entry-1")).toEqual(plainHandles);
    expect(handlesOf("step-1")).toEqual([
      { type: "target", side: "left", id: null },
      { type: "source", side: "right", id: null },
    ]);
    expect(handlesOf("result-1")).toEqual([{ type: "target", side: "left", id: "left" }]);

    const decision = nodeOf("decision-1");
    expect(
      summarizeHandleElements(
        Array.from(
          decision.querySelectorAll<HTMLElement>(
            ".inspection-canvas-node--decision > .react-flow__handle",
          ),
        ),
      ),
    ).toEqual([{ type: "target", side: "left", id: "left" }]);
    const optionRows = Array.from(decision.querySelectorAll(".inspection-canvas-option"));
    expect(optionRows.map((row) => summarizeHandles(row))).toEqual([
      [{ type: "source", side: "right", id: "option:opt-a" }],
      [{ type: "source", side: "right", id: "option:opt-b" }],
    ]);

    expect(document.querySelectorAll('.react-flow__handle[data-handlepos="top"]')).toHaveLength(0);
    expect(document.querySelectorAll('.react-flow__handle[data-handlepos="bottom"]')).toHaveLength(
      0,
    );
  });

  it("載入含上下連接點的舊連線仍可顯示，下一次保存寫回左右", async () => {
    const api = mockInspectionApi();
    const legacy = decisionScenario();
    legacy.connections = (legacy.connections ?? []).map((connection) => {
      if (connection.connection_id === "conn-1") {
        return { ...connection, target_handle: "top" };
      }
      if (connection.connection_id === "conn-2") {
        return { ...connection, target_handle: "bottom" };
      }
      if (connection.connection_id === "conn-4") {
        return { ...connection, source_handle: "top", target_handle: "right" };
      }
      return connection;
    });
    api.server.scenarios = [legacy];
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    await waitFor(() => expect(capturedEdge("conn-4")).toBeDefined());
    expect(capturedEdge("conn-1")).toMatchObject({ sourceHandle: "right", targetHandle: "left" });
    expect(capturedEdge("conn-2")).toMatchObject({
      sourceHandle: "option:opt-a",
      targetHandle: "left",
    });
    expect(capturedEdge("conn-3")).toMatchObject({
      sourceHandle: "option:opt-b",
      targetHandle: "left",
    });
    expect(capturedEdge("conn-4")).toMatchObject({ sourceHandle: "right", targetHandle: "left" });

    const question = within(nodeOf("decision-1")).getByLabelText("判斷問題");
    await user.click(question);
    await user.type(question, "？");
    await user.tab();
    await waitFor(() => expect(api.putBodies).toHaveLength(1));

    const saved = api.putBodies[0]?.["scenarios"] as InspectionScenario[];
    expect(
      saved[0]?.connections?.map((connection) => [
        connection.connection_id,
        connection.source_handle,
        connection.target_handle,
      ]),
    ).toEqual([
      ["conn-1", "right", "left"],
      ["conn-2", "right", "left"],
      ["conn-3", "right", "left"],
      ["conn-4", "right", "left"],
    ]);
    expect(saved[0]?.connections?.[1]?.source_option_id).toBe("opt-a");
    expect(saved[0]?.connections?.[2]?.source_option_id).toBe("opt-b");
  });
});
