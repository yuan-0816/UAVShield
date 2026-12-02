/** Tiptap inline atoms for the step text editor.

  The document only needs paragraphs, text, a field reference atom and a figure
  reference atom (spec: no starter kit). Both atoms are indivisible and carry
  nothing but the stable id; values and numbers stay derived from the work, so
  every occurrence of the same field shows the same value.
*/

import { Node, mergeAttributes } from "@tiptap/core";
import { ReactNodeViewRenderer } from "@tiptap/react";

import { STEP_TEXT_FIELD_NODE, STEP_TEXT_FIGURE_NODE } from "./inspectionStepText";
import { FieldRefView, FigureRefView } from "./inspectionStepTextViews";

export const StepTextFieldRef = Node.create({
  name: STEP_TEXT_FIELD_NODE,
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  draggable: false,

  addAttributes() {
    return {
      fieldId: {
        default: null,
        parseHTML: (element: HTMLElement) => element.getAttribute("data-field-id"),
        renderHTML: (attributes: Record<string, unknown>) =>
          attributes["fieldId"] ? { "data-field-id": String(attributes["fieldId"]) } : {},
      },
    };
  },

  parseHTML() {
    return [{ tag: "span[data-field-id]" }];
  },

  renderHTML({ HTMLAttributes }: { HTMLAttributes: Record<string, unknown> }) {
    return ["span", mergeAttributes(HTMLAttributes, { "data-type": "field-ref" })];
  },

  addNodeView() {
    return ReactNodeViewRenderer(FieldRefView);
  },
});

export const StepTextFigureRef = Node.create({
  name: STEP_TEXT_FIGURE_NODE,
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  draggable: false,

  addAttributes() {
    return {
      groupId: {
        default: null,
        parseHTML: (element: HTMLElement) => element.getAttribute("data-group-id"),
        renderHTML: (attributes: Record<string, unknown>) =>
          attributes["groupId"] ? { "data-group-id": String(attributes["groupId"]) } : {},
      },
    };
  },

  parseHTML() {
    return [{ tag: "span[data-group-id]" }];
  },

  renderHTML({ HTMLAttributes }: { HTMLAttributes: Record<string, unknown> }) {
    return ["span", mergeAttributes(HTMLAttributes, { "data-type": "figure-ref" })];
  },

  addNodeView() {
    return ReactNodeViewRenderer(FigureRefView);
  },
});
