import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, Input, Progress, Tag } from "antd";
import type { TFunction } from "i18next";
import { useRef, useState, type ChangeEvent } from "react";
import { useTranslation } from "react-i18next";

import {
  fetchInspectionMaterials,
  inspectionMaterialContentUrl,
  updateInspectionMaterialDescription,
  uploadInspectionMaterial,
  type InspectionMaterialListResponse,
  type InspectionMaterialRecord,
  type InspectionWorkTarget,
} from "../api/inspectionWork";
import { translateApiError } from "../api/messages";

type MaterialsProps = {
  projectPath: string;
  testItemId: string;
  target: InspectionWorkTarget;
};

type UploadState = {
  phase: "idle" | "uploading" | "failed";
  percent: number;
  error: unknown;
};

type Kind = "photo" | "file";

function formatSize(t: TFunction, bytes: number): string {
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

function replaceRecord(
  list: InspectionMaterialListResponse,
  updated: InspectionMaterialRecord,
): InspectionMaterialListResponse {
  const bucket = updated.kind === "photo" ? "photos" : "files";
  return {
    ...list,
    [bucket]: list[bucket].map((record) =>
      record.material_id === updated.material_id ? updated : record,
    ),
  };
}

function MaterialRow({
  projectPath,
  testItemId,
  target,
  record,
  onUpdated,
}: MaterialsProps & {
  record: InspectionMaterialRecord;
  onUpdated: (r: InspectionMaterialRecord) => void;
}) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const kind: Kind = record.kind;
  const contentUrl = inspectionMaterialContentUrl(
    projectPath,
    testItemId,
    target,
    record.material_id,
  );

  async function saveDescription(): Promise<void> {
    if (saving) return;
    setSaving(true);
    setFailure(null);
    try {
      const updated = await updateInspectionMaterialDescription({
        path: projectPath,
        test_item_id: testItemId,
        target,
        material_id: record.material_id,
        description: draft,
      });
      onUpdated(updated);
      setEditing(false);
    } catch (error) {
      setFailure(translateApiError(t, error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <li>
      <span>{record.display_name}</span>
      {kind === "photo" && (
        <Tag color={record.used ? "success" : "default"}>
          {t(record.used ? "inspectionWork.materials.used" : "inspectionWork.materials.unused")}
        </Tag>
      )}
      <span>{formatSize(t, record.size_bytes)}</span>
      <span>{t("inspectionWork.materials.originalName", { value: record.original_filename })}</span>
      <a
        href={contentUrl}
        target="_blank"
        rel="noreferrer"
        download={kind === "file" ? record.original_filename : undefined}
      >
        {t(
          kind === "photo" ? "inspectionWork.materials.view" : "inspectionWork.materials.download",
        )}
      </a>
      {editing ? (
        <span>
          <Input
            value={draft}
            aria-label={t("inspectionWork.materials.descriptionLabel")}
            placeholder={t("inspectionWork.materials.descriptionPlaceholder")}
            onChange={(event) => setDraft(event.target.value)}
          />
          <Button loading={saving} onClick={() => void saveDescription()}>
            {t("inspectionWork.materials.saveDescription")}
          </Button>
          <Button
            onClick={() => {
              setEditing(false);
              setFailure(null);
            }}
          >
            {t("inspectionWork.materials.cancelEdit")}
          </Button>
          {failure !== null && (
            <Alert
              type="error"
              message={t("inspectionWork.materials.descriptionSaveFailed")}
              description={failure}
              showIcon
            />
          )}
        </span>
      ) : (
        <Button
          onClick={() => {
            setDraft(record.description);
            setEditing(true);
            setFailure(null);
          }}
        >
          {t("inspectionWork.materials.editDescription")}
        </Button>
      )}
    </li>
  );
}

export function ProjectInspectionWorkMaterials({
  projectPath,
  testItemId,
  target,
}: MaterialsProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const queryKey = ["inspection-materials", projectPath, testItemId, target];
  const materialsQuery = useQuery({
    queryKey,
    queryFn: () => fetchInspectionMaterials(projectPath, testItemId, target),
    retry: false,
  });
  const inputRef = useRef<HTMLInputElement>(null);
  const [upload, setUpload] = useState<UploadState>({
    phase: "idle",
    percent: 0,
    error: null,
  });

  function handleUpdated(updated: InspectionMaterialRecord): void {
    queryClient.setQueryData<InspectionMaterialListResponse>(queryKey, (current) =>
      current === undefined ? current : replaceRecord(current, updated),
    );
  }

  async function handleFileChange(event: ChangeEvent<HTMLInputElement>): Promise<void> {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file === undefined) return;
    setUpload({ phase: "uploading", percent: 0, error: null });
    try {
      await uploadInspectionMaterial({
        path: projectPath,
        testItemId,
        target,
        file,
        onProgress: (percent) =>
          setUpload((current) =>
            current.phase === "uploading" ? { ...current, percent } : current,
          ),
      });
      setUpload({ phase: "idle", percent: 100, error: null });
      await queryClient.invalidateQueries({ queryKey });
    } catch (error) {
      setUpload({ phase: "failed", percent: 0, error });
    }
  }

  const photos = materialsQuery.data?.photos ?? [];
  const files = materialsQuery.data?.files ?? [];

  return (
    <section aria-label={t("inspectionWork.materials.sectionLabel")}>
      <h4>{t("inspectionWork.materials.title")}</h4>
      <div>
        <input
          ref={inputRef}
          type="file"
          hidden
          onChange={(event) => void handleFileChange(event)}
        />
        <Button loading={upload.phase === "uploading"} onClick={() => inputRef.current?.click()}>
          {t("inspectionWork.materials.upload")}
        </Button>
        <span>{t("inspectionWork.materials.uploadHint")}</span>
      </div>
      {upload.phase === "uploading" && (
        <div>
          <p>{t("inspectionWork.materials.uploading", { value: upload.percent })}</p>
          <Progress
            percent={upload.percent}
            aria-label={t("inspectionWork.materials.uploading", { value: upload.percent })}
          />
        </div>
      )}
      {upload.phase === "failed" && (
        <Alert
          type="error"
          message={t("inspectionWork.materials.uploadFailed")}
          description={translateApiError(t, upload.error)}
          showIcon
        />
      )}
      {materialsQuery.isError && (
        <Alert
          type="error"
          message={t("inspectionWork.materials.loadFailed")}
          description={translateApiError(t, materialsQuery.error)}
          showIcon
        />
      )}
      {materialsQuery.isSuccess && (
        <div>
          <h5>{t("inspectionWork.materials.photosTitle")}</h5>
          {photos.length === 0 && <p>{t("inspectionWork.materials.photosEmpty")}</p>}
          <ul>
            {photos.map((record) => (
              <MaterialRow
                key={record.material_id}
                projectPath={projectPath}
                testItemId={testItemId}
                target={target}
                record={record}
                onUpdated={handleUpdated}
              />
            ))}
          </ul>
          <h5>{t("inspectionWork.materials.filesTitle")}</h5>
          {files.length === 0 && <p>{t("inspectionWork.materials.filesEmpty")}</p>}
          <ul>
            {files.map((record) => (
              <MaterialRow
                key={record.material_id}
                projectPath={projectPath}
                testItemId={testItemId}
                target={target}
                record={record}
                onUpdated={handleUpdated}
              />
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
