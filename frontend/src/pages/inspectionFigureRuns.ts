/** Presentation grouping of read-only figure references.

  A run is a group of directly adjacent figure atoms. Only the first atom of a
  run carries the "如圖" lead; each following atom is joined by a plain "、"
  drawn at the end of the previous atom. Keeping the separator with the chip it
  follows stops a wrapped line from starting with "、", while the prefix and its
  number share one nowrap unit.

  Any other node between two figure atoms (text, whitespace, a field atom or a
  paragraph break) ends the run, so the next figure starts its own "如圖".
*/

import type { JSONContent } from "@tiptap/core";

import { STEP_TEXT_FIGURE_NODE } from "./inspectionStepText";

export type FigureRunPosition = {
  /** First atom of the run, so it carries the "如圖" lead. */
  first: boolean;
  /** Another figure atom follows, so this atom carries the trailing "、". */
  trailingSeparator: boolean;
};

export function figureRunPosition(
  previousType: string | null,
  nextType: string | null,
): FigureRunPosition {
  return {
    first: previousType !== STEP_TEXT_FIGURE_NODE,
    trailingSeparator: nextType === STEP_TEXT_FIGURE_NODE,
  };
}

/** Run position of every node of one paragraph; null for non-figure nodes. */
export function figureRunPositions(
  content: readonly JSONContent[],
): Array<FigureRunPosition | null> {
  return content.map((node, index) =>
    node.type === STEP_TEXT_FIGURE_NODE
      ? figureRunPosition(content[index - 1]?.type ?? null, content[index + 1]?.type ?? null)
      : null,
  );
}
