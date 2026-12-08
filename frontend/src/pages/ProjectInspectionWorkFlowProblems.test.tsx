import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import "../i18n";
import type { InspectionScenario } from "../api/inspectionWork";
import { ProjectInspectionWorkTab } from "./ProjectInspectionWorkTab";

// React Flow rendering makes these interaction tests heavier than average, and
// the shared machine load pushes the default 5s limit into flake territory.
vi.setConfig({ testTimeout: 15000 });

const capturedFlow = vi.hoisted(() => ({
  current: null as Record<string, unknown> | null,
}));

const fitViewSpy = vi.hoisted(() => vi.fn());

vi.mock("@xyflow/react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@xyflow/react")>();
  const React = await import("react");
  return {
    ...actual,
    // jsdom cannot measure handle bounds, so React Flow never mounts edges;
    // render our edge components directly with dummy geometry instead.
    EdgeLabelRenderer: ({ children }: { children?: React.ReactNode }) =>
      React.createElement(React.Fragment, null, children),
    ReactFlow: (props: Record<string, unknown>) => {
      capturedFlow.current = props;
      const edgeTypes = (props.edgeTypes ?? {}) as Record<string, React.ComponentType<never>>;
      const edges = (props.edges ?? []) as Record<string, unknown>[];
      return React.createElement(
        React.Fragment,
        null,
        React.createElement(actual.ReactFlow as never, props as never),
        edges.map((edge) => {
          const EdgeComponent = edgeTypes[String(edge["type"])];
          if (EdgeComponent === undefined) {
            return null;
          }
          return React.createElement(EdgeComponent, {
            id: edge["id"],
            sourceX: 0,
            sourceY: 0,
            targetX: 120,
            targetY: 60,
            sourcePosition: "right",
            targetPosition: "left",
            selected: edge["selected"] ?? false,
            markerEnd: edge["markerEnd"],
            data: edge["data"],
            key: String(edge["id"]),
          } as never);
        }),
      );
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
  common_steps: unknown[];
  scenarios: InspectionScenario[];
};

function mockInspectionApi() {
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
    scenarios: [],
  };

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
      if (Number(body["expected_revision"]) !== server.revision) {
        return jsonResponse({
          code: "inspection_work_revision_conflict",
          message_key: "errors.inspectionWork.revisionConflict",
          field_path: null,
          params: { expected: "0", actual: "0" },
          issues: [],
        });
      }
      server.revision += 1;
      if (Array.isArray(body["common_steps"])) {
        server.common_steps = body["common_steps"];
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

  return { server };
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

function flowNodeProps(nodeId: string): { selected?: boolean } | undefined {
  const nodes = capturedFlow.current?.nodes as { id: string; selected?: boolean }[] | undefined;
  return nodes?.find((node) => node.id === nodeId);
}

function flowEdgeProps(
  edgeId: string,
): { className?: string; selected?: boolean; data?: Record<string, unknown> } | undefined {
  const edges = capturedFlow.current?.edges as
    | { id: string; className?: string; selected?: boolean; data?: Record<string, unknown> }[]
    | undefined;
  return edges?.find((edge) => edge.id === edgeId);
}

/** One scenario whose blank entry is the only flow problem. */
function blankEntryScenarios(): InspectionScenario[] {
  return [
    {
      scenario_id: "scenario-1",
      name: "USB 情境",
      excluded: false,
      nodes: [
        { node_id: "entry-1", kind: "operation", text: "" },
        { node_id: "result-1", kind: "result", text: "通過", result_type: "pass" },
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
      answers: {},
    },
  ];
}

/** A cross-scenario connection: the one flow problem of this structure. */
function crossScenarioScenarios(): InspectionScenario[] {
  return [
    {
      scenario_id: "scenario-1",
      name: "甲情境",
      excluded: false,
      nodes: [
        { node_id: "entry-1", kind: "operation", text: "查驗甲" },
        {
          node_id: "decision-1",
          kind: "decision",
          text: "",
          question: "哪個模式",
          options: [
            { option_id: "opt-a", text: "模式一" },
            { option_id: "opt-b", text: "模式二" },
          ],
        },
        { node_id: "result-1", kind: "result", text: "通過", result_type: "pass" },
      ],
      connections: [
        {
          connection_id: "conn-entry",
          source_node_id: "entry-1",
          target_node_id: "decision-1",
          source_handle: "right",
          target_handle: "left",
        },
        {
          connection_id: "conn-pass",
          source_node_id: "decision-1",
          target_node_id: "result-1",
          source_handle: "right",
          target_handle: "left",
          source_option_id: "opt-a",
        },
        {
          connection_id: "conn-cross",
          source_node_id: "decision-1",
          target_node_id: "entry-2",
          source_handle: "right",
          target_handle: "left",
          source_option_id: "opt-b",
        },
      ],
      answers: {},
    },
    {
      scenario_id: "scenario-2",
      name: "乙情境",
      excluded: false,
      nodes: [
        { node_id: "entry-2", kind: "operation", text: "查驗乙" },
        { node_id: "result-2", kind: "result", text: "通過", result_type: "pass" },
      ],
      connections: [
        {
          connection_id: "conn-2",
          source_node_id: "entry-2",
          target_node_id: "result-2",
          source_handle: "right",
          target_handle: "left",
        },
      ],
      answers: {},
    },
  ];
}

afterEach(() => {
  vi.restoreAllMocks();
  capturedFlow.current = null;
  fitViewSpy.mockClear();
});

describe("作業問題數量與清單", () => {
  it("工具列持續顯示問題數量，修改失焦後更新但不自動展開清單", async () => {
    const api = mockInspectionApi();
    api.server.scenarios = blankEntryScenarios();
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const countButton = await screen.findByRole("button", { name: "作業問題 1" });
    expect(countButton).toHaveAttribute("aria-expanded", "false");
    expect(countButton).toHaveAttribute("aria-haspopup", "dialog");
    // The popover stays closed; the problem is only marked on the node itself.
    expect(screen.queryByRole("dialog", { name: "檢測作業問題" })).not.toBeInTheDocument();
    expect(
      screen.queryByRole("complementary", { name: "素材與作業面板" })?.textContent,
    ).not.toContain("作業問題");

    // Node text stays local while typing (ticket 28); the blur commit is what
    // updates the count, and still without opening the popover.
    const entry = within(nodeOf("entry-1")).getByLabelText("操作內容");
    await user.type(entry, "查驗文件");
    await user.tab();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "作業問題 0" })).toBeInTheDocument(),
    );
    expect(screen.queryByRole("dialog", { name: "檢測作業問題" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "作業問題 0" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  });

  it("點擊問題數量後在工具列浮層展開並列出可讀原因", async () => {
    const api = mockInspectionApi();
    api.server.scenarios = blankEntryScenarios();
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const countButton = await screen.findByRole("button", { name: "作業問題 1" });
    await user.click(countButton);

    const list = await screen.findByRole("dialog", { name: "檢測作業問題" });
    expect(countButton).toHaveAttribute("aria-expanded", "true");
    expect(within(list).getByText("操作內容尚未填寫")).toBeInTheDocument();
    expect(within(list).getByText("USB 情境")).toBeInTheDocument();
    const toolbar = screen.getByRole("toolbar", { name: "畫布工具列" });
    expect(toolbar.contains(list)).toBe(true);
    expect(list.closest(".material-panel")).toBeNull();

    // A blur commit updates the count; reopening shows the new state (node
    // text stays local while typing, ticket 28).
    await user.click(countButton);
    await waitFor(() => expect(countButton).toHaveAttribute("aria-expanded", "false"));
    const entry = within(nodeOf("entry-1")).getByLabelText("操作內容");
    await user.type(entry, "查驗文件");
    await user.tab();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "作業問題 0" })).toBeInTheDocument(),
    );
    await user.click(screen.getByRole("button", { name: "作業問題 0" }));
    const emptyList = await screen.findByRole("dialog", { name: "檢測作業問題" });
    expect(within(emptyList).getByText("目前沒有檢測作業問題")).toBeInTheDocument();
  });

  it("再次點擊、Esc 與點擊外部都會收起浮層", async () => {
    const api = mockInspectionApi();
    api.server.scenarios = blankEntryScenarios();
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const countButton = await screen.findByRole("button", { name: "作業問題 1" });
    await user.click(countButton);
    await screen.findByRole("dialog", { name: "檢測作業問題" });
    await user.click(countButton);
    await waitFor(() => expect(countButton).toHaveAttribute("aria-expanded", "false"));

    await user.click(countButton);
    await screen.findByRole("dialog", { name: "檢測作業問題" });
    await user.keyboard("{Escape}");
    await waitFor(() => expect(countButton).toHaveAttribute("aria-expanded", "false"));

    await user.click(countButton);
    await screen.findByRole("dialog", { name: "檢測作業問題" });
    const pane = document.querySelector(".react-flow__pane");
    expect(pane).not.toBeNull();
    await user.click(pane as Element);
    await waitFor(() => expect(countButton).toHaveAttribute("aria-expanded", "false"));
    expect(countButton).toHaveAttribute("aria-expanded", "false");
  });

  it("清單過長時在浮層內捲動，高度不超過畫布六成", async () => {
    const api = mockInspectionApi();
    api.server.scenarios = blankEntryScenarios();
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    // jsdom has no layout: give the canvas an explicit height so the toolbar
    // clamp has something real to measure.
    const canvas = document.querySelector(".inspection-work-canvas");
    expect(canvas).not.toBeNull();
    Object.defineProperty(canvas, "clientHeight", { configurable: true, value: 500 });

    await user.click(await screen.findByRole("button", { name: "作業問題 1" }));
    const list = await screen.findByRole("dialog", { name: "檢測作業問題" });
    const items = list.querySelector("ul");
    expect(items).not.toBeNull();
    await waitFor(() => expect(items).toHaveStyle({ maxHeight: "300px" }));
    expect(items?.className).toContain("inspection-flow-problems__list");
  });

  it("點擊問題項目後平移縮放、選取相關節點並收起浮層", async () => {
    const api = mockInspectionApi();
    api.server.scenarios = blankEntryScenarios();
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const countButton = await screen.findByRole("button", { name: "作業問題 1" });
    await user.click(countButton);
    const list = await screen.findByRole("dialog", { name: "檢測作業問題" });
    await user.click(within(list).getByRole("button", { name: /操作內容尚未填寫/ }));

    await waitFor(() => expect(flowNodeProps("entry-1")?.selected).toBe(true));
    expect(fitViewSpy).toHaveBeenCalledWith(
      expect.objectContaining({ nodes: [{ id: "entry-1" }] }),
    );
    await waitFor(() => expect(countButton).toHaveAttribute("aria-expanded", "false"));
  });

  it("連線問題定位時同時看到來源與目標兩端並選取連線", async () => {
    const api = mockInspectionApi();
    api.server.scenarios = crossScenarioScenarios();
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    await user.click(await screen.findByRole("button", { name: "作業問題 1" }));
    const list = await screen.findByRole("dialog", { name: "檢測作業問題" });
    await user.click(
      within(list).getByRole("button", { name: /連線的來源與目標必須屬於同一情境/ }),
    );

    await waitFor(() => expect(flowEdgeProps("conn-cross")?.selected).toBe(true));
    expect(fitViewSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        nodes: expect.arrayContaining([{ id: "decision-1" }, { id: "entry-2" }]),
      }),
    );
    expect(flowNodeProps("entry-1")?.selected ?? false).toBe(false);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "作業問題 1" })).toHaveAttribute(
        "aria-expanded",
        "false",
      ),
    );
  });

  it("問題節點顯示紅色外框與錯誤文字，問題連線顯示紅色虛線與文字標記", async () => {
    const api = mockInspectionApi();
    api.server.scenarios = blankEntryScenarios();
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const entry = await waitFor(() => nodeOf("entry-1"));
    expect(within(entry).getByText("操作內容尚未填寫")).toBeInTheDocument();
    expect(entry.querySelector(".inspection-canvas-node--error")).not.toBeNull();
    expect(screen.getByRole("button", { name: "作業問題 1" })).toBeInTheDocument();
  });

  it("問題連線以紅色虛線與文字標記表示，不只用顏色", async () => {
    const api = mockInspectionApi();
    api.server.scenarios = crossScenarioScenarios();
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    await screen.findByRole("button", { name: "作業問題 1" });
    expect(flowEdgeProps("conn-cross")?.className).toContain("inspection-path--error");
    expect(flowEdgeProps("conn-cross")?.data).toMatchObject({ hasProblem: true });
    // The badge carries readable text, so the mark is never colour-only.
    expect(screen.getByText("問題")).toBeInTheDocument();
    // Healthy edges stay untouched.
    expect(flowEdgeProps("conn-2")?.className).not.toContain("inspection-path--error");
    expect(flowEdgeProps("conn-2")?.data).toMatchObject({ hasProblem: false });
  });
});
