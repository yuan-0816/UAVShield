import type { TFunction } from "i18next";

/** Human-readable byte size shared by the material row and the photo viewer. */
export function formatMaterialSize(t: TFunction, bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return t("inspectionWork.materials.sizeMegabytes", {
      value: (bytes / (1024 * 1024)).toFixed(1),
    });
  }
  if (bytes >= 1024) {
    return t("inspectionWork.materials.sizeKilobytes", { value: (bytes / 1024).toFixed(1) });
  }
  return t("inspectionWork.materials.sizeBytes", { value: bytes });
}
