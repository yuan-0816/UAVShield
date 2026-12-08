import { describe, expect, it } from "vitest";

import type { CompletionProblem } from "../api/inspectionWork";
import { normalizeWorkStructure } from "./inspectionCanvasLayout";
import { serializeFieldSegments } from "./inspectionFieldTokens";
import type { FlowProblem } from "./inspectionFlowProblems";
import {
  composeInspectionWorkProblems,
  fieldNavigationScope,
  hasCanvasTarget,
  inspectionWorkProblemId,
  workProblemTarget,
} from "./inspectionWorkProblems";

function flow(
  problemType: FlowProblem["problem_type"],
  scenarioId: string | null,
  elementKind: FlowProblem["element_kind"],
  elementIds: string[],
): FlowProblem {
  return {
    problem_type: problemType,
    message_key: `inspectionWork.flow.${problemType}`,
    params: {},
    scenario_id: scenarioId,
    element_kind: elementKind,
    element_ids: elementIds,
  };
}

function gap(
  problemType: CompletionProblem["problem_type"],
  scenarioId: string | null | undefined,
  elementKind: CompletionProblem["element_kind"],
  elementIds: string[],
  messageKey = `errors.inspectionWork.${problemType}`,
): CompletionProblem {
  return {
    problem_type: problemType,
    message_key: messageKey,
    params: {},
    scenario_id: scenarioId,
    element_kind: elementKind,
    element_ids: elementIds,
  };
}

describe("檢測作業問題身分", () => {
  it("同一問題類型、情境、元素種類與元素集合得到同一身分，元素順序不影響", () => {
    const forward = gap("connection_cycle", "scenario-1", "connection", ["conn-1", "conn-2"]);
    const reversed = gap("connection_cycle", "scenario-1", "connection", ["conn-2", "conn-1"]);

    expect(inspectionWorkProblemId(forward)).toBe(inspectionWorkProblemId(reversed));
  });

  it("問題類型、情境、元素種類或元素集合不同就是不同問題", () => {
    const base = gap("operation_blank", "scenario-1", "node", ["node-1"]);
    const identity = inspectionWorkProblemId(base);

    expect(
      inspectionWorkProblemId(gap("result_unreachable", "scenario-1", "node", ["node-1"])),
    ).not.toBe(identity);
    expect(
      inspectionWorkProblemId(gap("operation_blank", "scenario-2", "node", ["node-1"])),
    ).not.toBe(identity);
    expect(
      inspectionWorkProblemId(gap("operation_blank", "scenario-1", "connection", ["node-1"])),
    ).not.toBe(identity);
    expect(
      inspectionWorkProblemId(gap("operation_blank", "scenario-1", "node", ["node-2"])),
    ).not.toBe(identity);
  });

  it("缺少情境與空元素集合仍有穩定身分", () => {
    const first = gap("tools_unconfirmed", null, "work", []);
    const second = gap("tools_unconfirmed", undefined, "work", []);

    expect(inspectionWorkProblemId(first)).toBe(inspectionWorkProblemId(second));
  });
});

