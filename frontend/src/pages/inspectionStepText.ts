/** Lossless conversion between a stored step text and the editor document.

  The stored contract is a plain string (ADR-0036): a field reference is
  `U+E000` + `f:` + field id + `U+E001`, a figure reference is `U+E000` +
  `g:` + figure group id + `U+E001`. The editor document is one paragraph per
  line; every token becomes one indivisible inline atom. Parsing then
  serializing must return the exact same string, including unknown ids.
*/

import type { JSONContent } from "@tiptap/core";

import { parseFieldText, FIELD_TOKEN_END, FIELD_TOKEN_START } from "./inspectionFieldTokens";

export const STEP_TEXT_FIELD_NODE = "fieldRef";
export const STEP_TEXT_FIGURE_NODE = "figureRef";

/** Split a stored text into one editor paragraph per line. */
export function stepTextToDoc(text: string): JSONContent {
  return {
    type: "doc",
    content: text.split("\n").map((line) => {
      const content: JSONContent[] = [];
      for (const segment of parseFieldText(line)) {
        if (segment.type === "text") {
          if (segment.value !== "") {
            content.push({ type: "text", text: segment.value });
          }
        } else if (segment.type === "field") {
          content.push({ type: STEP_TEXT_FIELD_NODE, attrs: { fieldId: segment.fieldId } });
        } else {
          content.push({ type: STEP_TEXT_FIGURE_NODE, attrs: { groupId: segment.groupId } });
        }
      }
      return content.length > 0 ? { type: "paragraph", content } : { type: "paragraph" };
    }),
  };
}

/** Write the editor document back into the stored token string. */
export function docToStepText(doc: JSONContent): string {
  return (doc.content ?? []).map(paragraphToText).join("\n");
}

function paragraphToText(paragraph: JSONContent): string {
  return (paragraph.content ?? [])
    .map((node) => {
      if (node.type === "text") {
        return node.text ?? "";
      }
      if (node.type === "hardBreak") {
        return "\n";
      }
      if (node.type === STEP_TEXT_FIELD_NODE) {
        return token("f", String(node.attrs?.["fieldId"] ?? ""));
      }
      if (node.type === STEP_TEXT_FIGURE_NODE) {
        return token("g", String(node.attrs?.["groupId"] ?? ""));
      }
      return "";
    })
    .join("");
}

function token(kind: "f" | "g", id: string): string {
  return `${FIELD_TOKEN_START}${kind}:${id}${FIELD_TOKEN_END}`;
}
