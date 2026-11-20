import { Button, Dropdown, Input, Modal, Radio } from "antd";
import type { MenuProps } from "antd";
import type { ClipboardEvent, DragEvent } from "react";
import { useTranslation } from "react-i18next";

import type { InspectionFigureGroup, InspectionFigureUsage } from "../api/inspectionWork";
import {
  FIGURE_MATERIAL_MIME,
  type FigureContext,
  type FigureTarget,
} from "./inspectionFigureNumbers";
import {
  annotationStrokeWidth,
  annotationSvgRect,
  contentSvgTransform,
  toEditState,
  visibleAnnotations,
} from "./imageEditState";
import { draftInputProps, useNodeTextDraft } from "./inspectionTextDraft";

/** Report figure groups of one operation node or shared step (ticket 17).

  Every edit goes through the figure actions owned by the work editor:
  ordering, caption and layout edits ride the scheduled autosave snapshot
  while group and usage creation/removal are explicit backend commands, so
  ids stay backend-minted and reference protection runs server side.
*/

type NodeFiguresProps = {
  target: FigureTarget;
  groups: InspectionFigureGroup[];
  context: FigureContext;
};

/** One group's caption box: local draft plus composition guards, so typing the
  caption neither rebuilds the canvas per keystroke nor commits a half-finished
  IME composition when the focus leaves (code review 2, finding one). */
function FigureCaptionInput({
  value,
  blocked,
  missing,
  onInput,
  onCommit,
}: {
  value: string;
  blocked: boolean;
  missing: boolean;
  onInput: (next: string) => void;
  onCommit: () => void;
}) {
  const { t } = useTranslation();
  const draft = useNodeTextDraft(value, onInput, onCommit);
  return (
    <Input
      size="small"
      {...draftInputProps(draft)}
      disabled={blocked}
      status={missing ? "error" : undefined}
      aria-label={t("inspectionWork.figures.captionLabel")}
      placeholder={t("inspectionWork.figures.captionPlaceholder")}
    />
  );
}

/** Thumbnail of one usage: the stored edit state projected onto the crop.

  A usage without edit state keeps the plain img (the original file is
  untouched by design), while an edited usage shows the crop window with the
  transformed content and only the annotations that reach into the crop, the
  same projection the report output uses.
*/
function UsageThumbnail({
  usage,
  contentUrl,
  alt,
  title,
  onEdit,
  blocked,
}: {
  usage: InspectionFigureUsage;
  contentUrl: string;
  alt: string;
  title: string;
  onEdit: () => void;
  blocked: boolean;
}) {
  const { t } = useTranslation();
  const edit = toEditState(usage.edit);

  return (
    <button
      type="button"
      className="inspection-figure__preview"
      aria-label={t("inspectionWork.figures.editImage")}
      title={title}
      disabled={blocked}
      onClick={onEdit}
    >
      {edit === null ? (
        <img className="inspection-figure__image" src={contentUrl} alt={alt} />
      ) : (
        <svg
          className="inspection-figure__image"
          role="img"
          aria-label={alt}
          viewBox={`${edit.crop.x} ${edit.crop.y} ${edit.crop.width} ${edit.crop.height}`}
          preserveAspectRatio="xMidYMid slice"
        >
          <image
            href={contentUrl}
            width={edit.source_width}
            height={edit.source_height}
            transform={contentSvgTransform(edit)}
          />
          {visibleAnnotations(edit).map((annotation) => (
            <rect
              key={annotation.annotation_id}
              {...annotationSvgRect(edit, annotation)}
              fill="none"
              stroke={annotation.color}
              strokeWidth={annotationStrokeWidth(edit, annotation.line_width)}
            />
          ))}
        </svg>
      )}
    </button>
  );
}

