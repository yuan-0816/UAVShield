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
import { CANVAS_LAYOUT, SCENARIO_CONTENT_TOP } from "./inspectionCanvasLayout";
import { ROUTE_CLEARANCE } from "./inspectionCanvasRouting";
import { ProjectInspectionWorkTab } from "./ProjectInspectionWorkTab";

// React Flow rendering makes these interaction tests heavier than average, and
// the shared machine load pushes the default 5s limit into flake territory.
vi.setConfig({ testTimeout: 15000 });

// jsdom cannot reproduce pointer geometry, so the engine callbacks that a real
// drag would invoke are driven directly; everything below them is our code.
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

/** Scenario payloads may omit `excluded`; the backend defaults it to false. */
type ServerScenario = Omit<InspectionScenario, "excluded"> & { excluded?: boolean };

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
  scenarios: ServerScenario[];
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
  onPut?: (body: Record<string, unknown>, server: ServerWork) => Response | null;
  onPost?: (url: string, body: Record<string, unknown>) => Response | null;
  /** Hold a save response open so a test can drag while the request is in flight. */
  putDelay?: Promise<void>;
};

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve: () => void = () => {};
  const promise = new Promise<void>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

type RecordedPost = { path: string; body: Record<string, unknown>; method: string };

function applyNodeCommand(server: ServerWork, body: Record<string, unknown>): void {
  const scenarioId = String(body["scenario_id"]);
  const sourceId = String(body["source_node_id"]);
  const kind = String(body["kind"] ?? "operation");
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
    const successor = connections.find((link) => link.source_node_id === sourceId);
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
    } else {
      targetId = `node-${server.revision}`;
      nodes.splice(sourceIndex + 1, 0, { node_id: targetId, kind: "operation", text: "" });
      if (successor !== undefined) {
        connections.forEach((link) => {
          if (link.connection_id === successor.connection_id) {
            link.source_node_id = targetId;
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
        },
      ];
    }
    return { ...entry, nodes, connections };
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
      }
      return jsonResponse({ ...server });
    }
    if (method === "POST") {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      posts.push({ path: url, body, method });
      const custom = options.onPost?.(url, body);
      if (custom !== null && custom !== undefined) {
        return custom;
      }
      server.revision += 1;
      if (url.includes("/inspection-work/scenario-step")) {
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
          { scenario_id: `scenario-${server.revision}`, name: "", nodes: [], connections: [] },
        ];
      }
      return jsonResponse({ ...server });
    }
    if (method === "PUT") {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      putBodies.push(body);
      if (options.putDelay !== undefined) {
        await options.putDelay;
      }
      const custom = options.onPut?.(body, server);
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

function frameOf(scenarioId: string): HTMLElement {
  const frame = document.querySelector(`.react-flow__node[data-id="${scenarioId}"]`);
  if (!(frame instanceof HTMLElement)) {
    throw new Error(`scenario frame ${scenarioId} not found`);
  }
  return frame;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("檢測作業畫布", () => {
  it("顯示系統起始點、共用步驟、情境框與目前作業結果", async () => {
    const api = mockInspectionApi();
    api.server.common_steps = [{ node_id: "step-1", kind: "operation", text: "" }];
    api.server.scenarios = [
      {
        scenario_id: "scenario-1",
        name: "USB-A",
        nodes: [{ node_id: "entry-1", kind: "operation", text: "" }],
      },
      { scenario_id: "scenario-2", name: "", nodes: [] },
    ];
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    expect(await screen.findByText("起始點")).toBeInTheDocument();
    expect(screen.getByText("作業結果")).toBeInTheDocument();
    expect(screen.getByText("共用步驟 1")).toBeInTheDocument();
    expect(screen.getByDisplayValue("USB-A")).toBeInTheDocument();
    expect(screen.getAllByRole("textbox", { name: "操作內容" })).toHaveLength(2);
    expect(
      within(frameOf("scenario-2")).getByPlaceholderText("請輸入情境名稱"),
    ).toBeInTheDocument();
    expect(
      within(frameOf("scenario-1")).queryByRole("button", { name: "新增第一個步驟" }),
    ).toBeNull();
    expect(
      within(frameOf("scenario-2")).getByRole("button", { name: "新增第一個步驟" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("尚無情境，請按「新增情境」建立本案流程")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "＋新增共用步驟" })).not.toBeInTheDocument();
  });

  it("沒有共用步驟與情境時顯示新增入口與空白提示", async () => {
    mockInspectionApi();
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    expect(await screen.findByText("尚無情境，請按「新增情境」建立本案流程")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "＋新增共用步驟" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "新增情境" })).toBeInTheDocument();
    expect(screen.getByText("起始點")).toBeInTheDocument();
    expect(screen.getByText("作業結果")).toBeInTheDocument();
  });

  it("新增情境送出建立命令後於畫布底部建立空白情境框", async () => {
    const api = mockInspectionApi();
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    await user.click(await screen.findByRole("button", { name: "新增情境" }));

    await waitFor(() => expect(api.posts).toHaveLength(1));
    expect(api.posts[0]?.path).toContain("/api/inspection-work/scenario");
    expect(api.posts[0]?.body).toMatchObject({
      path: "C:\\projects\\測試專案",
      test_item_id: "6.1.1",
      target: "UAV",
      expected_revision: 0,
    });
    await waitFor(() =>
      expect(document.querySelector('.react-flow__node[data-id="scenario-1"]')).not.toBeNull(),
    );
    expect(screen.queryByText("尚無情境，請按「新增情境」建立本案流程")).not.toBeInTheDocument();
  });

  it("情境名稱失焦後送出完整快照並沿用命令建立的新版本", async () => {
    const api = mockInspectionApi();
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    await user.click(await screen.findByRole("button", { name: "新增情境" }));
    await waitFor(() => expect(api.posts).toHaveLength(1));
    const frame = await waitFor(() => frameOf("scenario-1"));

    const input = within(frame).getByPlaceholderText("請輸入情境名稱");
    await user.type(input, "USB-A");
    await user.tab();

    await waitFor(() => expect(api.putBodies).toHaveLength(1));
    expect(api.putBodies[0]).toMatchObject({
      path: "C:\\projects\\測試專案",
      test_item_id: "6.1.1",
      target: "UAV",
      expected_revision: 1,
      note: "",
    });
    const scenarios = api.putBodies[0]?.["scenarios"] as InspectionScenario[];
    expect(scenarios[0]).toMatchObject({ name: "USB-A" });
    expect(await screen.findByText("已儲存")).toBeInTheDocument();
    expect(screen.getByDisplayValue("USB-A")).toBeInTheDocument();
  });

  it("點擊新增第一個步驟後建立唯一入口操作節點", async () => {
    const api = mockInspectionApi();
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    await user.click(await screen.findByRole("button", { name: "新增情境" }));
    await waitFor(() => expect(api.posts).toHaveLength(1));
    const frame = await waitFor(() => frameOf("scenario-1"));

    await user.click(within(frame).getByRole("button", { name: "新增第一個步驟" }));

    await waitFor(() => expect(api.posts).toHaveLength(2));
    expect(api.posts[1]?.path).toContain("/api/inspection-work/scenario-step");
    expect(api.posts[1]?.body).toMatchObject({
      expected_revision: 1,
      scenario_id: "scenario-1",
    });
    await waitFor(() =>
      expect(within(frame).queryByRole("button", { name: "新增第一個步驟" })).toBeNull(),
    );
    expect(screen.getByRole("textbox", { name: "操作內容" })).toBeInTheDocument();
  });

  it("新增與刪除共用步驟後恢復起始點直連入口", async () => {
    const api = mockInspectionApi();
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    await user.click(await screen.findByRole("button", { name: "＋新增共用步驟" }));
    await waitFor(() => expect(api.posts).toHaveLength(1));
    expect(api.posts[0]?.path).toContain("/api/inspection-work/common-step");
    expect(await screen.findByText("共用步驟 1")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "＋新增共用步驟" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "＋新增下一步" }));
    await waitFor(() => expect(api.posts).toHaveLength(2));
    expect(await screen.findByText("共用步驟 2")).toBeInTheDocument();

    await user.click(screen.getAllByRole("button", { name: "刪除共用步驟" })[0] as HTMLElement);
    await waitFor(() => expect(api.putBodies).toHaveLength(1));
    expect(api.putBodies[0]?.["common_steps"]).toHaveLength(1);
    expect(api.putBodies[0]?.["expected_revision"]).toBe(2);
    await waitFor(() => expect(screen.queryByText("共用步驟 2")).toBeNull());
    expect(screen.getByText("共用步驟 1")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "刪除共用步驟" }));
    await waitFor(() => expect(api.putBodies).toHaveLength(2));
    expect(api.putBodies[1]?.["common_steps"]).toHaveLength(0);
    expect(api.putBodies[1]?.["expected_revision"]).toBe(3);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "＋新增共用步驟" })).toBeInTheDocument(),
    );
  });

  it("情境名稱重複時錯誤顯示在觸發的情境框上", async () => {
    const api = mockInspectionApi({
      onPut: (body) => {
        const scenarios = body["scenarios"] as InspectionScenario[];
        if (scenarios.some((entry) => entry.name === "重複")) {
          return errorResponse(422, {
            code: "inspection_work_invalid",
            message_key: "errors.inspectionWork.invalid",
            field_path: "scenarios.0.name",
            params: {},
            issues: [
              {
                field_path: "scenarios.0.name",
                message_key: "errors.inspectionWork.duplicateScenarioName",
                params: {},
              },
            ],
          });
        }
        return null;
      },
    });
    api.server.scenarios = [
      { scenario_id: "scenario-1", name: "", nodes: [] },
      { scenario_id: "scenario-2", name: "重複", nodes: [] },
    ];
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const frame = await waitFor(() => frameOf("scenario-1"));
    const input = within(frame).getByPlaceholderText("請輸入情境名稱");
    await user.type(input, "重複");
    await user.tab();

    // The frame also carries the empty-scenario flow problem, so the field
    // error is located by its text instead of a unique alert role.
    expect(await within(frame).findByText("情境名稱重複，請改用不同名稱")).toBeInTheDocument();
    expect(screen.getByText("儲存失敗")).toBeInTheDocument();
    expect(within(frame).getByDisplayValue("重複")).toBeInTheDocument();
  });
});

