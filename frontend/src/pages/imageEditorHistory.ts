import { normalizeEditState, type EditState } from "./imageEditState";

/** In-memory undo and redo stack of one editor session (not persisted). */

export const HISTORY_LIMIT = 100;

export type EditorHistory = {
  undo: EditState[];
  redo: EditState[];
};

export function emptyHistory(): EditorHistory {
  return { undo: [], redo: [] };
}

/** Record the state a gesture started from and drop any redo branch. */
export function recordHistory(history: EditorHistory, base: EditState): EditorHistory {
  return {
    undo: [...history.undo, base].slice(-HISTORY_LIMIT),
    redo: [],
  };
}

/** Restore the previous state, moving the current one onto the redo stack. */
export function undoHistory(
  history: EditorHistory,
  current: EditState,
): { history: EditorHistory; state: EditState } | null {
  const previous = history.undo[history.undo.length - 1];
  if (previous === undefined) {
    return null;
  }
  return {
    history: {
      undo: history.undo.slice(0, -1),
      redo: [current, ...history.redo].slice(0, HISTORY_LIMIT),
    },
    state: normalizeEditState(previous),
  };
}

/** Restore the next redo state, moving the current one back onto undo. */
export function redoHistory(
  history: EditorHistory,
  current: EditState,
): { history: EditorHistory; state: EditState } | null {
  const next = history.redo[0];
  if (next === undefined) {
    return null;
  }
  return {
    history: {
      undo: [...history.undo, current].slice(-HISTORY_LIMIT),
      redo: history.redo.slice(1),
    },
    state: normalizeEditState(next),
  };
}
