import type { InspectionCanvasNode, InspectionResultType } from "../api/inspectionWork";

/** 卡片底色色調：操作、判斷與三種結果狀態。 */
export type NodeTone =
  "operation" | "decision" | "result-pass" | "result-fail" | "result-not-applicable";

const RESULT_TONE: Record<InspectionResultType, NodeTone> = {
  pass: "result-pass",
  fail: "result-fail",
  not_applicable: "result-not-applicable",
};

/** 節點種類與結果狀態對應的色調；沒有色調的節點回傳 null。 */
export function nodeToneOf(
  kind: InspectionCanvasNode["kind"],
  resultType: InspectionResultType | null,
): NodeTone | null {
  if (kind === "operation") {
    return "operation";
  }
  if (kind === "decision") {
    return "decision";
  }
  return resultType === null ? null : RESULT_TONE[resultType];
}

/** 元件唯一需要套用的色調類別；沒有色調時回傳空字串。 */
export function nodeToneClass(
  kind: InspectionCanvasNode["kind"],
  resultType: InspectionResultType | null,
): string {
  const tone = nodeToneOf(kind, resultType);
  return tone === null ? "" : `inspection-canvas-node--tone-${tone}`;
}

/** 在既有類別後接上色調類別，避免元件自行拼接樣式名稱。 */
export function withNodeTone(
  className: string,
  kind: InspectionCanvasNode["kind"],
  resultType: InspectionResultType | null,
): string {
  const toneClass = nodeToneClass(kind, resultType);
  return toneClass === "" ? className : `${className} ${toneClass}`;
}