function nodeOf(nodeId: string): HTMLElement {
  const node = document.querySelector(`.react-flow__node[data-id="${nodeId}"]`);
  if (!(node instanceof HTMLElement)) {
    throw new Error(`node ${nodeId} not found`);
  }
  return node;
}

describe("檢測作業頁首訊息列", () => {
  function answeredScenario(): InspectionScenario {
    return {
      scenario_id: "scenario-1",
      name: "情境",
      excluded: false,
      nodes: [
        { node_id: "entry-1", kind: "operation", text: "開始" },
        {
          node_id: "decision-1",
          kind: "decision",
          text: "",
          question: "是否通過？",
          options: [
            { option_id: "opt-1", text: "通過" },
            { option_id: "opt-2", text: "失敗" },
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
      answers: { "decision-1": "opt-1" },
    };
  }

  function messageAlert(): HTMLElement {
    const element = document.querySelector(".inspection-work-header .ant-alert");
    if (!(element instanceof HTMLElement)) {
      throw new Error("header message alert not found");
    }
    return element;
  }

  it("資訊訊息出現在作業頁首，可關閉且不在畫布內", async () => {
    const api = mockInspectionApi();
    api.server.scenarios = [answeredScenario()];
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const decision = await waitFor(() => nodeOf("decision-1"));
    await user.click(within(decision).getByRole("radio", { name: "選擇 失敗" }));

    const message = "已切換有效路徑；原分支資料已保留，但不會輸出至目前報告。";
    await screen.findByText(message);
    const alert = messageAlert();
    expect(alert).toHaveTextContent(message);
    const canvas = document.querySelector(".inspection-work-canvas");
    expect(canvas).not.toBeNull();
    expect(canvas?.contains(alert)).toBe(false);
    const header = document.querySelector(".inspection-work-header");
    expect(header?.contains(alert)).toBe(true);

    await user.click(within(alert).getByRole("button"));
    await waitFor(() => expect(screen.queryByText(message)).toBeNull());
  });

  it("錯誤訊息出現在作業頁首，可關閉且不在畫布內", async () => {
    const api = mockInspectionApi({
      onPost: (url) =>
        url.includes("/api/inspection-work/answer")
          ? errorResponse(500, {
              code: "inspection_work_invalid",
              message_key: "errors.inspectionWork.invalid",
              field_path: null,
              params: {},
              issues: [],
            })
          : null,
    });
    api.server.scenarios = [answeredScenario()];
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const decision = await waitFor(() => nodeOf("decision-1"));
    await user.click(within(decision).getByRole("radio", { name: "選擇 失敗" }));

    await screen.findByText(/保存答案失敗/);
    const alert = messageAlert();
    expect(alert).toHaveTextContent(/保存答案失敗/);
    const canvas = document.querySelector(".inspection-work-canvas");
    expect(canvas).not.toBeNull();
    expect(canvas?.contains(alert)).toBe(false);
    const header = document.querySelector(".inspection-work-header");
    expect(header?.contains(alert)).toBe(true);

    await user.click(within(alert).getByRole("button"));
    await waitFor(() => expect(screen.queryByText(/保存答案失敗/)).toBeNull());
  });
});

describe("檢測作業畫布選取", () => {
  it("點一下共用步驟節點即選取，不必拖曳握把", async () => {
    const api = mockInspectionApi();
    api.server.common_steps = [{ node_id: "step-1", kind: "operation", text: "" }];
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const step = nodeOf("step-1");
    expect(step.classList).not.toContain("selected");
    await user.click(within(step).getByRole("textbox", { name: "操作內容" }));
    await waitFor(() => expect(step.classList).toContain("selected"));
  });

  it("共用步驟節點不提供拖曳握把（外層流程由系統排列）", async () => {
    const api = mockInspectionApi();
    api.server.common_steps = [{ node_id: "step-1", kind: "operation", text: "" }];
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const step = nodeOf("step-1");
    expect(step.querySelector(".inspection-canvas-node__drag")).toBeNull();
    const nodes = (capturedFlow.current as { nodes?: Array<Record<string, unknown>> } | null)
      ?.nodes;
    const node = nodes?.find((entry) => entry["id"] === "step-1");
    expect(node?.["draggable"]).toBe(false);
  });
});

async function addScenarioAndEntry(
  user: ReturnType<typeof userEvent.setup>,
  api: ReturnType<typeof mockInspectionApi>,
): Promise<void> {
  await user.click(await screen.findByRole("button", { name: "新增情境" }));
  await waitFor(() => expect(api.posts).toHaveLength(1));
  const frame = await waitFor(() => frameOf("scenario-1"));
  await user.click(within(frame).getByRole("button", { name: "新增第一個步驟" }));
  await waitFor(() => expect(api.posts).toHaveLength(2));
  await waitFor(() =>
    expect(document.querySelector('.react-flow__node[data-id="node-2"]')).not.toBeNull(),
  );
}

describe("檢測作業畫布操作與結果節點", () => {
  it("操作節點直接編輯多行文字並可保存空白內容", async () => {
    const api = mockInspectionApi();
    const user = userEvent.setup();
    renderTab();
    await openWork(user);
    await addScenarioAndEntry(user, api);

    const textarea = screen.getByRole("textbox", { name: "操作內容" });
    textarea.focus();
    await user.type(textarea, "查驗步驟{Enter}第二行");
    expect(api.putBodies).toHaveLength(0);
    await user.tab();
    await waitFor(() => expect(api.putBodies).toHaveLength(1));
    const scenarios = api.putBodies[0]?.["scenarios"] as InspectionScenario[];
    expect(scenarios[0]?.nodes?.[0]?.text).toBe("查驗步驟\n第二行");
    expect(screen.getByText("已儲存")).toBeInTheDocument();

    textarea.focus();
    await user.keyboard("{Control>}a{/Control}{Delete}");
    await user.tab();
    await waitFor(() => expect(api.putBodies).toHaveLength(2));
    const blank = api.putBodies[1]?.["scenarios"] as InspectionScenario[];
    expect(blank[0]?.nodes?.[0]?.text).toBe("");
  });

  it("操作節點的＋提供新增操作與三種結果並立即連線", async () => {
    const api = mockInspectionApi();
    const user = userEvent.setup();
    renderTab();
    await openWork(user);
    await addScenarioAndEntry(user, api);

    await user.click(screen.getByRole("button", { name: "新增後續節點" }));
    expect(await screen.findByRole("menuitem", { name: "新增操作節點" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "新增通過結果" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "新增未通過結果" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "新增不適用結果" })).toBeInTheDocument();

    await user.click(screen.getByRole("menuitem", { name: "新增通過結果" }));
    await waitFor(() => expect(api.posts).toHaveLength(3));
    expect(api.posts[2]?.path).toContain("/api/inspection-work/scenario-node");
    expect(api.posts[2]?.body).toMatchObject({
      scenario_id: "scenario-1",
      source_node_id: "node-2",
      kind: "result",
      result_type: "pass",
    });
    await waitFor(() => expect(screen.getByText("通過")).toBeInTheDocument());
    const scenario = api.server.scenarios[0];
    expect(scenario?.nodes?.map((node) => node.kind)).toEqual(["operation", "result"]);
    expect(scenario?.connections ?? []).toHaveLength(1);
    expect(scenario?.connections?.[0]?.source_node_id).toBe("node-2");
    expect(scenario?.connections?.[0]?.target_node_id).toBe(scenario?.nodes?.[1]?.node_id);
  });

  it("已有後續時＋只提供插入操作節點並自動改接前後流程", async () => {
    const api = mockInspectionApi();
    const user = userEvent.setup();
    renderTab();
    await openWork(user);
    await addScenarioAndEntry(user, api);

    await user.click(screen.getByRole("button", { name: "新增後續節點" }));
    await user.click(await screen.findByRole("menuitem", { name: "新增操作節點" }));
    await waitFor(() => expect(api.posts).toHaveLength(3));
    expect(screen.getAllByRole("textbox", { name: "操作內容" })).toHaveLength(2);

    await user.click(screen.getAllByRole("button", { name: "新增後續節點" })[0] as HTMLElement);
    expect(await screen.findByRole("menuitem", { name: "插入操作節點" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "新增操作節點" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "新增通過結果" })).toBeNull();

    await user.click(screen.getByRole("menuitem", { name: "插入操作節點" }));
    await waitFor(() => expect(api.posts).toHaveLength(4));
    expect(api.posts[3]?.body).toMatchObject({
      scenario_id: "scenario-1",
      source_node_id: "node-2",
      kind: "operation",
    });
    await waitFor(() =>
      expect(screen.getAllByRole("textbox", { name: "操作內容" })).toHaveLength(3),
    );
    const scenario = api.server.scenarios[0];
    expect(scenario?.nodes?.map((node) => node.node_id)).toEqual(["node-2", "node-4", "node-3"]);
    expect(scenario?.connections ?? []).toHaveLength(2);
    expect(
      scenario?.connections?.find((link) => link.connection_id === "conn-3")?.source_node_id,
    ).toBe("node-4");
    expect(
      scenario?.connections?.find((link) => link.connection_id === "conn-4")?.target_node_id,
    ).toBe("node-4");
  });

  it("既有結果類型由＋連接至同一個結果節點", async () => {
    const api = mockInspectionApi();
    api.server.scenarios = [
      {
        scenario_id: "scenario-1",
        name: "情境",
        nodes: [
          { node_id: "entry-1", kind: "operation", text: "" },
          { node_id: "op-1", kind: "operation", text: "" },
          { node_id: "result-1", kind: "result", text: "", result_type: "pass" },
        ],
        connections: [
          {
            connection_id: "conn-1",
            source_node_id: "entry-1",
            target_node_id: "op-1",
            source_handle: "right",
            target_handle: "left",
          },
        ],
      },
    ];
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const triggers = screen.getAllByRole("button", { name: "新增後續節點" });
    await user.click(triggers[1] as HTMLElement);
    expect(await screen.findByRole("menuitem", { name: "連接至通過結果" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "新增通過結果" })).toBeNull();
    expect(screen.getByRole("menuitem", { name: "新增未通過結果" })).toBeInTheDocument();

    await user.click(screen.getByRole("menuitem", { name: "連接至通過結果" }));
    await waitFor(() => expect(api.posts).toHaveLength(1));
    expect(api.posts[0]?.path).toContain("/api/inspection-work/scenario-node");
    expect(api.posts[0]?.body).toMatchObject({
      kind: "result",
      result_type: "pass",
      source_node_id: "op-1",
    });
    const scenario = api.server.scenarios[0];
    expect(scenario?.nodes?.filter((node) => node.kind === "result")).toHaveLength(1);
    expect(scenario?.connections ?? []).toHaveLength(2);
    expect(
      scenario?.connections?.filter((link) => link.target_node_id === "result-1"),
    ).toHaveLength(1);
  });

  it("結果節點顯示類型與敘述且沒有後續新增入口", async () => {
    const api = mockInspectionApi();
    api.server.scenarios = [
      {
        scenario_id: "scenario-1",
        name: "情境",
        nodes: [
          { node_id: "entry-1", kind: "operation", text: "" },
          { node_id: "result-1", kind: "result", text: "", result_type: "pass" },
        ],
        connections: [
          {
            connection_id: "conn-1",
            source_node_id: "entry-1",
            target_node_id: "result-1",
            source_handle: "right",
            target_handle: "left",
          },
        ],
      },
    ];
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const entryNode = nodeOf("entry-1");
    const resultNode = nodeOf("result-1");
    expect(within(resultNode).getByText("通過")).toBeInTheDocument();
    within(resultNode).getByRole("textbox", { name: "結果敘述" });
    expect(within(resultNode).queryByRole("button", { name: "新增後續節點" })).toBeNull();
    expect(resultNode.querySelectorAll(".react-flow__handle")).toHaveLength(1);
    expect(entryNode.querySelectorAll(".react-flow__handle")).toHaveLength(2);
    const handleIds = Array.from(entryNode.querySelectorAll(".react-flow__handle")).map((handle) =>
      handle.getAttribute("data-handleid"),
    );
    expect(handleIds.sort()).toEqual(["left", "right"]);
    expect(within(entryNode).queryByRole("button", { name: "刪除節點" })).toBeNull();
    expect(within(resultNode).getByRole("button", { name: "刪除節點" })).toBeEnabled();

    const narrative = within(resultNode).getByRole("textbox", { name: "結果敘述" });
    await user.type(narrative, "查驗通過");
    await user.tab();
    await waitFor(() => {
      const scenarios = api.putBodies[0]?.["scenarios"] as InspectionScenario[] | undefined;
      expect(scenarios?.[0]?.nodes?.find((node) => node.node_id === "result-1")?.text).toBe(
        "查驗通過",
      );
    });
  });

  it("操作、判斷與三種結果節點套用色調類別，其他節點維持原樣", async () => {
    const api = mockInspectionApi();
    api.server.common_steps = [{ node_id: "step-1", kind: "operation", text: "" }];
    api.server.scenarios = [
      {
        scenario_id: "scenario-1",
        name: "情境",
        nodes: [
          { node_id: "entry-1", kind: "operation", text: "" },
          {
            node_id: "decision-1",
            kind: "decision",
            text: "",
            question: "是否通過？",
            options: [
              { option_id: "opt-1", text: "是" },
              { option_id: "opt-2", text: "否" },
            ],
          },
          { node_id: "result-pass", kind: "result", text: "", result_type: "pass" },
          { node_id: "result-fail", kind: "result", text: "", result_type: "fail" },
          { node_id: "result-na", kind: "result", text: "", result_type: "not_applicable" },
        ],
      },
    ];
    const user = userEvent.setup();
    renderTab();
    await openWork(user);
    await waitFor(() => expect(nodeOf("result-na")).toBeInTheDocument());

    const cardOf = (nodeId: string): HTMLElement => {
      const card = nodeOf(nodeId).querySelector(".inspection-canvas-node");
      if (!(card instanceof HTMLElement)) {
        throw new Error(`card ${nodeId} not found`);
      }
      return card;
    };

    expect(cardOf("entry-1")).toHaveClass("inspection-canvas-node--tone-operation");
    expect(cardOf("decision-1")).toHaveClass("inspection-canvas-node--tone-decision");
    expect(cardOf("result-pass")).toHaveClass("inspection-canvas-node--tone-result-pass");
    expect(cardOf("result-fail")).toHaveClass("inspection-canvas-node--tone-result-fail");
    expect(cardOf("result-na")).toHaveClass("inspection-canvas-node--tone-result-not-applicable");

    // 共用步驟、系統開始／完成與情境框不套用種類色調。
    for (const selector of [
      ".inspection-canvas-node--step",
      ".inspection-canvas-node--start",
      ".inspection-canvas-node--final",
      ".inspection-canvas-scenario",
    ]) {
      const element = document.querySelector(selector);
      expect(element).not.toBeNull();
      expect(element?.className).not.toMatch(/inspection-canvas-node--tone-/);
    }
  });

  it("刪除有文字的節點先確認影響，空白節點直接刪除並接回前後流程", async () => {
    const api = mockInspectionApi();
    api.server.scenarios = [
      {
        scenario_id: "scenario-1",
        name: "情境",
        nodes: [
          { node_id: "entry-1", kind: "operation", text: "" },
          { node_id: "op-1", kind: "operation", text: "查驗步驟" },
          { node_id: "op-2", kind: "operation", text: "" },
        ],
        connections: [
          {
            connection_id: "conn-1",
            source_node_id: "entry-1",
            target_node_id: "op-1",
            source_handle: "right",
            target_handle: "left",
          },
          {
            connection_id: "conn-2",
            source_node_id: "op-1",
            target_node_id: "op-2",
            source_handle: "right",
            target_handle: "left",
          },
        ],
      },
    ];
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    await user.click(within(nodeOf("op-1")).getByRole("button", { name: "刪除節點" }));
    expect(await screen.findByText("此節點已填寫文字，刪除後將一併移除。")).toBeInTheDocument();
    expect(screen.getByText("將同時移除或改接 2 條連線。")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "確認刪除" }));
    await waitFor(() =>
      expect(
        api.posts.some(
          (post) =>
            post.method === "DELETE" &&
            post.path.includes("scenario-node") &&
            post.body["node_id"] === "op-1",
        ),
      ).toBe(true),
    );
    await waitFor(() =>
      expect(screen.getAllByRole("textbox", { name: "操作內容" })).toHaveLength(2),
    );
    const scenario = api.server.scenarios[0];
    expect(scenario?.nodes?.map((node) => node.node_id)).toEqual(["entry-1", "op-2"]);
    expect(scenario?.connections ?? []).toHaveLength(1);
    expect(scenario?.connections?.[0]?.source_node_id).toBe("entry-1");
    expect(scenario?.connections?.[0]?.target_node_id).toBe("op-2");

    await user.click(within(nodeOf("op-2")).getByRole("button", { name: "刪除節點" }));
    await waitFor(() =>
      expect(
        api.posts.some((post) => post.body["node_id"] === "op-2" && post.method === "DELETE"),
      ).toBe(true),
    );
    await waitFor(() =>
      expect(screen.getAllByRole("textbox", { name: "操作內容" })).toHaveLength(1),
    );
    expect(api.server.scenarios[0]?.connections ?? []).toHaveLength(0);
  });

  it("沒有連入線的結果節點可以直接刪除", async () => {
    const api = mockInspectionApi();
    api.server.scenarios = [
      {
        scenario_id: "scenario-1",
        name: "情境",
        nodes: [
          { node_id: "entry-1", kind: "operation", text: "" },
          { node_id: "result-1", kind: "result", text: "", result_type: "pass" },
        ],
        connections: [],
      },
    ];
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    await user.click(within(nodeOf("result-1")).getByRole("button", { name: "刪除節點" }));
    await waitFor(() =>
      expect(
        api.posts.some(
          (post) =>
            post.method === "DELETE" &&
            post.path.includes("scenario-node") &&
            post.body["node_id"] === "result-1",
        ),
      ).toBe(true),
    );
    await waitFor(() => expect(screen.queryByText("通過")).toBeNull());
    expect(api.server.scenarios[0]?.nodes ?? []).toHaveLength(1);
  });

  // 票 13：已連線的結果節點可直接刪除，連入連線一併移除，且一次復原
  // 同時還原節點與連線。
  it("有連入線的結果節點可直接刪除，連線一併移除且一次復原全部還原", async () => {
    const api = mockInspectionApi();
    api.server.scenarios = [
      {
        scenario_id: "scenario-1",
        name: "情境",
        nodes: [
          { node_id: "entry-1", kind: "operation", text: "" },
          { node_id: "op-1", kind: "operation", text: "" },
          { node_id: "result-1", kind: "result", text: "", result_type: "pass" },
        ],
        connections: [
          {
            connection_id: "conn-1",
            source_node_id: "entry-1",
            target_node_id: "op-1",
            source_handle: "right",
            target_handle: "left",
          },
          {
            connection_id: "conn-2",
            source_node_id: "op-1",
            target_node_id: "result-1",
            source_handle: "right",
            target_handle: "left",
          },
        ],
      },
    ];
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const deleteButton = within(nodeOf("result-1")).getByRole("button", { name: "刪除節點" });
    expect(deleteButton).toBeEnabled();
    await user.click(deleteButton);

    await waitFor(() =>
      expect(
        api.posts.some(
          (post) =>
            post.method === "DELETE" &&
            post.path.includes("scenario-node") &&
            post.body["node_id"] === "result-1",
        ),
      ).toBe(true),
    );
    // 沒有額外確認：DELETE 已在點擊後直接送出。
    await waitFor(() =>
      expect(document.querySelector('.react-flow__node[data-id="result-1"]')).toBeNull(),
    );
    expect(api.server.scenarios[0]?.connections ?? []).toHaveLength(1);
    expect(api.server.scenarios[0]?.connections?.[0]?.connection_id).toBe("conn-1");

    const toolbar = screen.getByRole("toolbar", { name: "畫布工具列" });
    const undo = within(toolbar).getByRole("button", { name: "復原" });
    expect(undo).toBeEnabled();
    await user.click(undo);

    await waitFor(() =>
      expect(document.querySelector('.react-flow__node[data-id="result-1"]')).not.toBeNull(),
    );
    await waitFor(() => {
      const restored = api.putBodies.at(-1)?.["scenarios"] as InspectionScenario[] | undefined;
      expect(restored?.[0]?.nodes?.map((node) => node.node_id)).toContain("result-1");
      expect(restored?.[0]?.connections ?? []).toHaveLength(2);
      expect(
        api.server.scenarios[0]?.connections?.map((link) => link.connection_id).sort(),
      ).toEqual(["conn-1", "conn-2"]);
    });
  });

  it("節點一般表面可直接拖曳並在放開後保存一次位置", async () => {
    const api = mockInspectionApi();
    const user = userEvent.setup();
    renderTab();
    await openWork(user);
    await addScenarioAndEntry(user, api);

    const textareas = document.querySelectorAll(".inspection-step-text__content");
    expect(textareas.length).toBeGreaterThan(0);
    textareas.forEach((textarea) => expect(textarea.classList).toContain("nodrag"));
    // No dedicated drag handle remains anywhere on the canvas.
    expect(document.querySelectorAll(".inspection-canvas-node__drag")).toHaveLength(0);

    const entryNode = nodeOf("node-2");
    // 票 10：動作列本身不再排除拖曳，只有列中的按鈕保留自己的操作。
    const entryActions = entryNode.querySelector(".inspection-canvas-node__actions");
    expect(entryActions?.classList).not.toContain("nodrag");
    for (const button of Array.from(entryActions?.querySelectorAll("button") ?? [])) {
      expect(button.classList).toContain("nodrag");
    }
    expect(within(entryNode).getByRole("button", { name: "插入欄位" }).classList).toContain(
      "nodrag",
    );
    expect(entryNode.querySelector(".inspection-figures")?.classList).toContain("nodrag");
    expect(entryNode.querySelectorAll(".react-flow__handle").length).toBeGreaterThan(0);

    const flowNodes = (capturedFlow.current as { nodes?: Array<Record<string, unknown>> } | null)
      ?.nodes;
    const entry = flowNodes?.find((node) => node["id"] === "node-2");
    expect(entry?.["draggable"]).not.toBe(false);

    const flow = capturedFlow.current as {
      onNodesChange?: (changes: unknown[]) => void;
      onNodeDragStop?: (
        event: unknown,
        node: { id: string; position: { x: number; y: number } },
      ) => void;
    } | null;
    expect(flow).not.toBeNull();
    act(() => {
      flow?.onNodesChange?.([
        { type: "position", id: "node-2", position: { x: 628, y: 124 }, dragging: true },
      ]);
      flow?.onNodeDragStop?.(null, { id: "node-2", position: { x: 628, y: 124 } });
    });

    await waitFor(() => expect(api.putBodies).toHaveLength(1));
    const scenarios = api.putBodies[0]?.["scenarios"] as InspectionScenario[];
    const position = scenarios[0]?.nodes?.[0]?.position;
    expect(position).not.toBeNull();
    expect(position?.x ?? 0).toBeGreaterThan(16);
    expect(position?.y ?? 0).toBeGreaterThanOrEqual(64);
    expect(api.putBodies).toHaveLength(1);
  });
});

function actionRowOf(node: HTMLElement): HTMLElement {
  const row = node.querySelector(".inspection-canvas-node__actions");
  if (!(row instanceof HTMLElement)) {
    throw new Error("action row not found");
  }
  return row;
}

function expectOnlyButtonsBlockDrag(row: HTMLElement): void {
  // 票 10：整列 nodrag 會讓按鈕旁與按鈕之間的空白也拖不動節點。
  expect(row.classList).not.toContain("nodrag");
  const buttons = Array.from(row.querySelectorAll("button"));
  expect(buttons.length).toBeGreaterThan(0);
  for (const button of buttons) {
    expect(button.classList).toContain("nodrag");
  }
}

describe("檢測作業畫布動作列拖曳間隙（票 10）", () => {
  it("操作與結果節點只在按鈕本身排除拖曳，動作列空白可拖動節點", async () => {
    const api = mockInspectionApi();
    api.server.scenarios = [
      {
        scenario_id: "scenario-1",
        name: "情境",
        nodes: [
          { node_id: "entry-1", kind: "operation", text: "" },
          { node_id: "result-1", kind: "result", text: "", result_type: "pass" },
        ],
        connections: [],
      },
    ];
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const entry = nodeOf("entry-1");
    expectOnlyButtonsBlockDrag(actionRowOf(entry));
    // 輸入、圖組與連線端點仍各自保留操作。
    expect(entry.querySelector(".inspection-step-text__content")?.classList).toContain("nodrag");
    expect(entry.querySelector(".inspection-figures")?.classList).toContain("nodrag");
    expect(entry.querySelectorAll(".react-flow__handle").length).toBeGreaterThan(0);

    const result = nodeOf("result-1");
    expectOnlyButtonsBlockDrag(actionRowOf(result));
  });

  it("判斷節點只在按鈕本身排除拖曳，選項列與問題輸入仍保留操作", async () => {
    const api = mockInspectionApi();
    api.server.scenarios = [
      {
        scenario_id: "scenario-1",
        name: "情境",
        nodes: [
          {
            node_id: "decision-1",
            kind: "decision",
            text: "",
            question: "是否通過？",
            options: [
              { option_id: "opt-1", text: "是" },
              { option_id: "opt-2", text: "否" },
            ],
          },
        ],
        connections: [],
      },
    ];
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const decision = nodeOf("decision-1");
    expectOnlyButtonsBlockDrag(actionRowOf(decision));
    expect(decision.querySelectorAll(".inspection-canvas-option").length).toBe(2);
    for (const option of Array.from(decision.querySelectorAll(".inspection-canvas-option"))) {
      expect(option.classList).toContain("nodrag");
      for (const button of Array.from(option.querySelectorAll("button"))) {
        expect(button.classList).toContain("nodrag");
      }
    }
    expect(decision.querySelector(".inspection-canvas-node__question")?.classList).toContain(
      "nodrag",
    );
    expect(decision.querySelectorAll(".react-flow__handle").length).toBeGreaterThan(0);
  });

  it("共用步驟的動作列也不整列排除拖曳，按鈕仍保留自己的操作", async () => {
    const api = mockInspectionApi();
    api.server.common_steps = [{ node_id: "step-1", kind: "operation", text: "" }];
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    expectOnlyButtonsBlockDrag(actionRowOf(nodeOf("step-1")));
  });
});

describe("檢測作業畫布實際量測與溢出（ticket 27）", () => {
  type CapturedFlow = {
    nodes?: Array<Record<string, unknown>>;
    onNodesChange?: (changes: unknown[]) => void;
  };

  function captured(): CapturedFlow {
    const flow = capturedFlow.current;
    if (flow === null) {
      throw new Error("ReactFlow props 尚未被攔截");
    }
    return flow as CapturedFlow;
  }

  it("內容節點固定寬度、高度不寫死，交給量測決定（US78）", async () => {
    const api = mockInspectionApi();
    const user = userEvent.setup();
    renderTab();
    await openWork(user);
    await addScenarioAndEntry(user, api);

    const entry = captured().nodes?.find((node) => node["id"] === "node-2");
    expect(entry).toBeDefined();
    const style = entry?.["style"] as Record<string, unknown>;
    expect(style).not.toHaveProperty("height");
    expect(style["width"]).toBe(CANVAS_LAYOUT.operation.width);
    expect(entry?.["initialHeight"]).toBe(CANVAS_LAYOUT.operation.height);
  });

  it("節點實測長大時情境框跟著擴張", async () => {
    const api = mockInspectionApi();
    const user = userEvent.setup();
    renderTab();
    await openWork(user);
    await addScenarioAndEntry(user, api);

    const frame = frameOf("scenario-1");
    expect(frame.style.height).toBe("220px");

    act(() => {
      captured().onNodesChange?.([
        { type: "dimensions", id: "node-2", dimensions: { width: 200, height: 400 } },
      ]);
    });

    // 預設位置 y = 標題列 48 + 內距 16 = 64；框高 = 64 + 400 + 內距 16。
    await waitFor(() => expect(frameOf("scenario-1").style.height).toBe("480px"));
  });

  it("拖曳中的節點位置納入情境框尺寸", async () => {
    const api = mockInspectionApi();
    const user = userEvent.setup();
    renderTab();
    await openWork(user);
    await addScenarioAndEntry(user, api);

    act(() => {
      captured().onNodesChange?.([
        { type: "position", id: "node-2", position: { x: 600, y: 600 }, dragging: true },
      ]);
    });

    const expected = 600 + CANVAS_LAYOUT.operation.height + CANVAS_LAYOUT.scenarioPadding;
    await waitFor(() => expect(frameOf("scenario-1").style.height).toBe(`${expected}px`));
  });
});

describe("檢測作業畫布情境框依目前內容雙向縮放（票 02）", () => {
  type CapturedFlow = {
    nodes?: Array<Record<string, unknown>>;
    onNodesChange?: (changes: unknown[]) => void;
  };

  function captured(): CapturedFlow {
    const flow = capturedFlow.current;
    if (flow === null) {
      throw new Error("ReactFlow props 尚未被攔截");
    }
    return flow as CapturedFlow;
  }

  it("節點實測縮回後情境框立即縮小，不保留先前的擴張尺寸", async () => {
    const api = mockInspectionApi();
    const user = userEvent.setup();
    renderTab();
    await openWork(user);
    await addScenarioAndEntry(user, api);

    act(() => {
      captured().onNodesChange?.([
        { type: "dimensions", id: "node-2", dimensions: { width: 200, height: 400 } },
      ]);
    });
    await waitFor(() => expect(frameOf("scenario-1").style.height).toBe("480px"));

    act(() => {
      captured().onNodesChange?.([
        { type: "dimensions", id: "node-2", dimensions: { width: 200, height: 132 } },
      ]);
    });
    await waitFor(() => expect(frameOf("scenario-1").style.height).toBe("220px"));
  });
});

/** 讀出 React Flow viewport 的螢幕位移；平移測試只比較位移差，不依賴起始值。 */
function viewportPosition(): { x: number; y: number } {
  const viewport = document.querySelector(".react-flow__viewport");
  if (!(viewport instanceof HTMLElement)) {
    throw new Error("畫布 viewport 不存在");
  }
  const match = /translate\(([-\d.]+)px,\s*([-\d.]+)px\)/.exec(viewport.style.transform);
  if (match === null) {
    throw new Error(`畫布 viewport 沒有平移 transform：${viewport.style.transform}`);
  }
  return { x: Number(match[1]), y: Number(match[2]) };
}

function dispatchPointer(
  target: EventTarget,
  type: "pointerdown" | "pointermove" | "pointerup",
  point: { x: number; y: number },
  button = 0,
): void {
  target.dispatchEvent(
    new MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      clientX: point.x,
      clientY: point.y,
      button,
    }),
  );
}

