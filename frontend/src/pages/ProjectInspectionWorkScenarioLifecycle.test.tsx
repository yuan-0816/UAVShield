import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import "../i18n";
import type { InspectionCanvasNode, InspectionScenario } from "../api/inspectionWork";
import { ProjectInspectionWorkTab } from "./ProjectInspectionWorkTab";

// React Flow rendering makes these interaction tests heavier than average, and
// the shared machine load pushes the default 5s limit into flake territory.
vi.setConfig({ testTimeout: 15000 });

// jsdom cannot reproduce pointer geometry, so tests read the node order from the
// captured React Flow props; everything below them is our code.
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

type RecordedCall = { path: string; body: Record<string, unknown>; method: string };

function buildImpact(scenario: InspectionScenario): Record<string, unknown> {
  const nodes = scenario.nodes ?? [];
  const connections = scenario.connections ?? [];
  return {
    scenario_id: scenario.scenario_id,
    name: scenario.name,
    node_count: nodes.length,
    connection_count: connections.length,
    field_value_count: 0,
    answer_count: 0,
    result_count: nodes.filter((node) => node.kind === "result").length,
    figure_group_count: 0,
    material_usages: [],
    empty: nodes.length === 0 && connections.length === 0,
  };
}

function applyOrder(server: ServerWork, body: Record<string, unknown>): void {
  const ids = (body["scenario_ids"] ?? []) as string[];
  const byId = new Map(server.scenarios.map((scenario) => [scenario.scenario_id, scenario]));
  let cursor = 0;
  server.scenarios = server.scenarios.map((scenario) => {
    if (scenario.excluded === true) {
      return scenario;
    }
    const next = byId.get(ids[cursor] ?? "");
    cursor += 1;
    return next ?? scenario;
  });
}

