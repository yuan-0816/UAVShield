/** Trigger rule for the inline slash menu.

  The menu opens only when the caret follows an authored `/` at a paragraph
  start or after whitespace. The same helper supplies the document position of
  that slash, so removing it later never depends on where the caret moved.
*/

import type { Editor } from "@tiptap/core";

/** Document position of the authored `/`, or null when it is no trigger. */
export function slashAnchorPosition(instance: Editor): number | null {
  const { selection } = instance.state;
  if (!selection.empty) {
    return null;
  }
  const { $from } = selection;
  if ($from.parent.type.name !== "paragraph") {
    return null;
  }
  const text = $from.parent.textBetween(0, $from.parentOffset, undefined, "\ufffc");
  if (!text.endsWith("/")) {
    return null;
  }
  const before = text.length > 1 ? (text[text.length - 2] ?? "") : "";
  if (before !== "" && !/\s/.test(before)) {
    return null;
  }
  return $from.pos - 1;
}

/** Paragraph start position of the caret, used to keep the menu inside one line. */
export function caretParagraphStart(instance: Editor): number {
  return instance.state.selection.$from.start();
}
