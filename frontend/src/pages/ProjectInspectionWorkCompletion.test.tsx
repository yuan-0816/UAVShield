import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import "../i18n";
import type {
  CompletionProblem,
  InspectionCanvasNode,
  InspectionScenario,
} from "../api/inspectionWork";
import { ProjectInspectionWorkTab } from "./ProjectInspectionWorkTab";
import { serializeFieldSegments } from "./inspectionFieldTokens";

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
  period?: { start: string | null; end: string | null } | null;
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

/** Entry -> decision with two wired options -> one reachable pass result. */
function decisionScenario(): InspectionScenario[] {
  return [
    {
      scenario_id: "scenario-1",
      name: "決定情境",
      excluded: false,
      nodes: [
        { node_id: "entry", kind: "operation", text: "開始執行" },
        {
          node_id: "decision",
          kind: "decision",
          text: "",
          question: "選擇哪個模式",
          options: [
            { option_id: "opt-a", text: "甲模式" },
            { option_id: "opt-b", text: "乙模式" },
          ],
        },
        { node_id: "done", kind: "result", text: "檢查通過", result_type: "pass" },
      ],
      connections: [
        connection("conn-entry", "entry", "decision"),
        { ...connection("conn-a", "decision", "done"), source_option_id: "opt-a" },
        { ...connection("conn-b", "decision", "done"), source_option_id: "opt-b" },
      ],
      answers: {},
    },
  ];
}

/** A blank entry is one live flow problem while the completion gaps differ. */
function blankEntryScenario(): InspectionScenario[] {
  return [
    {
      scenario_id: "scenario-1",
      name: "正常情境",
      excluded: false,
      nodes: [
        { node_id: "entry", kind: "operation", text: "" },
        { node_id: "done", kind: "result", text: "檢查通過", result_type: "pass" },
      ],
      connections: [connection("conn-1", "entry", "done")],
      answers: {},
    },
  ];
}

/** The completion gaps shared by the answer-save and conflict tests. */
function workGaps(): CompletionProblem[] {
  return [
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
  ];
}