describe("檢測作業畫布 Ctrl 平移（票 07）", () => {
  type CtrlPanFlow = {
    nodesDraggable?: boolean;
    nodesConnectable?: boolean;
    selectionOnDrag?: boolean;
    panOnDrag?: boolean;
  };

  function capturedCtrlPan(): CtrlPanFlow {
    const flow = capturedFlow.current;
    if (flow === null) {
      throw new Error("ReactFlow props 尚未被攔截");
    }
    return flow as CtrlPanFlow;
  }

  async function holdCtrl(): Promise<void> {
    act(() => {
      fireEvent.keyDown(window, { key: "Control" });
    });
    await waitFor(() => expect(capturedCtrlPan().nodesDraggable).toBe(false));
  }

  it("按住 Ctrl 從節點文字輸入拖曳時平移畫布，節點位置與選取不變", async () => {
    const api = mockInspectionApi();
    const user = userEvent.setup();
    renderTab();
    await openWork(user);
    await addScenarioAndEntry(user, api);

    const node = nodeOf("node-2");
    const textarea = within(node).getByRole("textbox", { name: "操作內容" });
    const nodeTransformBefore = node.style.transform;
    const viewportBefore = viewportPosition();

    await holdCtrl();
    expect(capturedCtrlPan().panOnDrag).toBe(false);
    expect(capturedCtrlPan().nodesConnectable).toBe(false);
    expect(capturedCtrlPan().selectionOnDrag).toBe(false);

    act(() => {
      dispatchPointer(textarea, "pointerdown", { x: 240, y: 180 });
      dispatchPointer(window, "pointermove", { x: 300, y: 220 });
      dispatchPointer(window, "pointerup", { x: 300, y: 220 });
    });

    const viewportAfter = viewportPosition();
    expect(viewportAfter.x - viewportBefore.x).toBeCloseTo(60, 5);
    expect(viewportAfter.y - viewportBefore.y).toBeCloseTo(40, 5);
    expect(node.style.transform).toBe(nodeTransformBefore);
    expect(node.classList).not.toContain("selected");

    // 從節點一般表面開始拖曳也一樣只平移畫布。
    act(() => {
      dispatchPointer(node, "pointerdown", { x: 300, y: 220 });
      dispatchPointer(window, "pointermove", { x: 250, y: 220 });
      dispatchPointer(window, "pointerup", { x: 250, y: 220 });
    });
    const viewportAfterSurface = viewportPosition();
    expect(viewportAfterSurface.x - viewportAfter.x).toBeCloseTo(-50, 5);
    expect(node.style.transform).toBe(nodeTransformBefore);

    act(() => {
      fireEvent.keyUp(window, { key: "Control" });
    });
    await waitFor(() => expect(capturedCtrlPan().selectionOnDrag).toBe(true));
    expect(capturedCtrlPan().nodesDraggable).toBe(true);
    expect(capturedCtrlPan().nodesConnectable).toBe(true);
  });

  it("Ctrl 點擊節點仍可多選，不會平移畫布或移動節點", async () => {
    const api = mockInspectionApi();
    api.server.scenarios = [
      {
        scenario_id: "scenario-1",
        name: "情境",
        nodes: [
          { node_id: "entry-1", kind: "operation", text: "" },
          { node_id: "result-1", kind: "result", text: "", result_type: "pass" },
        ],
        connections: [],
      },
    ];
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const first = nodeOf("entry-1");
    const second = nodeOf("result-1");
    await user.click(within(first).getByRole("textbox", { name: "操作內容" }));
    await waitFor(() => expect(first.classList).toContain("selected"));

    const firstTransform = first.style.transform;
    const secondTransform = second.style.transform;
    const viewportBefore = viewportPosition();

    await holdCtrl();
    act(() => {
      fireEvent.click(within(second).getByRole("textbox", { name: "結果敘述" }), {
        ctrlKey: true,
      });
    });

    await waitFor(() => expect(second.classList).toContain("selected"));
    expect(first.classList).toContain("selected");
    expect(first.style.transform).toBe(firstTransform);
    expect(second.style.transform).toBe(secondTransform);
    expect(viewportPosition()).toEqual(viewportBefore);

    act(() => {
      fireEvent.keyUp(window, { key: "Control" });
    });
    await waitFor(() => expect(capturedCtrlPan().selectionOnDrag).toBe(true));
  });
});