function mockLifecycleApi(options: { status?: string } = {}) {
  const server: ServerWork = {
    project_id: "project-1",
    chapter_id: "6",
    test_item_id: "6.1.1",
    target: "UAV",
    work_id: "work-1",
    status: options.status ?? "not_started",
    revision: 0,
    note: "",
    common_steps: [],
    scenarios: [],
  };
  const calls: RecordedCall[] = [];
  const puts: Record<string, unknown>[] = [];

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
    if (url.includes("/inspection-work/scenario-delete-impact")) {
      const query = new URLSearchParams(url.split("?")[1] ?? "");
      const scenarioId = query.get("scenario_id") ?? "";
      const scenario = server.scenarios.find((entry) => entry.scenario_id === scenarioId);
      if (scenario === undefined) {
        return errorResponse(404, {
          code: "inspection_work_not_found",
          message_key: "errors.inspectionWork.notFound",
          field_path: null,
          params: {},
          issues: [],
        });
      }
      return jsonResponse(buildImpact(scenario));
    }
    if (method === "POST") {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      calls.push({ path: url, body, method });
      const scenarioId = String(body["scenario_id"] ?? "");
      const scenario = server.scenarios.find((entry) => entry.scenario_id === scenarioId);
      if (url.includes("/inspection-work/scenario-order")) {
        applyOrder(server, body);
        server.revision += 1;
        return jsonResponse({ ...server });
      }
      if (url.includes("/inspection-work/scenario-delete")) {
        if (scenario === undefined) {
          return errorResponse(404, {
            code: "inspection_work_not_found",
            message_key: "errors.inspectionWork.notFound",
            field_path: null,
            params: {},
            issues: [],
          });
        }
        const impact = buildImpact(scenario);
        if (impact["empty"] !== true && body["confirm"] !== true) {
          return errorResponse(422, {
            code: "scenario_delete_confirm_required",
            message_key: "errors.inspectionWork.scenarioDeleteConfirmRequired",
            field_path: "confirm",
            params: {},
            issues: [],
          });
        }
        server.scenarios = server.scenarios.filter((entry) => entry !== scenario);
        server.revision += 1;
        return jsonResponse({ ...server });
      }
      if (scenario !== undefined) {
        server.revision += 1;
        if (url.includes("/inspection-work/scenario-exclude")) {
          server.scenarios = server.scenarios.map((entry) =>
            entry.scenario_id === scenarioId ? { ...entry, excluded: true } : entry,
          );
        } else if (url.includes("/inspection-work/scenario-restore")) {
          server.scenarios = server.scenarios.map((entry) =>
            entry.scenario_id === scenarioId ? { ...entry, excluded: false } : entry,
          );
        }
        return jsonResponse({ ...server });
      }
      server.revision += 1;
      return jsonResponse({ ...server });
    }
    if (method === "PUT") {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      puts.push(body);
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

  return { server, calls, puts };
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

function scenarioWithEntry(scenarioId: string, name: string): InspectionScenario {
  const entry: InspectionCanvasNode = {
    node_id: `entry-${scenarioId}`,
    kind: "operation",
    text: "",
  };
  return {
    scenario_id: scenarioId,
    name,
    excluded: false,
    nodes: [entry],
    connections: [],
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("情境生命週期", () => {
  it("情境更多選單可把情境移出本次檢測", async () => {
    const api = mockLifecycleApi();
    api.server.scenarios = [
      scenarioWithEntry("scenario-1", "USB-A"),
      {
        scenario_id: "scenario-2",
        name: "SD 卡",
        excluded: false,
        nodes: [],
        connections: [],
      },
    ];
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const frame = await waitFor(() => frameOf("scenario-1"));
    await user.click(within(frame).getByRole("button", { name: "情境更多操作" }));
    await user.click(await screen.findByText("移出本次檢測"));

    await waitFor(() =>
      expect(
        api.calls.some(
          (call) =>
            call.path.includes("scenario-exclude") && call.body["scenario_id"] === "scenario-1",
        ),
      ).toBe(true),
    );
    await waitFor(() =>
      expect(document.querySelector('.react-flow__node[data-id="scenario-1"]')).toBeNull(),
    );
    expect(api.server.scenarios[0]?.excluded).toBe(true);
    expect(document.querySelector('.react-flow__node[data-id="scenario-2"]')).not.toBeNull();
  });

  it("已移出情境不上畫布，工具列入口可查看並恢復完整資料", async () => {
    const api = mockLifecycleApi();
    api.server.scenarios = [
      scenarioWithEntry("scenario-1", "USB-A"),
      { ...scenarioWithEntry("scenario-2", "SD 卡"), excluded: true },
    ];
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    expect(await waitFor(() => frameOf("scenario-1"))).toBeInTheDocument();
    expect(document.querySelector('.react-flow__node[data-id="scenario-2"]')).toBeNull();

    await user.click(screen.getByRole("button", { name: "已移除情境" }));
    expect(await screen.findByText("SD 卡")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "恢復" }));

    await waitFor(() =>
      expect(
        api.calls.some(
          (call) =>
            call.path.includes("scenario-restore") && call.body["scenario_id"] === "scenario-2",
        ),
      ).toBe(true),
    );
    await waitFor(() =>
      expect(document.querySelector('.react-flow__node[data-id="scenario-2"]')).not.toBeNull(),
    );
    expect(api.server.scenarios[1]?.excluded).toBe(false);
  });

  it("沒有已移出情境時入口顯示空清單", async () => {
    mockLifecycleApi();
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    await user.click(await screen.findByRole("button", { name: "已移除情境" }));
    expect(await screen.findByText("目前沒有已移除的情境")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "恢復" })).toBeNull();
  });

  it("含資料情境永久刪除前列出受影響資料並要求確認", async () => {
    const api = mockLifecycleApi();
    api.server.scenarios = [scenarioWithEntry("scenario-1", "USB-A")];
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const frame = await waitFor(() => frameOf("scenario-1"));
    await user.click(within(frame).getByRole("button", { name: "情境更多操作" }));
    await user.click(await screen.findByText("永久刪除"));

    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText(/USB-A/)).toBeInTheDocument();
    expect(screen.getByText("節點 1")).toBeInTheDocument();
    expect(screen.getByText("結果節點 0")).toBeInTheDocument();
    expect(screen.getByText("連線 0")).toBeInTheDocument();
    expect(screen.getByText("欄位值 0")).toBeInTheDocument();
    expect(screen.getByText("判斷答案 0")).toBeInTheDocument();
    expect(screen.getByText("報告圖組 0")).toBeInTheDocument();
    expect(screen.getByText("素材引用 0")).toBeInTheDocument();
    expect(
      screen.getByText("只解除素材使用關聯；照片、截圖與 Raw data 原檔不會被刪除或移入回收區。"),
    ).toBeInTheDocument();
    expect(
      api.calls.filter((call) => call.path.includes("scenario-delete") && call.method === "POST"),
    ).toHaveLength(0);

    await user.click(screen.getByRole("button", { name: "確認永久刪除" }));
    await waitFor(() =>
      expect(
        api.calls.some(
          (call) =>
            call.path.includes("/inspection-work/scenario-delete") &&
            call.method === "POST" &&
            call.body["confirm"] === true &&
            call.body["scenario_id"] === "scenario-1",
        ),
      ).toBe(true),
    );
    await waitFor(() =>
      expect(document.querySelector('.react-flow__node[data-id="scenario-1"]')).toBeNull(),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("完全空白情境直接送出刪除且不開影響清單", async () => {
    const api = mockLifecycleApi();
    api.server.scenarios = [
      { scenario_id: "scenario-1", name: "空白情境", excluded: false, nodes: [], connections: [] },
      scenarioWithEntry("scenario-2", "SD 卡"),
    ];
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const frame = await waitFor(() => frameOf("scenario-1"));
    await user.click(within(frame).getByRole("button", { name: "情境更多操作" }));
    await user.click(await screen.findByText("永久刪除"));

    await waitFor(() =>
      expect(
        api.calls.some(
          (call) =>
            call.path.includes("/inspection-work/scenario-delete") &&
            call.method === "POST" &&
            call.body["confirm"] === false &&
            call.body["scenario_id"] === "scenario-1",
        ),
      ).toBe(true),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() =>
      expect(document.querySelector('.react-flow__node[data-id="scenario-1"]')).toBeNull(),
    );
  });

  it("已完成作業停用情境生命週期入口", async () => {
    const api = mockLifecycleApi({ status: "completed" });
    api.server.scenarios = [
      scenarioWithEntry("scenario-1", "USB-A"),
      { ...scenarioWithEntry("scenario-2", "SD 卡"), excluded: true },
    ];
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const frame = await waitFor(() => frameOf("scenario-1"));
    expect(within(frame).getByRole("button", { name: "情境更多操作" })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "已移除情境" }));
    expect(await screen.findByRole("button", { name: "恢復" })).toBeDisabled();
  });

  it("情境上下移按鈕調整順序、首尾停用且只送出一次排序命令", async () => {
    const api = mockLifecycleApi();
    api.server.scenarios = [
      scenarioWithEntry("scenario-1", "USB-A"),
      scenarioWithEntry("scenario-2", "SD 卡"),
    ];
    const user = userEvent.setup();
    renderTab();
    await openWork(user);
    const first = await waitFor(() => frameOf("scenario-1"));
    const second = await waitFor(() => frameOf("scenario-2"));
    const putsBefore = api.puts.length;
    const orderCalls = (): number =>
      api.calls.filter((call) => call.path.includes("/inspection-work/scenario-order")).length;

    // 票 14：第一個情境停用上移、最後一個停用下移。
    const firstUp = within(first).getByRole("button", { name: "上移情境" });
    const firstDown = within(first).getByRole("button", { name: "下移情境" });
    const secondUp = within(second).getByRole("button", { name: "上移情境" });
    const secondDown = within(second).getByRole("button", { name: "下移情境" });
    expect(firstUp).toBeDisabled();
    expect(firstDown).toBeEnabled();
    expect(secondUp).toBeEnabled();
    expect(secondDown).toBeDisabled();
    // 停用按鈕無法接收焦點，因此保留原生 title 作為提示備援；不另外加 tabindex。
    for (const [button, label] of [
      [firstUp, "上移情境"],
      [firstDown, "下移情境"],
      [secondUp, "上移情境"],
      [secondDown, "下移情境"],
    ] as const) {
      expect(button).toHaveAttribute("title", label);
      expect(button).not.toHaveAttribute("tabindex", "0");
    }
    // 標題列不再有拖曳握把。
    expect(first.querySelector(".inspection-canvas-scenario__drag")).toBeNull();
    expect(first.querySelector(".inspection-canvas-scenario__grip")).toBeNull();

    await user.click(within(second).getByRole("button", { name: "上移情境" }));

    await waitFor(() => expect(orderCalls()).toBe(1));
    expect(
      api.calls.find((call) => call.path.includes("/inspection-work/scenario-order"))?.body[
        "scenario_ids"
      ],
    ).toEqual(["scenario-2", "scenario-1"]);
    await waitFor(() => {
      const order = ((capturedFlow.current?.nodes ?? []) as { id: string }[]).map(
        (entry) => entry.id,
      );
      expect(order.indexOf("scenario-2")).toBeLessThan(order.indexOf("scenario-1"));
    });
    // 排序命令只保存一次，不另外觸發自動儲存。
    expect(api.puts.length).toBe(putsBefore);
  });

  it("情境排序可用一次復原還原並可重做", async () => {
    const api = mockLifecycleApi();
    api.server.scenarios = [
      scenarioWithEntry("scenario-1", "USB-A"),
      scenarioWithEntry("scenario-2", "SD 卡"),
    ];
    const user = userEvent.setup();
    renderTab();
    await openWork(user);
    const second = await waitFor(() => frameOf("scenario-2"));
    const orderIds = (): string[] =>
      ((capturedFlow.current?.nodes ?? []) as { id: string }[]).map((entry) => entry.id);

    await user.click(within(second).getByRole("button", { name: "上移情境" }));
    await waitFor(() => {
      const order = orderIds();
      expect(order.indexOf("scenario-2")).toBeLessThan(order.indexOf("scenario-1"));
    });

    await user.click(screen.getByRole("button", { name: "復原" }));
    await waitFor(() => {
      const order = orderIds();
      expect(order.indexOf("scenario-1")).toBeLessThan(order.indexOf("scenario-2"));
    });

    await user.click(screen.getByRole("button", { name: "重做" }));
    await waitFor(() => {
      const order = orderIds();
      expect(order.indexOf("scenario-2")).toBeLessThan(order.indexOf("scenario-1"));
    });
  });
});
