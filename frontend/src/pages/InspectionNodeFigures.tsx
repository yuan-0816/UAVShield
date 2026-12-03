import { Button, Dropdown, Input, Modal, Tooltip } from "antd";
import type { MenuProps } from "antd";
import {
  forwardRef,
  type ClipboardEvent,
  type ComponentPropsWithoutRef,
  type DragEvent,
  type ReactNode,
} from "react";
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
      className="inspection-figure__caption-input"
      {...draftInputProps(draft)}
      disabled={blocked}
      status={missing ? "error" : undefined}
      aria-label={t("inspectionWork.figures.captionLabel")}
      placeholder={t("inspectionWork.figures.captionPlaceholder")}
    />
  );
}

/** Inline icons for the figure controls, drawn in the same 16x16 box so the
  single/double column glyphs read as one icon family. */
function SingleColumnIcon() {
  return (
    <svg
      className="inspection-icon-button__icon"
      viewBox="0 0 16 16"
      aria-hidden="true"
      focusable="false"
    >
      <rect
        x="3"
        y="2.5"
        width="10"
        height="11"
        rx="1.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
      />
    </svg>
  );
}

function DoubleColumnIcon() {
  return (
    <svg
      className="inspection-icon-button__icon"
      viewBox="0 0 16 16"
      aria-hidden="true"
      focusable="false"
    >
      <rect
        x="2.75"
        y="2.5"
        width="4.5"
        height="11"
        rx="1"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
      />
      <rect
        x="8.75"
        y="2.5"
        width="4.5"
        height="11"
        rx="1"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
      />
    </svg>
  );
}