describe("統一檢測作業問題清單", () => {
  it("即時流程問題在前、完成缺漏在後，並保留各自順序", () => {
    const flowProblems = [
      flow("operation_blank", "scenario-1", "node", ["node-1"]),
      flow("result_missing", "scenario-1", "scenario", ["scenario-1"]),
    ];
    const gaps = [
      gap("tools_unconfirmed", null, "work", ["work-1"]),
      gap("period_missing", null, "work", ["work-1"]),
    ];

    const problems = composeInspectionWorkProblems(flowProblems, gaps);

    expect(problems.map((entry) => entry.problem.problem_type)).toEqual([
      "operation_blank",
      "result_missing",
      "tools_unconfirmed",
      "period_missing",
    ]);
    expect(problems.map((entry) => entry.origin)).toEqual([
      "flow",
      "flow",
      "completion",
      "completion",
    ]);
  });

  it("完成缺漏與即時流程問題重複時只留即時項目，不重複計數", () => {
    const live = flow("operation_blank", "scenario-1", "node", ["node-1"]);
    const duplicateGap = gap("operation_blank", "scenario-1", "node", ["node-1"]);

    const problems = composeInspectionWorkProblems(
      [live],
      [duplicateGap, gap("period_missing", null, "work", ["work-1"])],
    );

    expect(problems).toHaveLength(2);
    expect(problems[0]?.origin).toBe("flow");
    expect(problems[0]?.problem.message_key).toBe("inspectionWork.flow.operation_blank");
    expect(problems[1]?.problem.problem_type).toBe("period_missing");
  });

  it("同來源內的重複項目也只保留第一個", () => {
    const problems = composeInspectionWorkProblems(
      [
        flow("operation_blank", "scenario-1", "node", ["node-1"]),
        flow("operation_blank", "scenario-1", "node", ["node-1"]),
      ],
      [
        gap("period_missing", null, "work", ["work-1"]),
        gap("period_missing", null, "work", ["work-1"]),
      ],
    );

    expect(problems.map((entry) => entry.problem.problem_type)).toEqual([
      "operation_blank",
      "period_missing",
    ]);
  });

  it("流程問題一律歸在畫布脈絡，完成缺漏保留原本的修正位置", () => {
    const problems = composeInspectionWorkProblems(
      [flow("operation_blank", "scenario-1", "node", ["node-1"])],
      [
        gap("field_value_missing", "scenario-1", "field", ["field-1"]),
        gap("judgment_single_mismatch", "scenario-1", "scenario", ["scenario-1"]),
        gap("period_missing", null, "work", ["work-1"]),
      ],
    );

    expect(problems.map((entry) => entry.context)).toEqual([
      "canvas",
      "canvas",
      "judgment",
      "period",
    ]);
  });
});

