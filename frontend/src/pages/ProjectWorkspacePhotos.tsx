import { Tag } from "antd";
import { useTranslation } from "react-i18next";

import { photoContentUrl } from "../api/projects";

export type PhotoPending =
  { kind: "replace"; stagedId: string; fileName: string; previewUrl: string } | { kind: "remove" };

export interface PhotoSlotView {
  slotId: string;
  displayName: string;
  requirement: "required_on_create" | "required_before_report" | "optional";
  isActive: boolean;
  savedFile: string | null;
  pending?: PhotoPending;
  staging: boolean;
}

export interface PhotoGroupView {
  fieldId: string;
  displayName: string;
  slots: PhotoSlotView[];
}

interface PhotoSectionProps {
  groups: PhotoGroupView[];
  projectPath: string;
  photoNonce: number;
  issueByPath: Map<string, string>;
  onSelectFile: (slotId: string, file: File) => void;
  onRemove: (slotId: string) => void;
  onCancelPending: (slotId: string) => void;
}

export function ProjectWorkspacePhotos({
  groups,
  projectPath,
  photoNonce,
  issueByPath,
  onSelectFile,
  onRemove,
  onCancelPending,
}: PhotoSectionProps) {
  return (
    <>
      {groups.map((group) => (
        <section key={group.fieldId} aria-label={group.displayName}>
          <h3>{group.displayName}</h3>
          {group.slots.map((slot) => (
            <PhotoSlotRow
              key={slot.slotId}
              slot={slot}
              projectPath={projectPath}
              photoNonce={photoNonce}
              issue={issueByPath.get(`photos.${slot.slotId}`)}
              onSelectFile={onSelectFile}
              onRemove={onRemove}
              onCancelPending={onCancelPending}
            />
          ))}
        </section>
      ))}
    </>
  );
}

function PhotoSlotRow({
  slot,
  projectPath,
  photoNonce,
  issue,
  onSelectFile,
  onRemove,
  onCancelPending,
}: {
  slot: PhotoSlotView;
  projectPath: string;
  photoNonce: number;
  issue?: string;
  onSelectFile: (slotId: string, file: File) => void;
  onRemove: (slotId: string) => void;
  onCancelPending: (slotId: string) => void;
}) {
  const { t } = useTranslation();
  const pending = slot.pending;
  const effectiveFile = pending?.kind === "replace" ? pending.fileName : slot.savedFile;
  const previewSrc =
    pending?.kind === "replace"
      ? pending.previewUrl
      : slot.savedFile !== null
        ? photoContentUrl(projectPath, slot.slotId, photoNonce)
        : null;
  const status =
    pending?.kind === "remove"
      ? { key: "pendingRemove", color: "error" as const }
      : pending !== undefined
        ? {
            key: slot.savedFile === null ? "pendingNew" : "pendingReplace",
            color: "warning" as const,
          }
        : slot.savedFile !== null
          ? { key: "saved", color: "success" as const }
          : null;
  const missingRequirement =
    slot.isActive &&
    slot.savedFile === null &&
    pending?.kind !== "replace" &&
    slot.requirement !== "optional"
      ? slot.requirement
      : null;

  return (
    <div data-field-path={`photos.${slot.slotId}`}>
      <span>{slot.displayName}</span>
      {!slot.isActive && <Tag color="default">{t("projectWorkspace.deactivated")}</Tag>}
      {slot.isActive && slot.requirement === "required_on_create" && (
        <Tag color="error">{t("projectWorkspace.requiredOnCreate")}</Tag>
      )}
      {slot.isActive && slot.requirement === "required_before_report" && (
        <Tag color="warning">{t("projectWorkspace.requiredBeforeReport")}</Tag>
      )}
      {status !== null && (
        <Tag color={status.color}>{t(`projectWorkspace.photos.${status.key}`)}</Tag>
      )}
      {previewSrc !== null && (
        <img
          alt={t("projectWorkspace.photos.previewAlt", { name: slot.displayName })}
          src={previewSrc}
        />
      )}
      <span>
        {t("projectWorkspace.photos.fileName")}：
        <span>{effectiveFile ?? t("projectWorkspace.photos.noPhoto")}</span>
      </span>
      {missingRequirement === "required_on_create" && (
        <p role="alert">{t("projectWorkspace.photos.missingRequiredOnCreate")}</p>
      )}
      {missingRequirement === "required_before_report" && (
        <p role="alert">{t("projectWorkspace.photos.missingRequiredBeforeReport")}</p>
      )}
      {issue !== undefined && <p role="alert">{issue}</p>}
      {slot.isActive && (
        <label>
          {slot.savedFile === null
            ? t("projectWorkspace.photos.selectPhoto")
            : t("projectWorkspace.photos.replacePhoto")}
          ：{slot.displayName}
          <input
            type="file"
            accept=".jpg,.jpeg,.png"
            aria-label={`${slot.savedFile === null ? t("projectWorkspace.photos.selectPhoto") : t("projectWorkspace.photos.replacePhoto")}：${slot.displayName}`}
            disabled={slot.staging}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) onSelectFile(slot.slotId, file);
            }}
          />
        </label>
      )}
      {slot.staging && <span>{t("projectWorkspace.photos.staging")}</span>}
      {(slot.savedFile !== null || pending !== undefined) && (
        <button type="button" onClick={() => onRemove(slot.slotId)}>
          {t("projectWorkspace.photos.removePhoto")}：{slot.displayName}
        </button>
      )}
      {pending !== undefined && (
        <button type="button" onClick={() => onCancelPending(slot.slotId)}>
          {t("projectWorkspace.photos.cancelPending")}
        </button>
      )}
    </div>
  );
}