export function NodeFigures({ target, groups, context }: NodeFiguresProps) {
  const { t } = useTranslation();
  const blocked = context.blocked;

  function confirmDelete(group: InspectionFigureGroup): void {
    Modal.confirm({
      title: t("inspectionWork.figures.deleteGroup"),
      content: t("inspectionWork.figures.deleteGroupConfirm"),
      okText: t("inspectionWork.figures.deleteConfirm"),
      cancelText: t("inspectionWork.canvas.cancel"),
      okButtonProps: { danger: true, autoInsertSpace: false },
      cancelButtonProps: { autoInsertSpace: false },
      onOk: () => context.onDeleteGroup(target, group.group_id),
    });
  }

  function moveItems(groupId: string, usageId: string): NonNullable<MenuProps["items"]> {
    return context.options
      .filter((option) => option.group_id !== groupId)
      .map((option) => ({
        key: `move:${option.group_id}`,
        label: t("inspectionWork.figures.moveToGroup", { label: option.label }),
        disabled: blocked,
        onClick: () => context.onMoveUsage(usageId, option.target, option.group_id),
      }));
  }

  function handleDrop(event: DragEvent<HTMLDivElement>, groupId: string): void {
    event.preventDefault();
    if (blocked) {
      return;
    }
    const materialId = event.dataTransfer.getData(FIGURE_MATERIAL_MIME);
    if (materialId !== "") {
      context.onAddUsage(target, groupId, materialId);
    }
  }

  function handlePaste(event: ClipboardEvent<HTMLDivElement>, groupId: string): void {
    if (blocked) {
      return;
    }
    const file = event.clipboardData?.files?.[0];
    if (file === undefined) {
      return;
    }
    event.preventDefault();
    context.onPasteUsage(target, groupId, file);
  }

  return (
    <div className="inspection-figures nodrag" aria-label={t("inspectionWork.figures.title")}>
      {groups.map((group, groupIndex) => {
        const number = context.numbers[group.group_id];
        const captionMissing =
          (group.usages ?? []).length > 0 && (group.caption ?? "").trim() === "";
        const hasOtherGroups = context.options.some((entry) => entry.group_id !== group.group_id);
        return (
          <div className="inspection-figure" key={group.group_id}>
            <div className="inspection-figure__header">
              <span className="inspection-figure__label">
                {t("inspectionWork.figures.groupLabel", { index: groupIndex + 1 })}
              </span>
              {number !== undefined && (
                <span className="inspection-figure__number">
                  {t("inspectionWork.figures.number", { number })}
                </span>
              )}
              {captionMissing && (
                <span className="inspection-figure__caption-missing" role="alert">
                  {t("inspectionWork.figures.captionMissing")}
                </span>
              )}
              <Radio.Group
                size="small"
                optionType="button"
                value={group.layout ?? "single"}
                disabled={blocked}
                aria-label={t("inspectionWork.figures.layoutLabel")}
                onChange={(event) =>
                  context.onLayoutChange(target, group.group_id, event.target.value)
                }
                options={[
                  { value: "single", label: t("inspectionWork.figures.layoutSingle") },
                  { value: "double", label: t("inspectionWork.figures.layoutDouble") },
                ]}
              />
              <Button
                size="small"
                disabled={blocked || groupIndex === 0}
                aria-label={t("inspectionWork.figures.moveGroupUp")}
                onClick={() => context.onMoveGroup(target, group.group_id, -1)}
              >
                ↑
              </Button>
              <Button
                size="small"
                disabled={blocked || groupIndex === groups.length - 1}
                aria-label={t("inspectionWork.figures.moveGroupDown")}
                onClick={() => context.onMoveGroup(target, group.group_id, 1)}
              >
                ↓
              </Button>
              <Button
                size="small"
                danger
                disabled={blocked}
                aria-label={t("inspectionWork.figures.deleteGroup")}
                onClick={() => confirmDelete(group)}
              >
                {t("inspectionWork.figures.deleteGroup")}
              </Button>
            </div>
            <div
              className="inspection-figure__thumbs"
              style={{
                gridTemplateColumns:
                  (group.layout ?? "single") === "double" ? "repeat(2, 1fr)" : "1fr",
              }}
            >
              {(group.usages ?? []).length === 0 && (
                <p className="inspection-figure__empty">
                  {t("inspectionWork.figures.emptyUsages")}
                </p>
              )}
              {(group.usages ?? []).map((usage, usageIndex) => (
                <div className="inspection-figure__thumb" key={usage.usage_id}>
                  <span className="inspection-figure__badge" aria-hidden="true">
                    {usageIndex + 1}
                  </span>
                  <UsageThumbnail
                    usage={usage}
                    contentUrl={context.contentUrl(usage.material_id)}
                    alt={t("inspectionWork.figures.thumbnailAlt", { index: usageIndex + 1 })}
                    title={context.materialName(usage.material_id)}
                    blocked={blocked}
                    onEdit={() => context.onEditUsage(target, group.group_id, usage)}
                  />
                  <span className="inspection-figure__thumb-actions">
                    <Button
                      size="small"
                      disabled={blocked || usageIndex === 0}
                      aria-label={t("inspectionWork.figures.moveImageUp")}
                      onClick={() =>
                        context.onReorderUsage(target, group.group_id, usage.usage_id, -1)
                      }
                    >
                      ↑
                    </Button>
                    <Button
                      size="small"
                      disabled={blocked || usageIndex === (group.usages ?? []).length - 1}
                      aria-label={t("inspectionWork.figures.moveImageDown")}
                      onClick={() =>
                        context.onReorderUsage(target, group.group_id, usage.usage_id, 1)
                      }
                    >
                      ↓
                    </Button>
                    <Dropdown
                      trigger={["click"]}
                      disabled={blocked || !hasOtherGroups}
                      menu={{ items: moveItems(group.group_id, usage.usage_id) }}
                    >
                      <Button
                        size="small"
                        disabled={blocked || !hasOtherGroups}
                        aria-label={t("inspectionWork.figures.moveImage")}
                      >
                        ⇄
                      </Button>
                    </Dropdown>
                    <Button
                      size="small"
                      danger
                      disabled={blocked}
                      aria-label={t("inspectionWork.figures.removeImage")}
                      onClick={() => context.onRemoveUsage(target, usage.usage_id)}
                    >
                      ×
                    </Button>
                  </span>
                </div>
              ))}
            </div>
            <div
              className="inspection-figure__drop"
              tabIndex={0}
              aria-label={t("inspectionWork.figures.dropHint")}
              onDragOver={(event) => {
                if (!blocked) {
                  event.preventDefault();
                }
              }}
              onDrop={(event) => handleDrop(event, group.group_id)}
              onPaste={(event) => handlePaste(event, group.group_id)}
            >
              {t("inspectionWork.figures.dropHint")}
            </div>
            <FigureCaptionInput
              value={group.caption ?? ""}
              blocked={blocked}
              missing={captionMissing}
              onInput={(next) => context.onCaptionInput(target, group.group_id, next)}
              onCommit={() => context.onCaptionCommit()}
            />
          </div>
        );
      })}
      <Button
        size="small"
        disabled={blocked}
        className="inspection-figures__add"
        onClick={() => context.onAddGroup(target)}
      >
        {t("inspectionWork.figures.addGroup")}
      </Button>
    </div>
  );
}
