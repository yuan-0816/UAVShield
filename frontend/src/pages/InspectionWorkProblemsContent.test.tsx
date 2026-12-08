import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import "../i18n";
import type { CompletionProblem } from "../api/inspectionWork";
import { normalizeWorkStructure } from "./inspectionCanvasLayout";
import type { InspectionWorkProblem } from "./inspectionWorkProblems";
import { InspectionWorkProblemsContent } from "./InspectionWorkProblemsContent";

function problem(
  problemType: CompletionProblem["problem_type"],
  messageKey: string,
  elementKind: CompletionProblem["element_kind"],
  elementIds: string[],
  scenarioId: string | null = null,
): InspectionWorkProblem {
  return {
    id: `${problemType}:${elementIds.join(",")}`,
    problem: {
      problem_type: problemType,
      message_key: messageKey,
      params: {},
      scenario_id: scenarioId,
      element_kind: elementKind,
      element_ids: elementIds,
    },
  };
}

const structure = normalizeWorkStructure({
  common_steps: [
    { node_id: "step-1", kind: "operation", text: "查驗" },
    { node_id: "step-2", kind: "operation", text: "尚未填寫" },
  ],
  scenarios: [
    {
      scenario_id: "scenario-1",
      name: "USB 情境",
      excluded: false,
      nodes: [
        { node_id: "node-1", kind: "operation", text: "操作" },
        { node_id: "node-2", kind: "result", text: "通過", result_type: "pass" },
      ],
      connections: [
        {
          connection_id: "conn-1",
          source_node_id: "node-1",
          target_node_id: "node-2",
          source_handle: "right",
          target_handle: "left",
        },
      ],
    },
  ],
});

describe("檢測作業問題清單的導向按鈕", () => {
  it("欄位、工具、判定與期間問題都是可按下的導向項目", async () => {
    const onLocate = vi.fn();
    const field = problem(
      "field_value_missing",
      "errors.inspectionWork.completionFieldValueMissing",
      "field",
      ["field-1"],
    );
    field.problem.params = { name: "委託單位" };
    const tools = problem(
      "tools_unconfirmed",
      "errors.inspectionWork.completionToolsUnconfirmed",
      "work",
      ["work-1"],
    );
    const judgment = problem(
      "judgment_single_mismatch",
      "errors.inspectionWork.singleScenarioMismatch",
      "scenario",
      ["scenario-1"],
      "scenario-1",
    );
    const period = problem(
      "period_missing",
      "errors.inspectionWork.completionPeriodMissing",
      "work",
      ["work-1"],
    );
    const node = problem("operation_blank", "inspectionWork.flow.operationBlank", "node", [
      "step-2",
    ]);
    const scenario = problem(
      "scenario_name_blank",
      "errors.inspectionWork.completionScenarioNameBlank",
      "scenario",
      ["scenario-1"],
      "scenario-1",
    );
    const user = userEvent.setup();

    render(
      <InspectionWorkProblemsContent
        structure={structure}
        problems={[field, tools, judgment, period, node, scenario]}
        onLocate={onLocate}
      />,
    );

    await user.click(screen.getByRole("button", { name: /欄位「委託單位」的值尚未填寫/ }));
    await user.click(
      screen.getByRole("button", { name: /工具狀態尚未確認，完成檢測前必須先確認/ }),
    );
    await user.click(screen.getByRole("button", { name: /唯一情境到達的結果與作業判定不一致/ }));
    await user.click(screen.getByRole("button", { name: /尚未設定有效的作業期間/ }));
    await user.click(screen.getByRole("button", { name: /操作內容尚未填寫/ }));
    await user.click(screen.getByRole("button", { name: /參與情境的名稱尚未填寫/ }));

    expect(onLocate.mock.calls.map(([entry]) => entry)).toEqual([
      field,
      tools,
      judgment,
      period,
      node,
      scenario,
    ]);
  });

  it("沒有修正目標的工作層級問題保持可讀但不按下", () => {
    render(
      <InspectionWorkProblemsContent
        structure={structure}
        problems={[
          problem("scenario_missing", "errors.inspectionWork.completionScenarioRequired", "work", [
            "work-1",
          ]),
        ]}
        onLocate={vi.fn()}
      />,
    );

    const dialog = screen.getByRole("dialog", { name: "檢測作業問題" });
    expect(within(dialog).getByText("完成檢測需要至少一個目前參與情境")).toBeInTheDocument();
    expect(
      within(dialog).queryByRole("button", { name: /完成檢測需要至少一個目前參與情境/ }),
    ).not.toBeInTheDocument();
  });

  it("欄位定義已不存在時該列保持可讀但不再假裝能導向", () => {
    const field = problem(
      "field_value_missing",
      "errors.inspectionWork.completionFieldValueMissing",
      "field",
      ["field-9"],
    );
    field.problem.params = { name: "已刪除欄位" };

    render(
      <InspectionWorkProblemsContent
        structure={structure}
        fields={{
          project_id: "project-1",
          test_item_id: "6.1.1",
          target: "UAV",
          revision: 1,
          common_fields: [{ field_id: "field-1", name: "現存欄位", value: "", references: [] }],
          scenario_fields: [],
        }}
        problems={[field]}
        onLocate={vi.fn()}
      />,
    );

    const dialog = screen.getByRole("dialog", { name: "檢測作業問題" });
    expect(dialog).toHaveTextContent("欄位「已刪除欄位」的值尚未填寫");
    expect(
      within(dialog).queryByRole("button", { name: /欄位「已刪除欄位」的值尚未填寫/ }),
    ).not.toBeInTheDocument();
  });
});