type MockOptions = {
  scenarios?: InspectionScenario[];
  commonSteps?: InspectionCanvasNode[];
  /** Work period the fields/other tab shows when it starts. */
  period?: { start: string | null; end: string | null } | null;
  /** Field definitions and values the fields tab shows. */
  fields?: {
    common_fields?: { field_id: string; name: string; value?: string }[];
    scenario_fields?: {
      scenario_id: string;
      scenario_name: string;
      fields?: { field_id: string; name: string; value?: string }[];
    }[];
  };
  /** Problems the completion command reports; empty means it succeeds. */
  completeProblems?: CompletionProblem[];
  /** Every save request fails while this is set. */
  failSave?: boolean;
  /** The completion command itself fails with a server error. */
  failCompletion?: boolean;
  /** The resend after a revision-conflict refetch fails with a server error. */
  failAfterConflict?: boolean;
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
    period: options.period ?? null,
    common_steps: options.commonSteps ?? [],
    scenarios: options.scenarios ?? [],
  };
  const putBodies: Record<string, unknown>[] = [];
  const posts: { path: string; body: Record<string, unknown> }[] = [];
  const completion = {
    problems: options.completeProblems ?? [],
    fail: options.failCompletion ?? false,
    failAfterConflict: options.failAfterConflict ?? false,
  };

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
    if (url.includes("/api/inspection-work/fields")) {
      return jsonResponse({
        project_id: "project-1",
        test_item_id: "6.1.1",
        target: "UAV",
        revision: server.revision,
        common_fields: options.fields?.common_fields ?? [],
        scenario_fields: options.fields?.scenario_fields ?? [],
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
      if (completion.failAfterConflict && putBodies.length > 1) {
        return errorResponse(500, {
          code: "inspection_work_write_failed",
          message_key: "errors.inspectionWork.writeFailed",
          field_path: null,
          params: {},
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
    if (method === "POST" && url.includes("/inspection-work/answer")) {
      posts.push({ path: url, body });
      const scenarioId = String(body["scenario_id"]);
      const nodeId = String(body["node_id"]);
      const optionId = String(body["option_id"]);
      server.revision += 1;
      server.scenarios = server.scenarios.map((entry) =>
        entry.scenario_id === scenarioId
          ? { ...entry, answers: { ...(entry.answers ?? {}), [nodeId]: optionId } }
          : entry,
      );
      return jsonResponse({ ...server });
    }
    if (method === "POST" && url.includes("/inspection-work/complete")) {
      posts.push({ path: url, body });
      if (completion.fail) {
        return errorResponse(500, {
          code: "inspection_work_write_failed",
          message_key: "errors.inspectionWork.writeFailed",
          field_path: null,
          params: {},
          issues: [],
        });
      }
      const problems = completion.problems;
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

  return { server, putBodies, posts, completion };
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

  it("完成檢測因任何完整性缺漏失敗時自動展開統一清單", async () => {
    const completionProblems: CompletionProblem[] = [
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
    ];
    mockCompletionApi({ scenarios: validScenario(), completeProblems: completionProblems });
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const countButton = within(toolbarOf()).getByRole("button", { name: "作業問題 0" });
    expect(countButton).toHaveAttribute("aria-expanded", "false");
    await completeWork(user);

    await waitFor(() => expect(countButton).toHaveAttribute("aria-expanded", "true"));
    const list = await screen.findByRole("dialog", { name: "檢測作業問題" });
    expect(within(list).getByText("工具狀態尚未確認，完成檢測前必須先確認")).toBeInTheDocument();
    expect(within(list).getByText("尚未設定有效的作業期間")).toBeInTheDocument();
    expect(within(list).getByText("唯一情境到達的結果與作業判定不一致")).toBeInTheDocument();
    // 沒有即時流程問題時，完成缺漏仍會自動展開並計入同一個總數。
    expect(within(toolbarOf()).getByRole("button", { name: "作業問題 3" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    // 分散在畫布、工具、判定與期間的舊清單不再存在。
    expect(screen.queryByRole("region", { name: "完成檢測缺漏" })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "流程問題" })).not.toBeInTheDocument();
    for (const text of [
      "工具狀態尚未確認，完成檢測前必須先確認",
      "尚未設定有效的作業期間",
      "唯一情境到達的結果與作業判定不一致",
    ]) {
      expect(screen.getAllByText(text)).toHaveLength(1);
    }
  });

  it("即時流程問題與完成缺漏合併去重，成功保存只清除完成缺漏", async () => {
    const completionProblems: CompletionProblem[] = [
      {
        problem_type: "operation_blank",
        message_key: "inspectionWork.flow.operationBlank",
        params: {},
        scenario_id: "scenario-1",
        element_kind: "node",
        element_ids: ["entry"],
      },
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
    ];
    const api = mockCompletionApi({
      scenarios: blankEntryScenario(),
      completeProblems: completionProblems,
    });
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    // 即時流程問題先出現，完成檢測後缺漏加入同一份清單但不重複計數。
    const countButton = within(toolbarOf()).getByRole("button", { name: "作業問題 1" });
    await completeWork(user);
    await waitFor(() => expect(countButton).toHaveAttribute("aria-expanded", "true"));
    const list = await screen.findByRole("dialog", { name: "檢測作業問題" });
    expect(within(toolbarOf()).getByRole("button", { name: "作業問題 4" })).toBeInTheDocument();
    // 同一筆 operation_blank 只出現一次。
    expect(within(list).getAllByText("操作內容尚未填寫")).toHaveLength(1);
    expect(within(list).getByText("工具狀態尚未確認，完成檢測前必須先確認")).toBeInTheDocument();
    expect(within(list).getByText("尚未設定有效的作業期間")).toBeInTheDocument();
    expect(within(list).getByText("唯一情境到達的結果與作業判定不一致")).toBeInTheDocument();

    // 右欄各區段不再重複完整缺漏，只剩本來就有的即時控制提示。
    await user.click(within(toolbarOf()).getByRole("button", { name: "作業問題 4" }));
    await waitFor(() => expect(countButton).toHaveAttribute("aria-expanded", "false"));
    const tools = screen.getByRole("region", { name: "本作業使用工具" });
    expect(tools).not.toHaveTextContent("工具狀態尚未確認，完成檢測前必須先確認");
    const judgment = screen.getByRole("region", { name: "本作業判定" });
    expect(judgment).not.toHaveTextContent("唯一情境到達的結果與作業判定不一致");
    const period = document.querySelector('[data-field-path="period"]');
    expect(period).not.toBeNull();
    expect(period).not.toHaveTextContent("尚未設定有效的作業期間");

    // 任一成功保存都清掉上一次完成檢測缺漏，即時流程問題仍保留。
    const note = await screen.findByLabelText("作業備註");
    await user.type(note, "保存後清除過期缺漏");
    await user.tab();
    await waitFor(() =>
      expect(within(toolbarOf()).getByRole("button", { name: "作業問題 1" })).toBeInTheDocument(),
    );
    const liveOnly = within(toolbarOf()).getByRole("button", { name: "作業問題 1" });
    await user.click(liveOnly);
    const reopened = await screen.findByRole("dialog", { name: "檢測作業問題" });
    expect(within(reopened).getByText("操作內容尚未填寫")).toBeInTheDocument();
    expect(
      within(reopened).queryByText("工具狀態尚未確認，完成檢測前必須先確認"),
    ).not.toBeInTheDocument();
    expect(within(reopened).queryByText("尚未設定有效的作業期間")).not.toBeInTheDocument();
    expect(
      within(reopened).queryByText("唯一情境到達的結果與作業判定不一致"),
    ).not.toBeInTheDocument();
    await user.click(liveOnly);
    await waitFor(() => expect(liveOnly).toHaveAttribute("aria-expanded", "false"));

    // 再次完成檢測會以新的完整結果取代舊結果。
    api.completion.problems = [
      {
        problem_type: "figure_caption_required",
        message_key: "errors.inspectionWork.figureCaptionRequired",
        params: {},
        scenario_id: null,
        element_kind: "figure_group",
        element_ids: ["group-1"],
      },
    ];
    await completeWork(user);
    const refreshed = await screen.findByRole("dialog", { name: "檢測作業問題" });
    expect(within(toolbarOf()).getByRole("button", { name: "作業問題 2" })).toBeInTheDocument();
    expect(within(refreshed).getByText("有照片的圖組必須填寫圖說")).toBeInTheDocument();
    expect(within(refreshed).getByText("操作內容尚未填寫")).toBeInTheDocument();
    expect(
      within(refreshed).queryByText("工具狀態尚未確認，完成檢測前必須先確認"),
    ).not.toBeInTheDocument();
  });

  it("完成檢測 API 失敗留在頁首錯誤區，不進入清單也不清除舊缺漏", async () => {
    const api = mockCompletionApi({
      scenarios: validScenario(),
      completeProblems: [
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
      ],
    });
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    await completeWork(user);
    const countButton = within(toolbarOf()).getByRole("button", { name: "作業問題 2" });
    expect(countButton).toHaveAttribute("aria-expanded", "true");
    await user.click(countButton);
    await waitFor(() => expect(countButton).toHaveAttribute("aria-expanded", "false"));

    // 命令錯誤只出現在頁首錯誤列。
    api.completion.fail = true;
    await completeWork(user);
    expect(await screen.findByText("檢測作業儲存失敗，請確認磁碟狀態後重試")).toBeInTheDocument();
    expect(document.querySelector(".inspection-work-header")?.textContent).toContain(
      "檢測作業儲存失敗",
    );

    // 錯誤不自動展開、不新增項目，也不清除上一份缺漏。
    expect(countButton).toHaveAttribute("aria-expanded", "false");
    await user.click(countButton);
    const list = await screen.findByRole("dialog", { name: "檢測作業問題" });
    expect(within(list).getByText("工具狀態尚未確認，完成檢測前必須先確認")).toBeInTheDocument();
    expect(within(list).getByText("尚未設定有效的作業期間")).toBeInTheDocument();
    expect(
      within(list).queryByText("檢測作業儲存失敗，請確認磁碟狀態後重試"),
    ).not.toBeInTheDocument();
  });

  it("判斷答案保存成功也整批清除完成缺漏", async () => {
    mockCompletionApi({ scenarios: decisionScenario(), completeProblems: workGaps() });
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    await completeWork(user);
    const countButton = within(toolbarOf()).getByRole("button", { name: "作業問題 2" });
    expect(countButton).toHaveAttribute("aria-expanded", "true");
    await user.click(countButton);
    await waitFor(() => expect(countButton).toHaveAttribute("aria-expanded", "false"));

    await user.click(screen.getByRole("radio", { name: "選擇 乙模式" }));
    await waitFor(() =>
      expect(within(toolbarOf()).getByRole("button", { name: "作業問題 0" })).toBeInTheDocument(),
    );
    const empty = within(toolbarOf()).getByRole("button", { name: "作業問題 0" });
    await user.click(empty);
    const list = await screen.findByRole("dialog", { name: "檢測作業問題" });
    expect(
      within(list).queryByText("工具狀態尚未確認，完成檢測前必須先確認"),
    ).not.toBeInTheDocument();
    expect(within(list).queryByText("尚未設定有效的作業期間")).not.toBeInTheDocument();
  });

  it("revision conflict 重新取得資料後清除完成缺漏", async () => {
    const api = mockCompletionApi({
      scenarios: validScenario(),
      completeProblems: workGaps(),
      failAfterConflict: true,
    });
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    await completeWork(user);
    const countButton = within(toolbarOf()).getByRole("button", { name: "作業問題 2" });
    expect(countButton).toHaveAttribute("aria-expanded", "true");
    await user.click(countButton);
    await waitFor(() => expect(countButton).toHaveAttribute("aria-expanded", "false"));

    // 他人推進版本：本機保存先衝突，重新取得資料後重送；重送本身失敗，
    // 但重新取得已證明上一份完成缺漏過期。
    api.server.revision += 3;
    const note = await screen.findByLabelText("作業備註");
    await user.type(note, "衝突後重新載入");
    await user.tab();
    expect(await screen.findByText("檢測作業儲存失敗，請確認磁碟狀態後重試")).toBeInTheDocument();
    await waitFor(() =>
      expect(within(toolbarOf()).getByRole("button", { name: "作業問題 0" })).toBeInTheDocument(),
    );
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

describe("檢測作業問題導向修正位置", () => {
  function stubScroll(): ReturnType<typeof vi.fn> {
    const scroll = vi.fn();
    Object.defineProperty(Element.prototype, "scrollIntoView", {
      configurable: true,
      value: scroll,
    });
    return scroll;
  }

  function toolsGap(): CompletionProblem {
    return {
      problem_type: "tools_unconfirmed",
      message_key: "errors.inspectionWork.completionToolsUnconfirmed",
      params: {},
      scenario_id: null,
      element_kind: "work",
      element_ids: ["work-1"],
    };
  }

  it("工具問題切換其他頁籤、捲動並聚焦工具控制，重複點擊仍再次聚焦", async () => {
    const scroll = stubScroll();
    mockCompletionApi({ scenarios: validScenario(), completeProblems: [toolsGap()] });
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    // Start on 素材 so the problem click has to switch the tab.
    await user.click(screen.getByRole("tab", { name: "素材" }));
    await completeWork(user);
    const list = await screen.findByRole("dialog", { name: "檢測作業問題" });
    await user.click(within(list).getByRole("button", { name: /工具狀態尚未確認/ }));

    await waitFor(() =>
      expect(screen.getByRole("tab", { name: "其他" })).toHaveAttribute("aria-selected", "true"),
    );
    const toolsSection = screen.getByRole("region", { name: "本作業使用工具" });
    const firstRadio = within(toolsSection).getAllByRole("radio")[0];
    await waitFor(() => expect(firstRadio).toHaveFocus());
    expect(scroll).toHaveBeenCalledWith({ block: "center" });
    expect(within(toolbarOf()).getByRole("button", { name: "作業問題 1" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );

    // Clicking the same problem again re-focuses and re-scrolls it.
    scroll.mockClear();
    await user.click(within(toolbarOf()).getByRole("button", { name: "作業問題 1" }));
    const again = await screen.findByRole("dialog", { name: "檢測作業問題" });
    await user.click(within(again).getByRole("button", { name: /工具狀態尚未確認/ }));
    await waitFor(() => expect(firstRadio).toHaveFocus());
    expect(scroll).toHaveBeenCalledWith({ block: "center" });
  });

  it("情境層級判定問題導向其他頁籤的判定控制，不走畫布", async () => {
    const scroll = stubScroll();
    mockCompletionApi({
      scenarios: validScenario(),
      completeProblems: [
        {
          problem_type: "judgment_single_mismatch",
          message_key: "errors.inspectionWork.singleScenarioMismatch",
          params: {},
          scenario_id: "scenario-1",
          element_kind: "scenario",
          element_ids: ["scenario-1"],
        },
      ],
    });
    const user = userEvent.setup();
    renderTab();
    await openWork(user);
    await user.click(screen.getByRole("tab", { name: "素材" }));
    await completeWork(user);
    const list = await screen.findByRole("dialog", { name: "檢測作業問題" });
    await user.click(
      within(list).getByRole("button", { name: /唯一情境到達的結果與作業判定不一致/ }),
    );

    await waitFor(() =>
      expect(screen.getByRole("tab", { name: "其他" })).toHaveAttribute("aria-selected", "true"),
    );
    const judgment = screen.getByRole("region", { name: "本作業判定" });
    const notApplicable = within(judgment).getByRole("checkbox", { name: "本作業不適用" });
    await waitFor(() => expect(notApplicable).toHaveFocus());
    expect(scroll).toHaveBeenCalledWith({ block: "center" });
    // Never treated as a canvas locate.
    expect(fitViewSpy).not.toHaveBeenCalled();
  });

  it("期間問題導向其他頁籤並聚焦自訂期間控制", async () => {
    stubScroll();
    mockCompletionApi({
      scenarios: validScenario(),
      completeProblems: [
        {
          problem_type: "period_missing",
          message_key: "errors.inspectionWork.completionPeriodMissing",
          params: {},
          scenario_id: null,
          element_kind: "work",
          element_ids: ["work-1"],
        },
      ],
    });
    const user = userEvent.setup();
    renderTab();
    await openWork(user);
    await user.click(screen.getByRole("tab", { name: "素材" }));
    await completeWork(user);
    const list = await screen.findByRole("dialog", { name: "檢測作業問題" });
    await user.click(within(list).getByRole("button", { name: /尚未設定有效的作業期間/ }));

    await waitFor(() =>
      expect(screen.getByRole("tab", { name: "其他" })).toHaveAttribute("aria-selected", "true"),
    );
    const custom = screen.getByRole("checkbox", { name: "自訂期間" });
    await waitFor(() => expect(custom).toHaveFocus());
  });

  it("期間格式問題聚焦可見的自訂期間日期輸入", async () => {
    stubScroll();
    mockCompletionApi({
      scenarios: validScenario(),
      period: { start: "2026-01-02T00:00:00+08:00", end: "2026-01-01T00:00:00+08:00" },
      completeProblems: [
        {
          problem_type: "period_invalid",
          message_key: "errors.inspectionPeriod.endBeforeStart",
          params: {},
          scenario_id: null,
          element_kind: "work",
          element_ids: ["work-1"],
        },
      ],
    });
    const user = userEvent.setup();
    renderTab();
    await openWork(user);
    await user.click(screen.getByRole("tab", { name: "素材" }));
    await completeWork(user);
    const list = await screen.findByRole("dialog", { name: "檢測作業問題" });
    await user.click(within(list).getByRole("button", { name: /結束時間不得早於開始時間/ }));

    await waitFor(() =>
      expect(screen.getByRole("tab", { name: "其他" })).toHaveAttribute("aria-selected", "true"),
    );
    const start = document.querySelector('[data-field-path="period.start"] input');
    expect(start).not.toBeNull();
    await waitFor(() => expect(start).toHaveFocus());
  });

  function fieldGap(fieldId: string, scenarioId: string | null): CompletionProblem {
    return {
      problem_type: "field_value_missing",
      message_key: "errors.inspectionWork.completionFieldValueMissing",
      params: { name: "委託單位" },
      scenario_id: scenarioId,
      element_kind: "field",
      element_ids: [fieldId],
    };
  }

  it("共用欄位問題切換欄位頁籤並聚焦共用定義，即使情境有同識別欄位", async () => {
    stubScroll();
    mockCompletionApi({
      scenarios: validScenario(),
      commonSteps: [
        {
          node_id: "step-1",
          kind: "operation",
          text: serializeFieldSegments([
            { type: "text", value: "查驗" },
            { type: "field", fieldId: "field-1" },
          ]),
        },
      ],
      fields: {
        common_fields: [{ field_id: "field-1", name: "共用委託單位" }],
        scenario_fields: [
          {
            scenario_id: "scenario-1",
            scenario_name: "正常情境",
            fields: [{ field_id: "field-1", name: "情境同名委託單位" }],
          },
        ],
      },
      completeProblems: [fieldGap("field-1", "scenario-1")],
    });
    const user = userEvent.setup();
    renderTab();
    await openWork(user);
    await user.click(screen.getByRole("tab", { name: "素材" }));
    await completeWork(user);
    const list = await screen.findByRole("dialog", { name: "檢測作業問題" });
    await user.click(within(list).getByRole("button", { name: /欄位「委託單位」的值尚未填寫/ }));

    await waitFor(() =>
      expect(screen.getByRole("tab", { name: "欄位" })).toHaveAttribute("aria-selected", "true"),
    );
    await waitFor(() => {
      const active = document.activeElement;
      expect(active).toBeInstanceOf(HTMLInputElement);
      expect((active as HTMLInputElement).dataset.fieldId).toBe("field-1");
      expect((active as HTMLInputElement).dataset.fieldScope).toBe("common");
    });
    expect(within(toolbarOf()).getByRole("button", { name: "作業問題 1" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  });

  it("情境專用欄位問題聚焦該情境的欄位列", async () => {
    stubScroll();
    mockCompletionApi({
      scenarios: validScenario(),
      fields: {
        common_fields: [],
        scenario_fields: [
          {
            scenario_id: "scenario-1",
            scenario_name: "正常情境",
            fields: [{ field_id: "field-2", name: "情境委託單位" }],
          },
        ],
      },
      completeProblems: [fieldGap("field-2", "scenario-1")],
    });
    const user = userEvent.setup();
    renderTab();
    await openWork(user);
    await user.click(screen.getByRole("tab", { name: "素材" }));
    await completeWork(user);
    const list = await screen.findByRole("dialog", { name: "檢測作業問題" });
    await user.click(within(list).getByRole("button", { name: /欄位「委託單位」的值尚未填寫/ }));

    await waitFor(() => {
      const active = document.activeElement;
      expect(active).toBeInstanceOf(HTMLInputElement);
      expect((active as HTMLInputElement).dataset.fieldId).toBe("field-2");
      expect((active as HTMLInputElement).dataset.fieldScope).toBe("scenario");
      expect((active as HTMLInputElement).dataset.scenarioId).toBe("scenario-1");
    });
  });

  it("欄位定義已被刪除時保持可讀、不切換頁籤也不關閉清單", async () => {
    stubScroll();
    mockCompletionApi({
      scenarios: validScenario(),
      fields: { common_fields: [], scenario_fields: [] },
      completeProblems: [fieldGap("field-deleted", null)],
    });
    const user = userEvent.setup();
    renderTab();
    await openWork(user);
    await user.click(screen.getByRole("tab", { name: "素材" }));
    await completeWork(user);
    const list = await screen.findByRole("dialog", { name: "檢測作業問題" });
    const text = within(list).getByText("欄位「委託單位」的值尚未填寫", { exact: true });

    expect(
      within(list).queryByRole("button", { name: /欄位「委託單位」的值尚未填寫/ }),
    ).not.toBeInTheDocument();
    await user.click(text);
    expect(screen.getByRole("tab", { name: "素材" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("dialog", { name: "檢測作業問題" })).toBeInTheDocument();
  });
});
