/** Page-session undo/redo history of canvas commands (ticket 09).

  Every entry stores the full before/after snapshots of one canvas command so
  an undo restores deleted nodes, connections, answers and field data intact.
  The history is plain component state: reloading or leaving the page drops it,
  and it never feeds the server — the last successfully saved work state stays
  untouched until the user runs another command.
*/

export type CanvasHistoryEntry<T> = { before: T; after: T };

export type CanvasHistory<T> = {
  past: readonly CanvasHistoryEntry<T>[];
  future: readonly CanvasHistoryEntry<T>[];
};

export function emptyCanvasHistory<T>(): CanvasHistory<T> {
  return { past: [], future: [] };
}

/** Append one command snapshot; recording invalidates the redo stack. */
export function recordCanvasHistory<T>(
  history: CanvasHistory<T>,
  entry: CanvasHistoryEntry<T>,
): CanvasHistory<T> {
  return { past: [...history.past, entry], future: [] };
}

export type CanvasHistoryStep<T> = {
  history: CanvasHistory<T>;
  entry: CanvasHistoryEntry<T>;
};

/** Move the newest command back to the redo stack and return its snapshot. */
export function undoCanvasHistory<T>(history: CanvasHistory<T>): CanvasHistoryStep<T> | null {
  const entry = history.past[history.past.length - 1];
  if (entry === undefined) {
    return null;
  }
  return {
    history: { past: history.past.slice(0, -1), future: [entry, ...history.future] },
    entry,
  };
}

/** Reapply the oldest undone command and move it back to the undo stack. */
export function redoCanvasHistory<T>(history: CanvasHistory<T>): CanvasHistoryStep<T> | null {
  const entry = history.future[0];
  if (entry === undefined) {
    return null;
  }
  return {
    history: { past: [...history.past, entry], future: history.future.slice(1) },
    entry,
  };
}

export function canUndoCanvasHistory<T>(history: CanvasHistory<T>): boolean {
  return history.past.length > 0;
}

export function canRedoCanvasHistory<T>(history: CanvasHistory<T>): boolean {
  return history.future.length > 0;
}
