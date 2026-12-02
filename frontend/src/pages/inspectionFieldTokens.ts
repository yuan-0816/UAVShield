/** Structured inline tokens inside operation and result texts (tickets 11, 17).

  Texts stay plain strings on the contract. A reference is written as
  `` + kind + `:` + stable id + `` using private-use characters
  that cannot be typed as ordinary text, so manually braced text such as
  `{名稱}` never resolves to a reference. Kind `f` carries a project field
  id, kind `g` carries a report figure group id. Segments are the editing
  view: text runs stay editable, a token is one indivisible unit.
*/

export const FIELD_TOKEN_START = "";
export const FIELD_TOKEN_END = "";

const TOKEN_ID_SOURCE = `[^${FIELD_TOKEN_START}${FIELD_TOKEN_END}]+`;
const FIELD_TOKEN_SOURCE = `${FIELD_TOKEN_START}f:(${TOKEN_ID_SOURCE})${FIELD_TOKEN_END}`;
const FIGURE_TOKEN_SOURCE = `${FIELD_TOKEN_START}g:(${TOKEN_ID_SOURCE})${FIELD_TOKEN_END}`;
const TOKEN_SOURCE = `${FIELD_TOKEN_START}([fg]):(${TOKEN_ID_SOURCE})${FIELD_TOKEN_END}`;

export type FieldSegment =
  | { type: "text"; value: string }
  | { type: "field"; fieldId: string }
  | { type: "figure"; groupId: string };

/** Where a field definition lives: shared by the test item or by one scenario. */
export type FieldValueScope = { kind: "common" } | { kind: "scenario"; scenarioId: string };

/** One selectable field in an insert menu, in creation order. */
export type FieldOption = { field_id: string; name: string };

/** Field names follow the same limit on both client and server. */
export const MAX_FIELD_NAME_LENGTH = 100;

/** Split a stored text into alternating text runs and indivisible tokens.

  The result always starts and ends with a text run (possibly empty) so the
  editor can place a caret before the first and after the last token.
*/
export function parseFieldText(text: string): FieldSegment[] {
  const segments: FieldSegment[] = [];
  const pattern = new RegExp(TOKEN_SOURCE, "g");
  let cursor = 0;
  let match = pattern.exec(text);
  while (match !== null) {
    segments.push({ type: "text", value: text.slice(cursor, match.index) });
    if (match[1] === "g") {
      segments.push({ type: "figure", groupId: match[2] ?? "" });
    } else {
      segments.push({ type: "field", fieldId: match[2] ?? "" });
    }
    cursor = match.index + match[0].length;
    match = pattern.exec(text);
  }
  segments.push({ type: "text", value: text.slice(cursor) });
  return segments;
}

/** Write segments back into the stored string form. */
export function serializeFieldSegments(segments: FieldSegment[]): string {
  return segments
    .map((segment) => {
      if (segment.type === "text") {
        return segment.value;
      }
      if (segment.type === "figure") {
        return `${FIELD_TOKEN_START}g:${segment.groupId}${FIELD_TOKEN_END}`;
      }
      return `${FIELD_TOKEN_START}f:${segment.fieldId}${FIELD_TOKEN_END}`;
    })
    .join("");
}

/** Every field id referenced by structured tokens, in order of appearance. */
export function fieldIdsIn(text: string): string[] {
  const ids: string[] = [];
  const pattern = new RegExp(FIELD_TOKEN_SOURCE, "g");
  let match = pattern.exec(text);
  while (match !== null) {
    ids.push(match[1] ?? "");
    match = pattern.exec(text);
  }
  return ids;
}

/** Every figure group id referenced by structured tokens, in order. */
export function figureIdsIn(text: string): string[] {
  const ids: string[] = [];
  const pattern = new RegExp(FIGURE_TOKEN_SOURCE, "g");
  let match = pattern.exec(text);
  while (match !== null) {
    ids.push(match[1] ?? "");
    match = pattern.exec(text);
  }
  return ids;
}
