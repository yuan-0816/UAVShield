import { describe, expect, it } from "vitest";

import type { InspectionCanvasNode, InspectionScenario } from "../api/inspectionWork";
import {
  canRedoCanvasHistory,
  canUndoCanvasHistory,
  emptyCanvasHistory,
  recordCanvasHistory,
  redoCanvasHistory,
  undoCanvasHistory,
  type CanvasHistory,
} from "./inspectionCanvasHistory";
import type { WorkStructure } from "./inspectionCanvasLayout";

function node(id: string, text: string): InspectionCanvasNode {
  return { node_id: id, kind: "operation", text };
}

function structureWith(nodes: InspectionCanvasNode[]): WorkStructure {
  const scenario: InspectionScenario = {
    scenario_id: "scenario-1",
    name: "情境一",
    fields: {},
    field_values: {},
    excluded: false,
    nodes,
    connections: [],
    answers: {},
  };
  return { common_steps: [], scenarios: [scenario] };
}

function firstScenarioTexts(structure: WorkStructure): string[] {
  const scenario = structure.scenarios[0];
  if (scenario === undefined) {
    return [];
  }
  return scenario.nodes.map((entry) => entry.text);
}

describe("畫布復原歷史", () => {
  it("新歷史沒有可復原或可重做項目", () => {
    const history = emptyCanvasHistory<WorkStructure>();
    expect(canUndoCanvasHistory(history)).toBe(false);
    expect(canRedoCanvasHistory(history)).toBe(false);
    expect(undoCanvasHistory(history)).toBeNull();
    expect(redoCanvasHistory(history)).toBeNull();
  });

  it("復原回到前快照並把項目移到可重做堆疊", () => {
    const before = structureWith([node("n1", "步驟內容")]);
    const after = structureWith([]);
    let history: CanvasHistory<WorkStructure> = recordCanvasHistory(
      emptyCanvasHistory<WorkStructure>(),
      { before, after },
    );

    const undone = undoCanvasHistory(history);
    expect(undone).not.toBeNull();
    expect(undone?.entry.after).toBe(after);
    expect(firstScenarioTexts(undone!.entry.before)).toEqual(["步驟內容"]);
    history = undone!.history;
    expect(canUndoCanvasHistory(history)).toBe(false);
    expect(canRedoCanvasHistory(history)).toBe(true);

    const redone = redoCanvasHistory(history);
    expect(redone).not.toBeNull();
    expect(firstScenarioTexts(redone!.entry.after)).toEqual([]);
    expect(redone!.history).toEqual(
      recordCanvasHistory(emptyCanvasHistory<WorkStructure>(), { before, after }),
    );
    expect(canUndoCanvasHistory(redone!.history)).toBe(true);
  });

  it("復原與重做依後進先出交錯進行", () => {
    const step0 = structureWith([]);
    const step1 = structureWith([node("n1", "一")]);
    const step2 = structureWith([node("n1", "一"), node("n2", "二")]);
    let history = recordCanvasHistory(emptyCanvasHistory<WorkStructure>(), {
      before: step0,
      after: step1,
    });
    history = recordCanvasHistory(history, { before: step1, after: step2 });
    expect(canUndoCanvasHistory(history)).toBe(true);

    const first = undoCanvasHistory(history);
    expect(firstScenarioTexts(first!.entry.before)).toEqual(["一"]);
    const second = undoCanvasHistory(first!.history);
    expect(firstScenarioTexts(second!.entry.before)).toEqual([]);
    expect(canUndoCanvasHistory(second!.history)).toBe(false);

    const firstRedo = redoCanvasHistory(second.history);
    expect(firstScenarioTexts(firstRedo!.entry.after)).toEqual(["一"]);
    const secondRedo = redoCanvasHistory(firstRedo!.history);
    expect(firstScenarioTexts(secondRedo!.entry.after)).toEqual(["一", "二"]);
    expect(canRedoCanvasHistory(secondRedo.history)).toBe(false);
  });

  it("復原後記錄新命令會清除重做堆疊", () => {
    const step0 = structureWith([]);
    const step1 = structureWith([node("n1", "一")]);
    const step2 = structureWith([node("n1", "一"), node("n2", "二")]);
    const diverged = structureWith([node("n9", "另一條")]);
    let history = recordCanvasHistory(emptyCanvasHistory<WorkStructure>(), {
      before: step0,
      after: step1,
    });
    history = recordCanvasHistory(history, { before: step1, after: step2 });
    history = undoCanvasHistory(history)!.history;
    history = recordCanvasHistory(history, { before: step0, after: diverged });

    expect(canRedoCanvasHistory(history)).toBe(false);
    expect(redoCanvasHistory(history)).toBeNull();
    expect(firstScenarioTexts(undoCanvasHistory(history)!.entry.before)).toEqual([]);
  });

  it("前後快照保存被刪除的節點資料引用供復原使用", () => {
    const before = structureWith([node("n1", "將被刪除"), node("n2", "保留")]);
    const after = structureWith([node("n2", "保留")]);
    const history = recordCanvasHistory(emptyCanvasHistory<WorkStructure>(), { before, after });

    const undone = undoCanvasHistory(history);
    const restored = undone!.entry.before;
    const deleted = restored.scenarios[0]?.nodes.find((entry) => entry.node_id === "n1");
    expect(deleted?.text).toBe("將被刪除");
  });
});