/** 讀出 React Flow 節點或情境框的畫布座標（inline transform）。 */
function elementTranslate(element: HTMLElement): { x: number; y: number } {
  const match = /translate\(([-\d.]+)px,\s*([-\d.]+)px\)/.exec(element.style.transform);
  if (match === null) {
    throw new Error(`元素沒有平移 transform：${element.style.transform}`);
  }
  return { x: Number(match[1]), y: Number(match[2]) };
}

describe("檢測作業畫布情境框往左成長與上內距停止（票 08、票 20）", () => {
  type GrowthFlow = {
    onNodesChange?: (changes: unknown[]) => void;
    onNodeDragStop?: (
      event: unknown,
      node: { id: string; position: { x: number; y: number } },
    ) => void;
  };

  function capturedGrowth(): GrowthFlow {
    const flow = capturedFlow.current;
    if (flow === null) {
      throw new Error("ReactFlow props 尚未被攔截");
    }
    return flow as GrowthFlow;
  }

  it("節點拖到左側空間用盡時整欄左移，節點停在固定內距並保存相對位置", async () => {
    const api = mockInspectionApi();
    const user = userEvent.setup();
    renderTab();
    await openWork(user);
    await addScenarioAndEntry(user, api);
    await user.click(await screen.findByRole("button", { name: "新增情境" }));
    await waitFor(() => expect(frameOf("scenario-3")).toBeDefined());

    const frame = frameOf("scenario-1");
    const node = nodeOf("node-2");
    const frameBefore = elementTranslate(frame);
    const nodeBefore = elementTranslate(node);
    const secondFrameBefore = elementTranslate(frameOf("scenario-3"));
    const viewportBefore = viewportPosition();

    act(() => {
      capturedGrowth().onNodesChange?.([
        {
          type: "position",
          id: "node-2",
          position: { x: frameBefore.x - CANVAS_LAYOUT.columnGap - 300, y: nodeBefore.y },
          dragging: true,
        },
      ]);
    });

    await waitFor(() => expect(elementTranslate(frame).x).toBeLessThan(frameBefore.x));
    const frameAfter = elementTranslate(frame);
    const nodeAfter = elementTranslate(node);
    // 欄位最多使用左側一份 columnGap，節點停在框的固定內距。
    expect(frameBefore.x - frameAfter.x).toBe(CANVAS_LAYOUT.columnGap);
    expect(nodeAfter.x).toBe(frameAfter.x + CANVAS_LAYOUT.scenarioPadding);
    expect(elementTranslate(frameOf("scenario-3")).x).toBe(frameAfter.x);
    expect(elementTranslate(frameOf("scenario-3")).y).toBe(secondFrameBefore.y);
    expect(viewportPosition()).toEqual(viewportBefore);

    act(() => {
      capturedGrowth().onNodeDragStop?.(null, {
        id: "node-2",
        position: { x: nodeAfter.x, y: nodeAfter.y },
      });
    });
    await waitFor(() => expect(api.putBodies).toHaveLength(1));
    const savedScenarios = api.putBodies[0]?.["scenarios"] as InspectionScenario[];
    const saved = savedScenarios[0]?.nodes?.find((entry) => entry.node_id === "node-2");
    expect(saved?.position?.x).toBe(CANVAS_LAYOUT.scenarioPadding);
    expect(saved?.position?.y ?? 0).toBeGreaterThanOrEqual(CANVAS_LAYOUT.scenarioPadding);
    // 放開後欄位位移保留，框與節點不會彈回原本的左緣。
    expect(elementTranslate(frame).x).toBe(frameAfter.x);
    expect(elementTranslate(node).x).toBe(nodeAfter.x);
  });

  it("節點往上拖時停在情境框上內距，框與外層節點不動", async () => {
    const api = mockInspectionApi();
    const user = userEvent.setup();
    renderTab();
    await openWork(user);
    await addScenarioAndEntry(user, api);

    const frame = frameOf("scenario-1");
    const node = nodeOf("node-2");
    const start = nodeOf("system-start");
    const frameBefore = elementTranslate(frame);
    const startBefore = elementTranslate(start);
    const viewportBefore = viewportPosition();
    const nodeBefore = elementTranslate(node);

    act(() => {
      capturedGrowth().onNodesChange?.([
        {
          type: "position",
          id: "node-2",
          position: { x: nodeBefore.x, y: -100 },
          dragging: true,
        },
      ]);
    });

    // 票 20：往上不再推動整欄；節點停在標題列＋固定上內距。
    await waitFor(() =>
      expect(elementTranslate(node).y).toBe(frameBefore.y + SCENARIO_CONTENT_TOP),
    );
    expect(elementTranslate(frame).y).toBe(frameBefore.y);
    expect(elementTranslate(start).y).toBe(startBefore.y);
    expect(viewportPosition()).toEqual(viewportBefore);

    act(() => {
      capturedGrowth().onNodeDragStop?.(null, {
        id: "node-2",
        position: { x: elementTranslate(node).x, y: elementTranslate(node).y },
      });
    });
    await waitFor(() => expect(api.putBodies).toHaveLength(1));
    const savedScenarios = api.putBodies[0]?.["scenarios"] as InspectionScenario[];
    const saved = savedScenarios[0]?.nodes?.find((entry) => entry.node_id === "node-2");
    // 保存的相對位置停在上內距，重新渲染不會跳回框外。
    expect(saved?.position?.y).toBe(SCENARIO_CONTENT_TOP);
    expect(elementTranslate(frame).y).toBe(frameBefore.y);
    expect(elementTranslate(node).y).toBe(frameBefore.y + SCENARIO_CONTENT_TOP);
    expect(viewportPosition()).toEqual(viewportBefore);
  });
});

