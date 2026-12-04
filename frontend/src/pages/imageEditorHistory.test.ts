import { describe, expect, it } from "vitest";

import {
  HISTORY_LIMIT,
  emptyHistory,
  recordHistory,
  redoHistory,
  undoHistory,
} from "./imageEditorHistory";
import {
  defaultEditState,
  editStatesEqual,
  normalizeEditState,
  type EditState,
} from "./imageEditState";

function state(rotation = 0): EditState {
  return { ...defaultEditState(800, 600), rotation };
}

describe("編輯器復原與重做", () => {
  it("記錄一次手勢的起始狀態並清空重做", () => {
    const history = recordHistory(emptyHistory(), state());

    expect(history.undo).toHaveLength(1);
    expect(history.redo).toHaveLength(0);
  });

  it("復原回到上一個狀態，並把目前狀態放到重做", () => {
    const previous = state();
    const current = state(90);
    const result = undoHistory(recordHistory(emptyHistory(), previous), current);

    expect(result).not.toBeNull();
    expect(editStatesEqual(result!.state, previous)).toBe(true);
    expect(result!.history.undo).toHaveLength(0);
    expect(editStatesEqual(result!.history.redo[0]!, current)).toBe(true);

    const redone = redoHistory(result!.history, result!.state);
    expect(redone).not.toBeNull();
    expect(editStatesEqual(redone!.state, normalizeEditState(current))).toBe(true);
    expect(redone!.history.redo).toHaveLength(0);
  });

  it("沒有可復原或重做的狀態時回傳 null", () => {
    expect(undoHistory(emptyHistory(), state())).toBeNull();
    expect(redoHistory(emptyHistory(), state())).toBeNull();
  });

  it("復原堆疊最多保留固定筆數", () => {
    let history = emptyHistory();
    for (let index = 0; index < HISTORY_LIMIT + 5; index += 1) {
      history = recordHistory(history, state(index));
    }

    expect(history.undo).toHaveLength(HISTORY_LIMIT);
    // The oldest entries fall off; the newest base stays on top.
    expect(editStatesEqual(history.undo[history.undo.length - 1]!, state(HISTORY_LIMIT + 4))).toBe(
      true,
    );
  });
});
