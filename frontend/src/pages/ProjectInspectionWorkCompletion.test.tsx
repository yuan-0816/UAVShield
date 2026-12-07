import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import "../i18n";
import type {
  CompletionProblem,
  InspectionCanvasNode,
  InspectionScenario,
} from "../api/inspectionWork";
import { ProjectInspectionWorkTab } from "./ProjectInspectionWorkTab";

// React Flow rendering makes these interaction tests heavier than average.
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
              status: "in_progress",
              revision: 1,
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

type MockOptions = {
  scenarios?: InspectionScenario[];
  commonSteps?: InspectionCanvasNode[];
  /** Problems the completion command reports; empty means it succeeds. */
  completeProblems?: CompletionProblem[];
  /** Every save request fails while this is set. */
  failSave?: boolean;
};

function mockCompletionApi(options: MockOptions = {}) {
  const server: ServerWork = {
    project_id: "project-1",
    chapter_id: "6",
    test_item_id: "6.1.1",
    target: "UAV",
    work_id: "work-1",
    status: "in_progress",
    revision: 1,
    note: "",
    common_steps: options.commonSteps ?? [],
    scenarios: options.scenarios ?? [],
  };
  const putBodies: Record<string, unknown>[] = [];
  const posts: { path: string; body: Record<string, unknown> }[] = [];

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
    if (method === "PUT") {
      putBodies.push(body);
      if (options.failSave === true) {
        return errorResponse(500, {
          code: "inspection_work_write_failed",
          message_key: "errors.inspectionWork.writeFailed",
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
    if (method === "POST" && url.includes("/inspection-work/complete")) {
      posts.push({ path: url, body });
      const problems = options.completeProblems ?? [];
      if (problems.length > 0) {
        return errorResponse(422, {
          code: "inspection_work_incomplete",
          message_key: "errors.inspectionWork.incomplete",
          field_path: null,
          params: {},
          issues: [],
          problems,
        });
      }
      server.revision += 1;
      server.status = "completed";
      return jsonResponse({ ...server });
    }
    if (method === "POST" && url.includes("/inspection-work/reopen")) {
      posts.push({ path: url, body });
      server.revision += 1;
      server.status = "in_progress";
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
  // 工具、判定、備註與期間在其他頁籤；完成檢測的判定條件要在那裡看。
  await user.click(await screen.findByRole("tab", { name: "其他" }));
}

function toolbarOf(): HTMLElement {
  return screen.getByRole("toolbar", { name: "畫布工具列" });
}

async function completeWork(user: ReturnType<typeof userEvent.setup>) {
  await user.click(within(toolbarOf()).getByRole("button", { name: "完成檢測" }));
}

afterEach(() => {
  vi.restoreAllMocks();
  fitViewSpy.mockReset();
});

describe("完成檢測與重新開啟", () => {
  it("按下完成先送出最新備註再呼叫完成命令", async () => {
    const api = mockCompletionApi({ scenarios: validScenario() });
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const note = await screen.findByLabelText("作業備註");
    await user.type(note, "完成前的備註");
    await completeWork(user);

    expect(await screen.findByText("完成檢測成功，本作業已鎖定")).toBeInTheDocument();
    // The blur committed the note before the completion command ran.
    expect(api.putBodies).toHaveLength(1);
    const save = api.putBodies[0] ?? {};
    expect(save["expected_revision"]).toBe(1);
    expect(save["note"]).toBe("完成前的備註");
    const call = api.posts.find((entry) => entry.path.includes("/inspection-work/complete"));
    expect(call).toBeDefined();
    // The command expects the revision the save just produced.
    expect(call?.body["expected_revision"]).toBe(2);
    expect(api.server.status).toBe("completed");
  });

  it("儲存失敗時阻擋完成且不呼叫完成命令", async () => {
    const api = mockCompletionApi({ scenarios: validScenario(), failSave: true });
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const note = await screen.findByLabelText("作業備註");
    await user.type(note, "來不及保存的備註");
    await completeWork(user);

    expect(await screen.findByText("檢測作業儲存失敗，請確認磁碟狀態後重試")).toBeInTheDocument();
    expect(
      api.posts.filter((entry) => entry.path.includes("/inspection-work/complete")),
    ).toHaveLength(0);
    expect(api.server.status).toBe("in_progress");
  });

  it("後端回傳的缺漏依畫布、工具、判定與期間脈絡顯示", async () => {
    const problems: CompletionProblem[] = [
      {
        problem_type: "tools_unconfirmed",
        message_key: "errors.inspectionWork.completionToolsUnconfirmed",
        params: {},
        scenario_id: null,
        element_kind: "work",
        element_ids: ["work-1"],
      },
      {
        problem_type: "period_missing",
        message_key: "errors.inspectionWork.completionPeriodMissing",
        params: {},
        scenario_id: null,
        element_kind: "work",
        element_ids: ["work-1"],
      },
      {
        problem_type: "judgment_single_mismatch",
        message_key: "errors.inspectionWork.singleScenarioMismatch",
        params: {},
        scenario_id: "scenario-1",
        element_kind: "scenario",
        element_ids: ["scenario-1"],
      },
      {
        problem_type: "scenario_name_blank",
        message_key: "errors.inspectionWork.completionScenarioNameBlank",
        params: {},
        scenario_id: "scenario-1",
        element_kind: "scenario",
        element_ids: ["scenario-1"],
      },
      {
        problem_type: "figure_caption_required",
        message_key: "errors.inspectionWork.figureCaptionRequired",
        params: {},
        scenario_id: null,
        element_kind: "figure_group",
        element_ids: ["group-1"],
      },
      {
        problem_type: "field_value_missing",
        message_key: "errors.inspectionWork.completionFieldValueMissing",
        params: { name: "測試欄位" },
        scenario_id: "scenario-1",
        element_kind: "field",
        element_ids: ["field-1"],
      },
    ];
    mockCompletionApi({ scenarios: validScenario(), completeProblems: problems });
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    await completeWork(user);

    // 工具與判定脈絡顯示在各自的右側區段。
    expect(await screen.findByText("工具狀態尚未確認，完成檢測前必須先確認")).toBeInTheDocument();
    expect(screen.getByText("唯一情境到達的結果與作業判定不一致")).toBeInTheDocument();
    // 期間脈絡顯示在期間區段。
    expect(screen.getByText("尚未設定有效的作業期間")).toBeInTheDocument();
    // 畫布與圖組脈絡顯示在完成缺漏清單，含情境脈絡與計數。
    const list = await screen.findByRole("region", { name: "完成檢測缺漏" });
    expect(within(list).getByText("完成檢測未通過，共 6 項缺漏")).toBeInTheDocument();
    expect(within(list).getByText("參與情境的名稱尚未填寫")).toBeInTheDocument();
    expect(within(list).getByText("有照片的圖組必須填寫圖說")).toBeInTheDocument();
    expect(within(list).getByText("欄位「測試欄位」的值尚未填寫")).toBeInTheDocument();
    // 沒有流程問題時不展開工具列的流程問題浮層。
    expect(within(toolbarOf()).getByRole("button", { name: /流程問題/ })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(screen.queryByRole("dialog", { name: "流程問題" })).not.toBeInTheDocument();
    // 缺漏仍在時作業尚未鎖定，仍可繼續編輯。
    expect(screen.getByRole("radio", { name: "使用工具" })).toBeEnabled();
  });

  it("完成後作業唯讀，重新開啟後回到進行中", async () => {
    const api = mockCompletionApi({ scenarios: validScenario() });
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    await completeWork(user);
    expect(await screen.findByText("完成檢測成功，本作業已鎖定")).toBeInTheDocument();

    const toolbar = toolbarOf();
    expect(within(toolbar).getByRole("button", { name: "重新開啟檢測" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "使用工具" })).toBeDisabled();
    expect(screen.getByRole("checkbox", { name: "本作業不適用" })).toBeDisabled();
    expect(within(toolbar).getByRole("button", { name: "新增情境" })).toBeDisabled();

    await user.click(within(toolbar).getByRole("button", { name: "重新開啟檢測" }));
    expect(await screen.findByText("已重新開啟檢測，本作業回到進行中")).toBeInTheDocument();
    expect(api.server.status).toBe("in_progress");
    expect(screen.getByRole("radio", { name: "使用工具" })).toBeEnabled();
    expect(screen.getByRole("checkbox", { name: "本作業不適用" })).toBeEnabled();
    expect(within(toolbarOf()).getByRole("button", { name: "完成檢測" })).toBeInTheDocument();
  });
});
