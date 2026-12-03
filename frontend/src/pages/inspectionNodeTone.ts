import type { InspectionCanvasNode, InspectionResultType } from "../api/inspectionWork";

const RESULT_TONE: Record<InspectionResultType, string> = {
  pass: "result-pass",
  fail: "result-fail",
  not_applicable: "result-not-applicable",
};

/** Card classes a content node applies: base kind plus its optional tone.

  Operation and decision always carry a tone; a result carries one only once its
  result type is known, so an untyped result keeps the neutral card background.
  */
export function nodeToneClass(
  kind: InspectionCanvasNode["kind"],
  resultType: InspectionResultType | null,
): string {
  const base = `inspection-canvas-node inspection-canvas-node--${kind}`;
  if (kind === "operation") {
    return `${base} inspection-canvas-node--tone-operation`;
  }
  if (kind === "decision") {
    return `${base} inspection-canvas-node--tone-decision`;
  }
  if (resultType === null) {
    return base;
  }
  return `${base} inspection-canvas-node--tone-${RESULT_TONE[resultType]}`;
}