function ArrowIcon({ direction }: { direction: "up" | "down" }) {
  const path =
    direction === "up" ? "M8 13V3M8 3 4.5 6.5M8 3l3.5 3.5" : "M8 3v10M8 13 4.5 9.5M8 13l3.5-3.5";
  return (
    <svg
      className="inspection-icon-button__icon"
      viewBox="0 0 16 16"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d={path}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function MoveIcon() {
  return (
    <svg
      className="inspection-icon-button__icon"
      viewBox="0 0 16 16"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M3 5.5h8M9 3.5l2 2-2 2M13 10.5H5M7 8.5l-2 2 2 2"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function RemoveIcon() {
  return (
    <svg
      className="inspection-icon-button__icon"
      viewBox="0 0 16 16"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M4.5 4.5l7 7M11.5 4.5l-7 7"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

function TrashIcon() {
  return (
    <svg
      className="inspection-icon-button__icon"
      viewBox="0 0 16 16"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5M6.5 7v3.5M9.5 7v3.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

type IconButtonProps = Omit<ComponentPropsWithoutRef<"button">, "type"> & {
  /** i18n accessible name; the same text is the tooltip. */
  label: string;
  tooltip: string;
  size: "group" | "photo";
  danger?: boolean;
  children: ReactNode;
};

/** Icon-only control with a tooltip on hover and keyboard focus (ticket 02).

  The accessible name stays available to assistive technology while the
  visible label only appears as the tooltip. `forwardRef` lets the move
  Dropdown keep addressing the real button. */
const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { label, tooltip, size, danger = false, className, children, ...rest },
  ref,
) {
  const classes = [
    "inspection-icon-button",
    `inspection-icon-button--${size}`,
    danger ? "inspection-icon-button--danger" : "",
    className ?? "",
  ]
    .filter((entry) => entry !== "")
    .join(" ");
  return (
    <Tooltip title={tooltip} trigger={["hover", "focus"]}>
      <button ref={ref} type="button" {...rest} className={classes} aria-label={label}>
        {children}
      </button>
    </Tooltip>
  );
});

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
              <span className="inspection-figure__caption">
                <FigureCaptionInput
                  value={group.caption ?? ""}
                  blocked={blocked}
                  missing={captionMissing}
                  onInput={(next) => context.onCaptionInput(target, group.group_id, next)}
                  onCommit={() => context.onCaptionCommit()}
                />
                {captionMissing && (
                  <span className="inspection-figure__caption-missing" role="alert">
                    {t("inspectionWork.figures.captionMissing")}
                  </span>
                )}
              </span>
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
                    <IconButton
                      size="photo"
                      label={t("inspectionWork.figures.moveImageUp")}
                      tooltip={t("inspectionWork.figures.moveImageUp")}
                      disabled={blocked || usageIndex === 0}
                      onClick={() =>
                        context.onReorderUsage(target, group.group_id, usage.usage_id, -1)
                      }
                    >
                      <ArrowIcon direction="up" />
                    </IconButton>
                    <IconButton
                      size="photo"
                      label={t("inspectionWork.figures.moveImageDown")}
                      tooltip={t("inspectionWork.figures.moveImageDown")}
                      disabled={blocked || usageIndex === (group.usages ?? []).length - 1}
                      onClick={() =>
                        context.onReorderUsage(target, group.group_id, usage.usage_id, 1)
                      }
                    >
                      <ArrowIcon direction="down" />
                    </IconButton>
                    <Dropdown
                      trigger={["click"]}
                      disabled={blocked || !hasOtherGroups}
                      menu={{ items: moveItems(group.group_id, usage.usage_id) }}
                    >
                      <IconButton
                        size="photo"
                        label={t("inspectionWork.figures.moveImage")}
                        tooltip={t("inspectionWork.figures.moveImage")}
                        disabled={blocked || !hasOtherGroups}
                      >
                        <MoveIcon />
                      </IconButton>
                    </Dropdown>
                    <IconButton
                      size="photo"
                      danger
                      label={t("inspectionWork.figures.removeImage")}
                      tooltip={t("inspectionWork.figures.removeImage")}
                      disabled={blocked}
                      onClick={() => context.onRemoveUsage(target, usage.usage_id)}
                    >
                      <RemoveIcon />
                    </IconButton>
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
            <div className="inspection-figure__toolbar">
              <IconButton
                size="group"
                label={t("inspectionWork.figures.layoutSingle")}
                tooltip={t("inspectionWork.figures.layoutSingle")}
                aria-pressed={(group.layout ?? "single") === "single"}
                disabled={blocked}
                onClick={() => context.onLayoutChange(target, group.group_id, "single")}
              >
                <SingleColumnIcon />
              </IconButton>
              <IconButton
                size="group"
                label={t("inspectionWork.figures.layoutDouble")}
                tooltip={t("inspectionWork.figures.layoutDouble")}
                aria-pressed={(group.layout ?? "single") === "double"}
                disabled={blocked}
                onClick={() => context.onLayoutChange(target, group.group_id, "double")}
              >
                <DoubleColumnIcon />
              </IconButton>
              <IconButton
                size="group"
                label={t("inspectionWork.figures.moveGroupUp")}
                tooltip={t("inspectionWork.figures.moveGroupUp")}
                disabled={blocked || groupIndex === 0}
                onClick={() => context.onMoveGroup(target, group.group_id, -1)}
              >
                <ArrowIcon direction="up" />
              </IconButton>
              <IconButton
                size="group"
                label={t("inspectionWork.figures.moveGroupDown")}
                tooltip={t("inspectionWork.figures.moveGroupDown")}
                disabled={blocked || groupIndex === groups.length - 1}
                onClick={() => context.onMoveGroup(target, group.group_id, 1)}
              >
                <ArrowIcon direction="down" />
              </IconButton>
              <IconButton
                size="group"
                danger
                label={t("inspectionWork.figures.deleteGroup")}
                tooltip={t("inspectionWork.figures.deleteGroup")}
                disabled={blocked}
                onClick={() => confirmDelete(group)}
              >
                <TrashIcon />
              </IconButton>
            </div>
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
