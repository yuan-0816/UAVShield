import type { InspectionTestItemNav, InspectionWorkTarget } from "../api/inspectionWork";

/** 合法的複製來源：只有「分離 ↔ 共同」方向成立，兩份分離作業互不為來源。

  由複製入口與對話框共用同一份判定，「選單要不要出現」與「點了有沒有對話框」
  不會各自漂移（票 35）。 */
export function legalSources(
  item: InspectionTestItemNav,
  destination: InspectionWorkTarget,
): InspectionWorkTarget[] {
  const existing = new Set(item.works.map((work) => work.target));
  const candidates: InspectionWorkTarget[] =
    destination === "UAV_GCS" ? ["UAV", "GCS"] : ["UAV_GCS"];
  return candidates.filter((candidate) => existing.has(candidate));
}