describe("檢測作業畫布連線與已提交內容（票 03）", () => {
  type CapturedFlow = {
    nodes?: Array<Record<string, unknown>>;
    onNodesChange?: (changes: unknown[]) => void;
  };

  function captured(): CapturedFlow {
    const flow = capturedFlow.current;
    if (flow === null) {
      throw new Error("ReactFlow props 尚未被攔截");
    }
    return flow as CapturedFlow;
  }

  it("連線 stub 超出節點右緣時，情境框一併涵蓋線路、箭頭與內距", async () => {
    const api = mockInspectionApi();
    api.server.scenarios = [
      {
        scenario_id: "scenario-1",
        name: "",
        nodes: [
          {
            node_id: "entry-1",
            kind: "operation",
            text: "",
            position: { x: 400, y: 400 },
          },
          {
            node_id: "entry-2",
            kind: "operation",
            text: "",
            position: { x: 16, y: 100 },
          },
        ],
        connections: [
          {
            connection_id: "conn-1",
            source_node_id: "entry-1",
            target_node_id: "entry-2",
            source_handle: "right",
            target_handle: "left",
          },
        ],
      },
    ];
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const nodeRight = 400 + CANVAS_LAYOUT.operation.width;
    const expected = nodeRight + ROUTE_CLEARANCE + CANVAS_LAYOUT.scenarioPadding;
    expect(frameOf("scenario-1").style.width).toBe(`${expected}px`);
  });

  it("文字輸入逐鍵不重排，提交後才依量測結果更新框", async () => {
    const api = mockInspectionApi();
    const user = userEvent.setup();
    renderTab();
    await openWork(user);
    await addScenarioAndEntry(user, api);

    const textarea = within(nodeOf("node-2")).getByRole("textbox", { name: "操作內容" });
    await user.type(textarea, "打字中的草稿");
    expect(frameOf("scenario-1").style.height).toBe("220px");

    await user.tab();
    await waitFor(() => expect(api.putBodies).toHaveLength(1));

    act(() => {
      captured().onNodesChange?.([
        { type: "dimensions", id: "node-2", dimensions: { width: 200, height: 400 } },
      ]);
    });
    await waitFor(() => expect(frameOf("scenario-1").style.height).toBe("480px"));
  });
});

