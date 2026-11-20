import { useRef, useState } from "react";

/** Local editing state of one text control (ticket 28, extended by the code
  review round 2 fix to every workbench text input): keystrokes stay in this
  control, so typing never re-renders the canvas; blur commits the burst into
  the structure (or the local page state) and the unified autosave coordinator
  schedules the save. IME composition is protected: while a composition is open
  nothing commits, no cursor tracking runs, and a blur that arrives
  mid-composition waits for compositionend instead of interrupting the
  candidate window. */
export type NodeTextDraft = {
  /** The local draft while editing, the source text otherwise. */
  displayed: string;
  change: (next: string) => void;
  /** Commit the burst: the edit first, then the autosave schedule. */
  blur: () => void;
  /** A discrete command (field insert/remove) replaces the text outright. */
  applyExternal: (next: string) => void;
  compositionStart: () => void;
  compositionEnd: () => void;
  /** True while an IME composition is open; guards cursor tracking. */
  isComposing: () => boolean;
};

export function useNodeTextDraft(
  value: string,
  onEdit: (next: string) => void,
  /** Called with the text that was committed, even when nothing changed. */
  onCommit: (committed: string) => void,
): NodeTextDraft {
  const [draft, setDraft] = useState<string | null>(null);
  const composingRef = useRef(false);
  const blurPendingRef = useRef(false);

  function commit(): void {
    const committed = draft ?? value;
    if (draft !== null && draft !== value) {
      onEdit(draft);
    }
    setDraft(null);
    onCommit(committed);
  }

  return {
    displayed: draft ?? value,
    change: (next: string) => setDraft(next),
    blur: () => {
      if (composingRef.current) {
        blurPendingRef.current = true;
        return;
      }
      commit();
    },
    applyExternal: (next: string) => {
      setDraft(null);
      onEdit(next);
      onCommit(next);
    },
    compositionStart: () => {
      composingRef.current = true;
    },
    compositionEnd: () => {
      composingRef.current = false;
      if (blurPendingRef.current) {
        blurPendingRef.current = false;
        commit();
      }
    },
    isComposing: () => composingRef.current,
  };
}

/** The shared control props of one draft, ready to spread onto a native or an
  antd `Input`: value, change, blur commit and the IME composition guards. */
export function draftInputProps(draft: NodeTextDraft): {
  value: string;
  onChange: (event: { target: { value: string } }) => void;
  onBlur: () => void;
  onCompositionStart: () => void;
  onCompositionEnd: () => void;
} {
  return {
    value: draft.displayed,
    onChange: (event) => draft.change(event.target.value),
    onBlur: draft.blur,
    onCompositionStart: draft.compositionStart,
    onCompositionEnd: draft.compositionEnd,
  };
}
