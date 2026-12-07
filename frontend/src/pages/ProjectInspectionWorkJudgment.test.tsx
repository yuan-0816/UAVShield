import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import "../i18n";
import { ProjectInspectionWorkTab } from "./ProjectInspectionWorkTab";

// React Flow rendering makes these interaction tests heavier than average, and
// the shared machine load pushes the default 5s limit into flake territory.
vi.setConfig({ testTimeout: 15000 });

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
          targets: ["UAV", "GCS"],
          mode: "separate",
          works: [
            {
              target: "UAV",
              work_id: "work-1",
              status: "not_started",
              revision: 0,
              is_active: true,
            },
            {
              target: "GCS",
              work_id: "work-2",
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

function workBody(
  target: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    project_id: "project-1",
    chapter_id: "6",
    test_item_id: "6.1.1",
    target,
    work_id: target === "UAV" ? "work-1" : "work-2",
    status: "not_started",
    revision: 0,
    note: "",
    common_steps: [],
    scenarios: [],
    tools_state: "unconfirmed",
    tool_ids: [],
    criteria: ["條件一", "條件二"],
    criteria_logic: "AND",
    condition_values: {},
    not_applicable: false,
    working_result: "fail",
    ...overrides,
  };
}

function mockJudgmentApi() {
  const servers: Record<string, Record<string, unknown>> = {
    UAV: workBody("UAV"),
    GCS: workBody("GCS", { condition_values: { "0": true } }),
  };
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
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      putBodies.push(body);
      const target = String(body["target"]);
      const server = servers[target];
      if (server === undefined) {
        throw new Error(`unknown target ${target}`);
      }
      server["revision"] = Number(server["revision"]) + 1;
      server["note"] = body["note"];
      server["condition_values"] = body["condition_values"] ?? {};
      server["not_applicable"] = body["not_applicable"] ?? false;
      if (Array.isArray(body["scenarios"])) {
        server["scenarios"] = body["scenarios"];
      }
      if (Array.isArray(body["common_steps"])) {
        server["common_steps"] = body["common_steps"];
      }
      const criteria = server["criteria"] as string[];
      const values = server["condition_values"] as Record<string, boolean>;
      server["working_result"] =
        server["not_applicable"] === true
          ? "not_applicable"
          : criteria.every((_, index) => values[String(index)] === true)
            ? "pass"
            : "fail";
      return jsonResponse({ ...server });
    }
    if (url.includes("/api/inspection-work/work")) {
      const target = new URL(url, "http://localhost").searchParams.get("target") ?? "UAV";
      const server = servers[target];
      if (server === undefined) {
        throw new Error(`unknown target ${target}`);
      }
      return jsonResponse({ ...server });
    }
    throw new Error(`unexpected ${url}`);
  });

  return { putBodies, servers };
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

afterEach(() => {
  vi.restoreAllMocks();
});