describe("檢測作業畫布拖曳不受儲存階段影響（票 09）", () => {
  type DragFlow = {
    nodesDraggable?: boolean;
    nodesConnectable?: boolean;
    onNodesChange?: (changes: unknown[]) => void;
    onNodeDragStop?: (
      event: unknown,
      node: { id: string; position: { x: number; y: number } },
    ) => void;
  };

  function capturedDrag(): DragFlow {
    const flow = capturedFlow.current;
    if (flow === null) {
      throw new Error("ReactFlow props 尚未被攔截");
    }
    return flow as DragFlow;
  }

  function dragEntryTo(x: number, y: number): void {
    act(() => {
      capturedDrag().onNodesChange?.([
        { type: "position", id: "node-2", position: { x, y }, dragging: true },
      ]);
      capturedDrag().onNodeDragStop?.(null, { id: "node-2", position: { x, y } });
    });
  }

  it("儲存進行中仍可拖曳節點，放開後移動成為下一次儲存", async () => {
    const gate = deferred();
    const api = mockInspectionApi({ putDelay: gate.promise });
    const user = userEvent.setup();
    renderTab();
    await openWork(user);
    await addScenarioAndEntry(user, api);

    const textarea = screen.getByRole("textbox", { name: "操作內容" });
    await user.type(textarea, "儲存進行中");
    await user.tab();
    expect(await screen.findByText("儲存中")).toBeInTheDocument();

    // The first save is still held open; dragging must stay available.
    expect(capturedDrag().nodesDraggable).toBe(true);
    expect(capturedDrag().nodesConnectable).toBe(true);

    dragEntryTo(628, 124);
    gate.resolve();
    await waitFor(() => expect(api.putBodies).toHaveLength(2));
    const scenarios = api.putBodies[1]?.["scenarios"] as InspectionScenario[];
    const position = scenarios[0]?.nodes?.[0]?.position;
    expect(position?.x ?? 0).toBeGreaterThan(16);
    expect(position?.y ?? 0).toBeGreaterThanOrEqual(64);
  });

  it("儲存失敗後仍可拖曳節點，放開後重新排入儲存", async () => {
    let failFirst = true;
    const api = mockInspectionApi({
      onPut: () => {
        if (failFirst) {
          failFirst = false;
          return errorResponse(500, {
            code: "inspection_work_write_failed",
            message_key: "errors.inspectionWork.writeFailed",
            field_path: null,
            params: {},
            issues: [],
          });
        }
        return null;
      },
    });
    const user = userEvent.setup();
    renderTab();
    await openWork(user);
    await addScenarioAndEntry(user, api);

    const textarea = screen.getByRole("textbox", { name: "操作內容" });
    await user.type(textarea, "儲存失敗後");
    await user.tab();
    expect(await screen.findByText("儲存失敗")).toBeInTheDocument();
    expect(capturedDrag().nodesDraggable).toBe(true);
    expect(capturedDrag().nodesConnectable).toBe(true);

    dragEntryTo(628, 124);
    await waitFor(() => expect(api.putBodies).toHaveLength(2));
    const scenarios = api.putBodies[1]?.["scenarios"] as InspectionScenario[];
    expect(scenarios[0]?.nodes?.[0]?.position?.x ?? 0).toBeGreaterThan(16);
  });

  it("已完成的作業仍鎖定節點拖曳與連線", async () => {
    const api = mockInspectionApi();
    api.server.status = "completed";
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    await waitFor(() => expect(capturedDrag().nodesDraggable).toBe(false));
    expect(capturedDrag().nodesConnectable).toBe(false);
  });
});