describe("可定位到畫布的檢測作業問題", () => {
  const structure = normalizeWorkStructure({
    common_steps: [
      {
        node_id: "step-1",
        kind: "operation",
        text: serializeFieldSegments([
          { type: "text", value: "檢視" },
          { type: "field", fieldId: "field-1" },
        ]),
        figure_groups: [{ group_id: "group-1", layout: "single", caption: "", usages: [] }],
      },
    ],
    scenarios: [
      {
        scenario_id: "scenario-1",
        name: "情境",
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

  it("節點、連線、欄位引用與圖組問題都能定位", () => {
    expect(
      hasCanvasTarget(structure, gap("operation_blank", "scenario-1", "node", ["node-1"])),
    ).toBe(true);
    expect(
      hasCanvasTarget(structure, gap("connection_cycle", "scenario-1", "connection", ["conn-1"])),
    ).toBe(true);
    expect(
      hasCanvasTarget(structure, gap("field_value_missing", "scenario-1", "field", ["field-1"])),
    ).toBe(true);
    expect(
      hasCanvasTarget(structure, gap("figure_caption_required", null, "figure_group", ["group-1"])),
    ).toBe(true);
  });

  it("沒有畫布元素可選的工作、情境與未引用欄位問題保持唯讀", () => {
    expect(hasCanvasTarget(structure, gap("tools_unconfirmed", null, "work", ["work-1"]))).toBe(
      false,
    );
    expect(
      hasCanvasTarget(
        structure,
        gap("scenario_name_blank", "scenario-1", "scenario", ["scenario-1"]),
      ),
    ).toBe(false);
    expect(
      hasCanvasTarget(structure, gap("field_value_missing", "scenario-1", "field", ["field-9"])),
    ).toBe(false);
  });
});

describe("檢測作業問題的導向目標", () => {
  it("欄位問題導向欄位頁籤，並帶著欄位與情境識別", () => {
    expect(workProblemTarget(gap("field_value_missing", null, "field", ["field-1"]))).toEqual({
      kind: "field",
      fieldId: "field-1",
      scenarioId: null,
    });
    expect(
      workProblemTarget(gap("field_value_missing", "scenario-1", "field", ["field-1"])),
    ).toEqual({
      kind: "field",
      fieldId: "field-1",
      scenarioId: "scenario-1",
    });
  });

  it("缺少元素識別的欄位問題沒有可修正目標", () => {
    expect(workProblemTarget(gap("field_value_missing", null, "field", []))).toEqual({
      kind: "none",
    });
  });

  it("工具、期間與判定問題各自導向其他頁籤的區段", () => {
    expect(workProblemTarget(gap("tools_unconfirmed", null, "work", ["work-1"]))).toEqual({
      kind: "section",
      section: "tools",
      problemType: "tools_unconfirmed",
    });
    expect(workProblemTarget(gap("period_missing", null, "work", ["work-1"]))).toEqual({
      kind: "section",
      section: "period",
      problemType: "period_missing",
    });
    expect(workProblemTarget(gap("period_invalid", null, "work", ["work-1"]))).toEqual({
      kind: "section",
      section: "period",
      problemType: "period_invalid",
    });
  });

  it("工作層級與情境層級判定問題都導向判定區段，即使元素種類是情境也不走畫布", () => {
    expect(
      workProblemTarget(gap("judgment_single_mismatch", "scenario-1", "scenario", ["scenario-1"])),
    ).toEqual({
      kind: "section",
      section: "judgment",
      problemType: "judgment_single_mismatch",
    });
    expect(
      workProblemTarget(gap("judgment_na_result_pass", "scenario-1", "work", ["scenario-1"])),
    ).toEqual({
      kind: "section",
      section: "judgment",
      problemType: "judgment_na_result_pass",
    });
  });

  it("節點、連線、圖組與情境問題仍走既有畫布定位", () => {
    expect(workProblemTarget(gap("operation_blank", "scenario-1", "node", ["node-1"]))).toEqual({
      kind: "canvas",
    });
    expect(
      workProblemTarget(gap("connection_cycle", "scenario-1", "connection", ["conn-1"])),
    ).toEqual({ kind: "canvas" });
    expect(
      workProblemTarget(gap("figure_caption_required", null, "figure_group", ["group-1"])),
    ).toEqual({ kind: "canvas" });
    expect(
      workProblemTarget(gap("scenario_name_blank", "scenario-1", "scenario", ["scenario-1"])),
    ).toEqual({ kind: "canvas" });
  });

  it("沒有修正位置的工作層級問題保持唯讀", () => {
    expect(workProblemTarget(gap("scenario_missing", null, "work", ["work-1"]))).toEqual({
      kind: "none",
    });
  });
});

describe("欄位問題的欄位作用域", () => {
  const fields = {
    common_fields: [{ field_id: "shared-1" }],
    scenario_fields: [
      {
        scenario_id: "scenario-1",
        scenario_name: "情境",
        fields: [{ field_id: "scenario-1-only" }, { field_id: "shared-1" }],
      },
    ],
  };

  it("共用欄位優先於情境欄位，即使問題帶著情境識別", () => {
    expect(fieldNavigationScope(fields, "shared-1", "scenario-1")).toEqual({ kind: "common" });
  });

  it("只存在於情境的欄位解析到該情境", () => {
    expect(fieldNavigationScope(fields, "scenario-1-only", "scenario-1")).toEqual({
      kind: "scenario",
      scenarioId: "scenario-1",
    });
  });

  it("找不到定義的欄位或尚未載入欄位資料時不猜測作用域", () => {
    expect(fieldNavigationScope(fields, "missing", "scenario-1")).toBeNull();
    expect(fieldNavigationScope(fields, "shared-1", null)).toEqual({ kind: "common" });
    expect(fieldNavigationScope(undefined, "shared-1", "scenario-1")).toBeNull();
  });
});