describe("本作業判定面板", () => {
  it("顯示在工具區下方並即時以 AND 計算工作中結果", async () => {
    const { putBodies } = mockJudgmentApi();
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const judgment = await screen.findByRole("region", { name: "本作業判定" });
    const tools = screen.getByRole("region", { name: "本作業使用工具" });
    expect(tools.compareDocumentPosition(judgment) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    expect(within(judgment).getByRole("checkbox", { name: "條件一" })).toBeInTheDocument();
    expect(within(judgment).getByText("作業判定：未通過")).toBeInTheDocument();

    await user.click(within(judgment).getByRole("checkbox", { name: "條件一" }));
    expect(within(judgment).getByText("作業判定：未通過")).toBeInTheDocument();

    await user.click(within(judgment).getByRole("checkbox", { name: "條件二" }));
    expect(await within(judgment).findByText("作業判定：通過")).toBeInTheDocument();

    await waitFor(() => expect(putBodies.length).toBe(2));
    expect(putBodies[0]).toMatchObject({
      condition_values: { "0": true, "1": false },
      not_applicable: false,
    });
    expect(putBodies[1]).toMatchObject({
      condition_values: { "0": true, "1": true },
      not_applicable: false,
    });
    await screen.findByText("已儲存");
  });

  it("本作業不適用位於判定區最上方並停用條件但保留原值", async () => {
    const { putBodies } = mockJudgmentApi();
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const judgment = await screen.findByRole("region", { name: "本作業判定" });
    const naBox = within(judgment).getByRole("checkbox", { name: "本作業不適用" });
    const conditionOne = within(judgment).getByRole("checkbox", { name: "條件一" });
    expect(
      naBox.compareDocumentPosition(conditionOne) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    await user.click(conditionOne);
    await waitFor(() =>
      expect(putBodies.some((body) => (body["condition_values"] as never)?.["0"] === true)).toBe(
        true,
      ),
    );

    await user.click(naBox);
    const disabledCondition = within(judgment).getByRole("checkbox", { name: "條件一" });
    expect(disabledCondition).toBeDisabled();
    expect(disabledCondition).toBeChecked();
    expect(within(judgment).getByText(/規範條件暫停作用/)).toBeInTheDocument();
    // 勾選後立即顯示尚未成為不適用的具體原因。
    expect(within(judgment).getByText("尚未建立目前參與情境")).toBeInTheDocument();
    expect(await within(judgment).findByText("作業判定：不適用")).toBeInTheDocument();
    await waitFor(() =>
      expect(putBodies.some((body) => body["not_applicable"] === true)).toBe(true),
    );

    await user.click(naBox);
    const restoredCondition = within(judgment).getByRole("checkbox", { name: "條件一" });
    expect(restoredCondition).not.toBeDisabled();
    expect(restoredCondition).toBeChecked();
    expect(within(judgment).queryByText("尚未建立目前參與情境")).not.toBeInTheDocument();
    await waitFor(() =>
      expect(putBodies.some((body) => body["not_applicable"] === false)).toBe(true),
    );
  });

  it("UAV 與 GCS 分別保存各自的條件勾選結果", async () => {
    mockJudgmentApi();
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const judgment = await screen.findByRole("region", { name: "本作業判定" });
    expect(within(judgment).getByRole("checkbox", { name: "條件一" })).not.toBeChecked();

    // antd radio-button inputs are pointer-events: none; the wrapper handles the click.
    const gcsRadio = screen.getByRole("radio", { name: "GCS" });
    await user.click(gcsRadio.closest("label") ?? gcsRadio);
    const gcsJudgment = await screen.findByRole("region", { name: "本作業判定" });
    expect(within(gcsJudgment).getByRole("checkbox", { name: "條件一" })).toBeChecked();
    expect(within(gcsJudgment).getByRole("checkbox", { name: "條件二" })).not.toBeChecked();
    expect(within(gcsJudgment).getByText("作業判定：未通過")).toBeInTheDocument();
  });
});

describe("最終作業結果節點", () => {
  it("即時顯示工作中結果與缺漏且不重複列出條件", async () => {
    mockJudgmentApi();
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const label = await screen.findByText("作業結果");
    const finalNode = label.closest(".react-flow__node");
    expect(finalNode).not.toBeNull();
    expect(finalNode).toHaveTextContent("工作中結果：未通過");
    // 非不適用模式的最終節點只顯示判定結果，條件數量由右側判定區顯示。
    expect(finalNode).toHaveTextContent("無缺漏");
    expect(finalNode).not.toHaveTextContent("條件一");

    const judgment = await screen.findByRole("region", { name: "本作業判定" });
    expect(within(judgment).getByText("尚有 2 個規範條件未勾選")).toBeInTheDocument();
    await user.click(within(judgment).getByRole("checkbox", { name: "條件一" }));
    await user.click(within(judgment).getByRole("checkbox", { name: "條件二" }));

    await waitFor(() => {
      const updated = screen.getByText("作業結果").closest(".react-flow__node");
      expect(updated).toHaveTextContent("工作中結果：通過");
      expect(updated).toHaveTextContent("無缺漏");
    });
    expect(within(judgment).queryByText(/個規範條件未勾選/)).not.toBeInTheDocument();
  });
});
