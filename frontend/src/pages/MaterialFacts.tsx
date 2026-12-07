import { Tag } from "antd";
import { useTranslation } from "react-i18next";
import type { ReactNode } from "react";

import { formatMaterialSize } from "./inspectionMaterialFormat";

type MaterialFactsRecord = {
  original_filename: string;
  size_bytes: number;
  description: string;
};

/** Shared facts block: optional used badge, original name and size, description. */
export function MaterialFacts({
  variant,
  record,
  used,
  showDescription = true,
  showOriginal = true,
  extra,
}: {
  variant: "row" | "viewer";
  record: MaterialFactsRecord;
  used?: boolean;
  showDescription?: boolean;
  /** 照片列不佔空間顯示原始檔名，檢視器再顯示。 */
  showOriginal?: boolean;
  extra?: ReactNode;
}) {
  const { t } = useTranslation();
  const isViewer = variant === "viewer";
  const DescriptionTag: "p" | "span" = isViewer ? "p" : "span";
  return (
    <>
      <div
        className={
          isViewer ? "inspection-material-viewer__meta-line" : "inspection-material-row__meta"
        }
      >
        {used !== undefined && (
          <Tag color={used ? "success" : "default"}>
            {t(used ? "inspectionWork.materials.used" : "inspectionWork.materials.unused")}
          </Tag>
        )}
        {showOriginal && (
          <span>
            {t("inspectionWork.materials.originalName", { value: record.original_filename })}
          </span>
        )}
        <span>{formatMaterialSize(t, record.size_bytes)}</span>
        {extra}
      </div>
      {showDescription && (
        <DescriptionTag
          className={
            record.description === ""
              ? isViewer
                ? "inspection-material-viewer__description inspection-material-viewer__description--empty"
                : "inspection-material-row__description inspection-material-row__description--empty"
              : isViewer
                ? "inspection-material-viewer__description"
                : "inspection-material-row__description"
          }
        >
          {record.description === ""
            ? t("inspectionWork.materials.descriptionEmpty")
            : record.description}
        </DescriptionTag>
      )}
    </>
  );
}
