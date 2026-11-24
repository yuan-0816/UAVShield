/** 作業與專案的儲存狀態共用四態（票 35）：頁首標籤與作業頁標籤必須一致。 */
export type SaveState = "saved" | "saving" | "unsaved" | "failed";

/** 四態 → AntD Tag 配色；狀態永遠只用顏色與文字同時表達。 */
export function saveStateTagColor(
  state: SaveState,
): "success" | "error" | "processing" | "warning" {
  if (state === "saved") return "success";
  if (state === "failed") return "error";
  if (state === "saving") return "processing";
  return "warning";
}
