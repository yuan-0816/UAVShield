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
  onPut?: (body: Record<string, unknown>, server: ServerWork) => Response | null;
};

type RecordedPost = { path: string; body: Record<string, unknown> };

function mockInspectionApi(options: ApiMockOptions = {}) {
  const server = initialServerWork();
  const putBodies: Record<string, unknown>[] = [];
  const posts: RecordedPost[] = [];

  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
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
    if (init?.method === "POST") {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      posts.push({ path: url, body });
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
      } else if (url.includes("/inspection-work/scenario")) {
        server.scenarios = [
          ...server.scenarios,
          { scenario_id: `scenario-${server.revision}`, name: "", nodes: [] },
        ];
      }
      return jsonResponse({ ...server });
    }
    if (init?.method === "PUT") {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      putBodies.push(body);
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
    expect(screen.getByText("操作步驟")).toBeInTheDocument();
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
    expect(screen.getByText("操作步驟")).toBeInTheDocument();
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

    const alert = await within(frame).findByRole("alert");
    expect(alert).toHaveTextContent("情境名稱重複，請改用不同名稱");
    expect(screen.getByText("儲存失敗")).toBeInTheDocument();
    expect(within(frame).getByDisplayValue("重複")).toBeInTheDocument();
  });
});
