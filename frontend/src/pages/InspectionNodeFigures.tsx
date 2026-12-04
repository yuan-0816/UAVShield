import {
  ArrowDownOutlined,
  ArrowUpOutlined,
  CloseOutlined,
  DeleteOutlined,
  SwapOutlined,
} from "@ant-design/icons";
import { Button, Dropdown, Input, Modal } from "antd";
import type { MenuProps } from "antd";
import { type ClipboardEvent, type DragEvent, type ReactNode, useId } from "react";
import { useTranslation } from "react-i18next";

import type { InspectionFigureGroup, InspectionFigureUsage } from "../api/inspectionWork";
import { IconButton } from "../components/IconButton";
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

/** Shared 16x16 frame so the two custom column glyphs read as one icon family. */
function ColumnGlyph({ children }: { children: ReactNode }) {
  return (
    <svg
      className="compact-icon-button__icon"
      viewBox="0 0 16 16"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

function SingleColumnIcon() {
  return (
    <ColumnGlyph>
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
    </ColumnGlyph>
  );
}

function DoubleColumnIcon() {
  return (
    <ColumnGlyph>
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
    </ColumnGlyph>
  );
}

/** Thumbnail of one usage: the stored edit state projected onto the crop.

  The canvas only ever shows the derived thumbnail here, for the plain image
  and for the edited SVG projection alike, so opening a work does not download
  full originals for 52px previews. The editor keeps using the original.
*/
function UsageThumbnail({
  usage,
  thumbnailUrl,
  alt,
  title,
  onEdit,
  blocked,
}: {
  usage: InspectionFigureUsage;
  thumbnailUrl: string;
  alt: string;
  title: string;
  onEdit: () => void;
  blocked: boolean;
}) {
  const { t } = useTranslation();
  const edit = toEditState(usage.edit);
  const clipId = `figure-edit-clip-${useId().replace(/:/g, "")}`;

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
        <img className="inspection-figure__image" src={thumbnailUrl} alt={alt} />
      ) : (
        <svg
          className="inspection-figure__image"
          role="img"
          aria-label={alt}
          viewBox={`${edit.crop.x} ${edit.crop.y} ${edit.crop.width} ${edit.crop.height}`}
          preserveAspectRatio="xMidYMid slice"
        >
          <defs>
            <clipPath id={clipId}>
              {/* The annotation overlay is drawn in plane coordinates; clip it
                  to the transformed image footprint so it never paints into
                  the transparent corners. */}
              <rect
                x={0}
                y={0}
                width={edit.source_width}
                height={edit.source_height}
                transform={contentSvgTransform(edit)}
              />
            </clipPath>
          </defs>
          <image
            href={thumbnailUrl}
            width={edit.source_width}
            height={edit.source_height}
            transform={contentSvgTransform(edit)}
          />
          <g clipPath={`url(#${clipId})`}>
            {visibleAnnotations(edit).map((annotation) => (
              <rect
                key={annotation.annotation_id}
                {...annotationSvgRect(edit, annotation)}
                fill="none"
                stroke={annotation.color}
                strokeWidth={annotationStrokeWidth(edit, annotation.line_width)}
                data-annotation-id={annotation.annotation_id}
              />
            ))}
          </g>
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
              <span
                className={`inspection-figure__caption${
                  captionMissing ? " inspection-figure__caption--missing" : ""
                }`}
              >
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
                    thumbnailUrl={context.thumbnailUrl(usage.material_id)}
                    alt={t("inspectionWork.figures.thumbnailAlt", { index: usageIndex + 1 })}
                    title={context.materialName(usage.material_id)}
                    blocked={blocked}
                    onEdit={() => context.onEditUsage(target, group.group_id, usage)}
                  />
                  <span className="inspection-figure__thumb-actions">
                    <IconButton
                      compact
                      label={t("inspectionWork.figures.moveImageUp")}
                      disabled={blocked || usageIndex === 0}
                      onClick={() =>
                        context.onReorderUsage(target, group.group_id, usage.usage_id, -1)
                      }
                    >
                      <ArrowUpOutlined />
                    </IconButton>
                    <IconButton
                      compact
                      label={t("inspectionWork.figures.moveImageDown")}
                      disabled={blocked || usageIndex === (group.usages ?? []).length - 1}
                      onClick={() =>
                        context.onReorderUsage(target, group.group_id, usage.usage_id, 1)
                      }
                    >
                      <ArrowDownOutlined />
                    </IconButton>
                    <Dropdown
                      trigger={["click"]}
                      disabled={blocked || !hasOtherGroups}
                      menu={{ items: moveItems(group.group_id, usage.usage_id) }}
                    >
                      <IconButton
                        compact
                        label={t("inspectionWork.figures.moveImage")}
                        disabled={blocked || !hasOtherGroups}
                      >
                        <SwapOutlined />
                      </IconButton>
                    </Dropdown>
                    <IconButton
                      compact
                      danger
                      label={t("inspectionWork.figures.removeImage")}
                      disabled={blocked}
                      onClick={() => context.onRemoveUsage(target, usage.usage_id)}
                    >
                      <CloseOutlined />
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
                label={t("inspectionWork.figures.layoutSingle")}
                active={(group.layout ?? "single") === "single"}
                disabled={blocked}
                onClick={() => context.onLayoutChange(target, group.group_id, "single")}
              >
                <SingleColumnIcon />
              </IconButton>
              <IconButton
                label={t("inspectionWork.figures.layoutDouble")}
                active={(group.layout ?? "single") === "double"}
                disabled={blocked}
                onClick={() => context.onLayoutChange(target, group.group_id, "double")}
              >
                <DoubleColumnIcon />
              </IconButton>
              <IconButton
                label={t("inspectionWork.figures.moveGroupUp")}
                disabled={blocked || groupIndex === 0}
                onClick={() => context.onMoveGroup(target, group.group_id, -1)}
              >
                <ArrowUpOutlined />
              </IconButton>
              <IconButton
                label={t("inspectionWork.figures.moveGroupDown")}
                disabled={blocked || groupIndex === groups.length - 1}
                onClick={() => context.onMoveGroup(target, group.group_id, 1)}
              >
                <ArrowDownOutlined />
              </IconButton>
              <IconButton
                danger
                label={t("inspectionWork.figures.deleteGroup")}
                disabled={blocked}
                onClick={() => confirmDelete(group)}
              >
                <DeleteOutlined />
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
