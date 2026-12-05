import { Tag } from "antd";
import { useId } from "react";
import { useTranslation } from "react-i18next";

import type { ImageEditState } from "../api/inspectionWork";
import { photoContentUrl } from "../api/projects";
import {
  annotationStrokeWidth,
  annotationSvgRect,
  contentSvgTransform,
  toEditState,
  visibleAnnotations,
  type EditState,
} from "./imageEditState";

export type PhotoPending =
  { kind: "replace"; stagedId: string; fileName: string; previewUrl: string } | { kind: "remove" };

export interface PhotoSlotView {
  slotId: string;
  groupId: string;
  displayName: string;
  requirement: "required_on_create" | "required_before_report" | "optional";
  isActive: boolean;
  savedFile: string | null;
  contentVersion: string | null;
  // Per-slot non-destructive edit state beside the filename. Absent or null
  // means the original photo is shown unchanged.
  edit?: ImageEditState | null;
  editIssue?: string;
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
  issueByPath: Map<string, string>;
  onSelectFile: (slotId: string, file: File) => void;
  onRemove: (slotId: string) => void;
  onCancelPending: (slotId: string) => void;
  onEditPhoto: (slotId: string, groupId: string, displayName: string) => void;
  onResetEdit: (slotId: string, groupId: string) => void;
}

/** Largest box the photo list gives one preview, in CSS pixels. */
const PREVIEW_MAX_WIDTH = 240;
const PREVIEW_MAX_HEIGHT = 140;

/** Fit the crop into the preview box while keeping its aspect ratio.

  An inline SVG with only a viewBox and `display: block` has no intrinsic
  width: inside the shrink-to-fit preview button it collapses to 0x0, so the
  saved edit hid the preview completely. Explicit attributes give it a real
  box without changing the thumbnail pipeline.
*/
function previewBox(state: EditState): { width: number; height: number } {
  const width = Math.max(state.crop.width, 1e-6);
  const height = Math.max(state.crop.height, 1e-6);
  const scale = Math.min(PREVIEW_MAX_WIDTH / width, PREVIEW_MAX_HEIGHT / height);
  return {
    width: Math.max(1, Math.round(width * scale * 100) / 100),
    height: Math.max(1, Math.round(height * scale * 100) / 100),
  };
}

/** One preview with its saved edit state projected onto the crop. */
function PhotoPreview({ edit, src, alt }: { edit: ImageEditState; src: string; alt: string }) {
  const clipId = `project-photo-clip-${useId().replace(/:/g, "")}`;
  const state = toEditState(edit);
  if (state === null) {
    return <img alt={alt} src={src} />;
  }
  const box = previewBox(state);
  return (
    <svg
      className="project-photo-preview"
      role="img"
      aria-label={alt}
      width={box.width}
      height={box.height}
      viewBox={`${state.crop.x} ${state.crop.y} ${state.crop.width} ${state.crop.height}`}
      preserveAspectRatio="xMidYMid slice"
    >
      <defs>
        <clipPath id={clipId}>
          <rect
            x={0}
            y={0}
            width={state.source_width}
            height={state.source_height}
            transform={contentSvgTransform(state)}
          />
        </clipPath>
      </defs>
      <image
        href={src}
        width={state.source_width}
        height={state.source_height}
        transform={contentSvgTransform(state)}
      />
      <g clipPath={`url(#${clipId})`}>
        {visibleAnnotations(state).map((annotation) => (
          <rect
            key={annotation.annotation_id}
            {...annotationSvgRect(state, annotation)}
            fill="none"
            stroke={annotation.color}
            strokeWidth={annotationStrokeWidth(state, annotation.line_width)}
            data-annotation-id={annotation.annotation_id}
          />
        ))}
      </g>
    </svg>
  );
}

export function ProjectWorkspacePhotos({
  groups,
  projectPath,
  issueByPath,
  onSelectFile,
  onRemove,
  onCancelPending,
  onEditPhoto,
  onResetEdit,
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
              issue={issueByPath.get(`photos.${slot.slotId}`)}
              onSelectFile={onSelectFile}
              onRemove={onRemove}
              onCancelPending={onCancelPending}
              onEditPhoto={onEditPhoto}
              onResetEdit={onResetEdit}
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
  issue,
  onSelectFile,
  onRemove,
  onCancelPending,
  onEditPhoto,
  onResetEdit,
}: {
  slot: PhotoSlotView;
  projectPath: string;
  issue?: string;
  onSelectFile: (slotId: string, file: File) => void;
  onRemove: (slotId: string) => void;
  onCancelPending: (slotId: string) => void;
  onEditPhoto: (slotId: string, groupId: string, displayName: string) => void;
  onResetEdit: (slotId: string, groupId: string) => void;
}) {
  const { t } = useTranslation();
  const pending = slot.pending;
  const effectiveFile = pending?.kind === "replace" ? pending.fileName : slot.savedFile;
  const previewSrc =
    pending?.kind === "replace"
      ? pending.previewUrl
      : slot.savedFile !== null
        ? photoContentUrl(projectPath, slot.slotId, slot.contentVersion, "thumb")
        : null;
  const canEdit = slot.savedFile !== null && pending === undefined;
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
  const previewAlt = t("projectWorkspace.photos.previewAlt", { name: slot.displayName });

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
        <button
          type="button"
          className="project-photo-preview-button"
          aria-label={t("projectWorkspace.photos.editPhoto", { name: slot.displayName })}
          disabled={!canEdit}
          onClick={() => onEditPhoto(slot.slotId, slot.groupId, slot.displayName)}
        >
          {slot.edit != null ? (
            <PhotoPreview edit={slot.edit} src={previewSrc} alt={previewAlt} />
          ) : (
            <img alt={previewAlt} src={previewSrc} />
          )}
        </button>
      )}
      <span>
        {t("projectWorkspace.photos.fileName")}：
        <span>{effectiveFile ?? t("projectWorkspace.photos.noPhoto")}</span>
      </span>
      {slot.edit != null && canEdit && (
        <button type="button" onClick={() => onResetEdit(slot.slotId, slot.groupId)}>
          {t("projectWorkspace.photos.resetEditLabel", { name: slot.displayName })}
        </button>
      )}
      {slot.editIssue !== undefined && <p role="alert">{slot.editIssue}</p>}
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