describe("檢測作業畫布 Delete 刪除單一選取（票 12）", () => {
  function scenarioOf(
    nodes: InspectionCanvasNode[],
    connections: InspectionConnection[] = [],
  ): InspectionScenario {
    return {
      scenario_id: "scenario-1",
      name: "情境",
      excluded: false,
      nodes,
      connections,
    };
  }

  function edgeOf(connectionId: string, source: string, target: string): InspectionConnection {
    return {
      connection_id: connectionId,
      source_node_id: source,
      target_node_id: target,
      source_handle: "right",
      target_handle: "left",
    };
  }

  function nodeDeleteRequests(api: ReturnType<typeof mockInspectionApi>, nodeId: string) {
    return api.posts.filter((post) => post.method === "DELETE" && post.body["node_id"] === nodeId);
  }

  /** 節點的非輸入表面：動作列容器本身，而不是其中的按鈕。 */
  function surfaceOf(node: HTMLElement): HTMLElement {
    const actions = node.querySelector(".inspection-canvas-node__actions");
    if (!(actions instanceof HTMLElement)) {
      throw new Error("節點沒有動作列");
    }
    return actions;
  }

  /** jsdom 不模擬「按下非可聚焦表面時瀏覽器轉移焦點」，也不帶 MouseEvent.view；
      選取輔助只送出真實事件序列，不直接呼叫 frame.focus() 模擬焦點。 */
  function pointerEventWithView(type: string): MouseEvent {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0 });
    Object.defineProperty(event, "view", { value: window });
    return event;
  }

  function clickNodeSurface(surface: HTMLElement): void {
    surface.dispatchEvent(pointerEventWithView("mousedown"));
    surface.dispatchEvent(pointerEventWithView("mouseup"));
    surface.dispatchEvent(pointerEventWithView("click"));
  }

  async function selectBySurface(nodeId: string) {
    const node = nodeOf(nodeId);
    clickNodeSurface(surfaceOf(node));
    await waitFor(() => expect(node.classList).toContain("selected"));
    return node;
  }

  it("單一選取操作節點後按 Delete 刪除該節點", async () => {
    const api = mockInspectionApi();
    api.server.scenarios = [
      scenarioOf(
        [
          { node_id: "entry-1", kind: "operation", text: "" },
          { node_id: "op-2", kind: "operation", text: "" },
        ],
        [edgeOf("conn-1", "entry-1", "op-2")],
      ),
    ];
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    await selectBySurface("op-2");
    await user.keyboard("{Delete}");

    await waitFor(() => expect(nodeDeleteRequests(api, "op-2")).toHaveLength(1));
    await waitFor(() =>
      expect(document.querySelector('.react-flow__node[data-id="op-2"]')).toBeNull(),
    );
    expect(api.posts.some((post) => post.body["connection_id"] !== undefined)).toBe(false);
  });

  it("單一選取判斷節點後按 Delete 刪除該節點", async () => {
    const api = mockInspectionApi();
    api.server.scenarios = [
      scenarioOf(
        [
          { node_id: "entry-1", kind: "operation", text: "" },
          {
            node_id: "decision-1",
            kind: "decision",
            text: "",
            question: "",
            options: [
              { option_id: "opt-1", text: "" },
              { option_id: "opt-2", text: "" },
            ],
          },
        ],
        [edgeOf("conn-1", "entry-1", "decision-1")],
      ),
    ];
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    await selectBySurface("decision-1");
    await user.keyboard("{Delete}");

    await waitFor(() => expect(nodeDeleteRequests(api, "decision-1")).toHaveLength(1));
    await waitFor(() =>
      expect(document.querySelector('.react-flow__node[data-id="decision-1"]')).toBeNull(),
    );
  });

  it("單一選取結果節點後按 Delete 刪除該節點", async () => {
    const api = mockInspectionApi();
    api.server.scenarios = [
      scenarioOf([
        { node_id: "entry-1", kind: "operation", text: "" },
        { node_id: "result-1", kind: "result", text: "", result_type: "pass" },
      ]),
    ];
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    await selectBySurface("result-1");
    await user.keyboard("{Delete}");

    await waitFor(() => expect(nodeDeleteRequests(api, "result-1")).toHaveLength(1));
    await waitFor(() =>
      expect(document.querySelector('.react-flow__node[data-id="result-1"]')).toBeNull(),
    );
  });

  it("單一選取專案共用步驟後按 Delete 刪除該步驟", async () => {
    const api = mockInspectionApi();
    api.server.common_steps = [{ node_id: "step-1", kind: "operation", text: "" }];
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    await selectBySurface("step-1");
    await user.keyboard("{Delete}");

    await waitFor(() => expect(api.putBodies).toHaveLength(1));
    expect(api.putBodies[0]?.["common_steps"]).toEqual([]);
    await waitFor(() =>
      expect(document.querySelector('.react-flow__node[data-id="step-1"]')).toBeNull(),
    );
  });

  it("單一選取連線後按 Delete 刪除該連線", async () => {
    const api = mockInspectionApi();
    api.server.scenarios = [
      scenarioOf(
        [
          { node_id: "entry-1", kind: "operation", text: "" },
          { node_id: "op-2", kind: "operation", text: "" },
        ],
        [edgeOf("conn-1", "entry-1", "op-2")],
      ),
    ];
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const flow = capturedFlow.current as {
      onEdgesChange?: (changes: unknown[]) => void;
    } | null;
    act(() => {
      flow?.onEdgesChange?.([{ type: "select", id: "conn-1", selected: true }]);
    });

    await user.keyboard("{Delete}");

    await waitFor(() =>
      expect(
        api.posts.some(
          (post) => post.method === "DELETE" && post.body["connection_id"] === "conn-1",
        ),
      ).toBe(true),
    );
  });

  // 票 18：情境第一步是入口，Delete 必須在前端阻擋，不送後端、不顯示籠統驗證錯誤。
  it("選取情境第一步按 Delete 不送出刪除請求，頁首顯示入口提示", async () => {
    const api = mockInspectionApi();
    api.server.scenarios = [
      scenarioOf(
        [
          { node_id: "entry-1", kind: "operation", text: "" },
          { node_id: "op-2", kind: "operation", text: "" },
        ],
        [edgeOf("conn-1", "entry-1", "op-2")],
      ),
    ];
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    await selectBySurface("entry-1");
    await user.keyboard("{Delete}");

    const alert = await waitFor(() => {
      const element = document.querySelector(".inspection-work-header .ant-alert");
      expect(element).not.toBeNull();
      return element as HTMLElement;
    });
    expect(alert).toHaveTextContent(
      "情境的第一步是入口，不能刪除。請刪除整個情境，或調整流程後再試。",
    );
    expect(nodeDeleteRequests(api, "entry-1")).toHaveLength(0);
    expect(api.posts).toHaveLength(0);
    expect(api.putBodies).toHaveLength(0);
    expect(document.querySelector('.react-flow__node[data-id="entry-1"]')).not.toBeNull();
    expect(screen.queryByText("檢測作業資料不正確，請修正後再儲存")).toBeNull();
  });

  it("多選包含情境第一步時跳過入口，其他節點仍刪除並計入略過提示", async () => {
    const api = mockInspectionApi();
    api.server.scenarios = [
      scenarioOf(
        [
          { node_id: "entry-1", kind: "operation", text: "" },
          { node_id: "op-2", kind: "operation", text: "" },
        ],
        [edgeOf("conn-1", "entry-1", "op-2")],
      ),
    ];
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const flow = capturedFlow.current as {
      onNodesChange?: (changes: unknown[]) => void;
    } | null;
    act(() => {
      flow?.onNodesChange?.([
        { type: "select", id: "entry-1", selected: true },
        { type: "select", id: "op-2", selected: true },
      ]);
    });
    await waitFor(() =>
      expect(document.querySelectorAll(".react-flow__node.selected")).toHaveLength(2),
    );

    await user.keyboard("{Delete}");

    await waitFor(() => expect(api.putBodies).toHaveLength(1));
    expect(api.posts).toHaveLength(0);
    const saved = api.putBodies[0]?.["scenarios"] as InspectionScenario[];
    expect(saved[0]?.nodes?.map((node) => node.node_id)).toEqual(["entry-1"]);
    expect(document.querySelector('.react-flow__node[data-id="entry-1"]')).not.toBeNull();
    expect(document.querySelector('.react-flow__node[data-id="op-2"]')).toBeNull();
    expect(
      await screen.findByText("已略過 1 個不可刪除的項目，其他選取內容已刪除。"),
    ).toBeInTheDocument();
  });

  it("文字輸入欄取得焦點時 Delete 只編輯文字，不刪除節點", async () => {
    const api = mockInspectionApi();
    api.server.scenarios = [
      scenarioOf([
        { node_id: "entry-1", kind: "operation", text: "" },
        { node_id: "op-2", kind: "operation", text: "" },
      ]),
    ];
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const textarea = within(nodeOf("op-2")).getByRole("textbox", { name: "操作內容" });
    textarea.focus();
    await user.type(textarea, "abc");
    await user.keyboard("{Control>}a{/Control}{Delete}");

    expect(textarea.textContent).toBe("");
    expect(nodeDeleteRequests(api, "op-2")).toHaveLength(0);
    expect(document.querySelector('.react-flow__node[data-id="op-2"]')).not.toBeNull();
  });

  it("點擊節點的非輸入表面後焦點離開輸入欄，Delete 刪除該節點", async () => {
    const api = mockInspectionApi();
    api.server.common_steps = [{ node_id: "step-1", kind: "operation", text: "" }];
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const node = nodeOf("step-1");
    const textarea = within(node).getByRole("textbox", { name: "操作內容" }) as HTMLTextAreaElement;
    await user.click(textarea);
    expect(document.activeElement).toBe(textarea);

    // 真實使用者點擊節點標籤（非輸入表面）；不呼叫 frame.focus() 代為移動焦點。
    const label = node.querySelector<HTMLElement>(".inspection-canvas-node__label");
    if (label === null) {
      throw new Error("節點沒有標籤表面");
    }
    await user.click(label);
    expect(document.activeElement).not.toBe(textarea);
    await waitFor(() => expect(node.classList).toContain("selected"));

    await user.keyboard("{Delete}");
    await waitFor(() => expect(api.putBodies).toHaveLength(1));
    expect(api.putBodies[0]?.["common_steps"]).toEqual([]);
    await waitFor(() =>
      expect(document.querySelector('.react-flow__node[data-id="step-1"]')).toBeNull(),
    );
  });

  it("已關閉但仍在 DOM 的對話框不會讓 Delete 失效", async () => {
    const api = mockInspectionApi();
    api.server.common_steps = [{ node_id: "step-1", kind: "operation", text: "" }];
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    // 正式瀏覽器實測：Ant Design 關閉 Modal 後留下 display:none 的
    // .ant-modal-wrap 與其中的 .ant-modal。jsdom 不會跑完離場動畫，因此在
    // 這裡直接建立同一個已關閉狀態，驗證隱藏的對話框不接管 Delete。
    const closedDialog = document.createElement("div");
    closedDialog.className = "ant-modal-root";
    closedDialog.innerHTML =
      '<div class="ant-modal-wrap" style="display: none;">' +
      '<div class="ant-modal" style="display: none;"></div>' +
      "</div>";
    document.body.appendChild(closedDialog);
    try {
      await selectBySurface("step-1");
      await user.keyboard("{Delete}");

      await waitFor(() => expect(api.putBodies).toHaveLength(1));
      expect(api.putBodies[0]?.["common_steps"]).toEqual([]);
    } finally {
      closedDialog.remove();
    }
  });

  it("多選節點後按 Delete 一次刪除全部，只送出一次儲存且一次復原全部還原", async () => {
    const api = mockInspectionApi();
    api.server.scenarios = [
      scenarioOf(
        [
          { node_id: "entry-1", kind: "operation", text: "" },
          { node_id: "op-2", kind: "operation", text: "" },
          { node_id: "op-3", kind: "operation", text: "" },
        ],
        [edgeOf("conn-1", "entry-1", "op-2"), edgeOf("conn-2", "op-2", "op-3")],
      ),
    ];
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const flow = capturedFlow.current as {
      onNodesChange?: (changes: unknown[]) => void;
    } | null;
    act(() => {
      flow?.onNodesChange?.([
        { type: "select", id: "op-2", selected: true },
        { type: "select", id: "op-3", selected: true },
      ]);
    });
    await waitFor(() =>
      expect(document.querySelectorAll(".react-flow__node.selected")).toHaveLength(2),
    );

    await user.keyboard("{Delete}");

    await waitFor(() => expect(api.putBodies).toHaveLength(1));
    expect(api.posts).toHaveLength(0);
    const saved = api.putBodies[0]?.["scenarios"] as InspectionScenario[];
    expect(saved[0]?.nodes?.map((node) => node.node_id)).toEqual(["entry-1"]);
    expect(saved[0]?.connections ?? []).toHaveLength(0);
    await waitFor(() => {
      expect(document.querySelector('.react-flow__node[data-id="op-2"]')).toBeNull();
      expect(document.querySelector('.react-flow__node[data-id="op-3"]')).toBeNull();
    });
    expect(document.querySelectorAll(".react-flow__node.selected")).toHaveLength(0);

    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });

    await waitFor(() => expect(api.putBodies).toHaveLength(2), { timeout: 3000 });
    const restored = api.putBodies[1]?.["scenarios"] as InspectionScenario[];
    expect(restored[0]?.nodes?.map((node) => node.node_id)).toEqual(["entry-1", "op-2", "op-3"]);
    expect(restored[0]?.connections ?? []).toHaveLength(2);
  });

  it("多選節點與連線時一次刪除混合選取的所有可刪項目", async () => {
    const api = mockInspectionApi();
    api.server.scenarios = [
      scenarioOf(
        [
          { node_id: "entry-1", kind: "operation", text: "" },
          { node_id: "op-2", kind: "operation", text: "" },
          { node_id: "op-3", kind: "operation", text: "" },
        ],
        [edgeOf("conn-1", "entry-1", "op-2"), edgeOf("conn-2", "op-2", "op-3")],
      ),
    ];
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const flow = capturedFlow.current as {
      onNodesChange?: (changes: unknown[]) => void;
      onEdgesChange?: (changes: unknown[]) => void;
    } | null;
    act(() => {
      flow?.onNodesChange?.([{ type: "select", id: "op-3", selected: true }]);
      flow?.onEdgesChange?.([{ type: "select", id: "conn-1", selected: true }]);
    });
    await waitFor(() =>
      expect(document.querySelector('.react-flow__node[data-id="op-3"]')).toHaveClass("selected"),
    );

    await user.keyboard("{Delete}");

    await waitFor(() => expect(api.putBodies).toHaveLength(1));
    expect(api.posts).toHaveLength(0);
    const saved = api.putBodies[0]?.["scenarios"] as InspectionScenario[];
    expect(saved[0]?.nodes?.map((node) => node.node_id)).toEqual(["entry-1", "op-2"]);
    expect(saved[0]?.connections ?? []).toHaveLength(0);
    await waitFor(() => {
      expect(document.querySelector('.react-flow__node[data-id="op-3"]')).toBeNull();
      expect(document.querySelector('.react-flow__edge[data-id="conn-1"]')).toBeNull();
    });
    expect(document.querySelectorAll(".react-flow__node.selected")).toHaveLength(0);
  });

  it("多選包含不可刪除的新增入口時跳過該項，其他節點仍刪除並顯示提示", async () => {
    const api = mockInspectionApi();
    api.server.common_steps = [];
    api.server.scenarios = [
      scenarioOf([
        { node_id: "entry-1", kind: "operation", text: "" },
        { node_id: "op-2", kind: "operation", text: "" },
      ]),
    ];
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const flow = capturedFlow.current as {
      onNodesChange?: (changes: unknown[]) => void;
    } | null;
    act(() => {
      flow?.onNodesChange?.([
        { type: "select", id: "op-2", selected: true },
        { type: "select", id: "system-add-common-step", selected: true },
      ]);
    });
    await waitFor(() =>
      expect(document.querySelector('.react-flow__node[data-id="op-2"]')).toHaveClass("selected"),
    );

    await user.keyboard("{Delete}");

    await waitFor(() => expect(api.putBodies).toHaveLength(1));
    expect(api.posts).toHaveLength(0);
    const saved = api.putBodies[0]?.["scenarios"] as InspectionScenario[];
    expect(saved[0]?.nodes?.map((node) => node.node_id)).toEqual(["entry-1"]);
    await waitFor(() =>
      expect(document.querySelector('.react-flow__node[data-id="op-2"]')).toBeNull(),
    );
    expect(
      document.querySelector('.react-flow__node[data-id="system-add-common-step"]'),
    ).not.toBeNull();
    expect(
      await screen.findByText("已略過 1 個不可刪除的項目，其他選取內容已刪除。"),
    ).toBeInTheDocument();
  });

  it("刪除連線後再選取節點，Delete 仍只刪除該節點", async () => {
    const api = mockInspectionApi();
    api.server.scenarios = [
      scenarioOf(
        [
          { node_id: "entry-1", kind: "operation", text: "" },
          { node_id: "op-2", kind: "operation", text: "" },
        ],
        [edgeOf("conn-1", "entry-1", "op-2")],
      ),
    ];
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const flow = capturedFlow.current as {
      onEdgesChange?: (changes: unknown[]) => void;
    } | null;
    act(() => {
      flow?.onEdgesChange?.([{ type: "select", id: "conn-1", selected: true }]);
    });
    await user.keyboard("{Delete}");
    await waitFor(() =>
      expect(
        api.posts.some(
          (post) => post.method === "DELETE" && post.body["connection_id"] === "conn-1",
        ),
      ).toBe(true),
    );

    await selectBySurface("op-2");
    await user.keyboard("{Delete}");
    await waitFor(() => expect(nodeDeleteRequests(api, "op-2")).toHaveLength(1));
  });

  it("Delete 刪除以單一復原命令記錄，Ctrl+Z 還原節點", async () => {
    const api = mockInspectionApi();
    api.server.scenarios = [
      scenarioOf([
        { node_id: "entry-1", kind: "operation", text: "" },
        { node_id: "op-2", kind: "operation", text: "" },
      ]),
    ];
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    await selectBySurface("op-2");
    await user.keyboard("{Delete}");
    await waitFor(() => expect(nodeDeleteRequests(api, "op-2")).toHaveLength(1));
    await waitFor(() =>
      expect(document.querySelector('.react-flow__node[data-id="op-2"]')).toBeNull(),
    );

    // 刪除後節點外框已移除，jsdom 不會把焦點交還 body；直接對 document 送出
    // Ctrl+Z，瀏覽器層級的真實鍵盤流程由 e2e 覆蓋。
    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });

    await waitFor(() => expect(api.putBodies).toHaveLength(1), { timeout: 3000 });
    const restored = api.putBodies[0]?.["scenarios"] as InspectionScenario[] | undefined;
    expect(restored?.[0]?.nodes?.map((node) => node.node_id)).toContain("op-2");
    await waitFor(() =>
      expect(document.querySelector('.react-flow__node[data-id="op-2"]')).not.toBeNull(),
    );
  });

  // 這個案例排在最後：Modal.confirm 在 jsdom 不會跑完關閉動畫，對話框會留在
  // DOM，直到檔案結束都不再影響其他案例。
  it("刪除確認對話框開啟時，Delete 不再觸發第二次刪除", async () => {
    const api = mockInspectionApi();
    api.server.scenarios = [
      scenarioOf([
        { node_id: "entry-1", kind: "operation", text: "" },
        { node_id: "op-2", kind: "operation", text: "查驗步驟" },
      ]),
    ];
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    await selectBySurface("op-2");
    await user.keyboard("{Delete}");
    expect(
      (await screen.findAllByText("此節點已填寫文字，刪除後將一併移除。")).length,
    ).toBeGreaterThan(0);

    await user.keyboard("{Delete}");
    expect(nodeDeleteRequests(api, "op-2")).toHaveLength(0);

    const confirmButtons = screen.getAllByRole("button", { name: "確認刪除" });
    await user.click(confirmButtons[confirmButtons.length - 1] as HTMLElement);
    await waitFor(() => expect(nodeDeleteRequests(api, "op-2")).toHaveLength(1));
  });
});
