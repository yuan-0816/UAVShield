export type Selection =
  | { kind: "info" }
  | { kind: "chapter"; index: number }
  | { kind: "testItem"; chapterIndex: number; itemIndex: number };

export function sameSelection(left: Selection, right: Selection): boolean {
  if (left.kind === "info" || right.kind === "info") {
    return left.kind === right.kind;
  }
  if (left.kind === "chapter" && right.kind === "chapter") {
    return left.index === right.index;
  }
  if (left.kind === "testItem" && right.kind === "testItem") {
    return left.chapterIndex === right.chapterIndex && left.itemIndex === right.itemIndex;
  }
  return false;
}

export function chapterIndexOf(selection: Selection): number | null {
  if (selection.kind === "chapter") {
    return selection.index;
  }
  if (selection.kind === "testItem") {
    return selection.chapterIndex;
  }
  return null;
}

export function selectionForPath(path: string): Selection {
  const chapterMatch = /^chapters\.(\d+)/.exec(path);
  if (chapterMatch === null) {
    return { kind: "info" };
  }
  const chapterIndex = Number(chapterMatch[1]);
  const itemMatch = /^chapters\.\d+\.test_items\.(\d+)/.exec(path);
  if (itemMatch === null) {
    return { kind: "chapter", index: chapterIndex };
  }
  return {
    kind: "testItem",
    chapterIndex,
    itemIndex: Number(itemMatch[1]),
  };
}
