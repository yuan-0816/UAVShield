import { Button, Input, Modal, Radio, Tag } from "antd";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import type { ImageEditAnnotation, ImageEditState } from "../api/inspectionWork";
import {
  MAX_ANNOTATIONS,
  annotationStrokeWidth,
  annotationSvgRect,
  clearAnnotations,
  contentSvgTransform,
  defaultEditState,
  dragAnnotationMove,
  dragAnnotationResize,
  dragCropMove,
  dragCropResize,
  dragPan,
  normalizeEditState,
  planeToContent,
  resetTransform,
  stageView,
  toEditState,
  visibleAnnotations,
  type Corner,
  type EditState,
} from "./imageEditState";

/** Non-destructive image editor of one figure usage (ticket 18).

  The component owns a session copy of the edit state plus an in-memory undo
  and redo history: gestures only re-render the stage, and one history entry
  with one autosave is produced when a gesture ends or a number field is
  confirmed. Closing awaits the last save through the parent, so the session
  never leaves a state behind that the server has not accepted.
*/

const STAGE_WIDTH = 640;
const STAGE_HEIGHT = 420;

export type ImageEditorSaveState = "unsaved" | "saving" | "saved" | "failed";

type EditorMode = "move" | "crop";

type DragSession = {
  kind: "pan" | "crop-move" | "crop-resize" | "annotation-move" | "annotation-resize";
  corner: Corner | null;
  annotationId: string | null;
  startX: number;
  startY: number;
  /** Plane units per stage pixel, fixed for the whole gesture. */
  factor: number;
  /** State at pointer-down: the gesture is applied relative to it. */
  base: EditState;
  latest: EditState;
};

type InspectionImageEditorProps = {
  name: string;
  contentUrl: string;
  initialEdit: ImageEditState | null;
  saveState: ImageEditorSaveState;
  onCommit: (edit: EditState) => void;
  onRetrySave: () => void;
  onClose: () => Promise<boolean>;
};

const SAVE_COLORS: Record<ImageEditorSaveState, string> = {
  unsaved: "warning",
  saving: "processing",
  saved: "success",
  failed: "error",
};

let annotationSequence = 0;

function nextAnnotationId(): string {
  annotationSequence += 1;
  return `annotation-${Date.now().toString(36)}-${annotationSequence}`;
}

function isTextEntryElement(element: Element | null): boolean {
  if (!(element instanceof HTMLElement)) {
    return false;
  }
  return (
    element.tagName === "INPUT" ||
    element.tagName === "TEXTAREA" ||
    element.tagName === "SELECT" ||
    element.isContentEditable
  );
}

/** One numeric field: it edits a local draft and confirms on blur or Enter.

  The draft remembers the value it was typed against, so an external change
  (undo, a drag) simply takes over the display without an effect.
*/
function NumberField({
  label,
  value,
  onCommit,
}: {
  label: string;
  value: number;
  onCommit: (value: number) => void;
}) {
  const [draft, setDraft] = useState<{ source: number; text: string } | null>(null);
  const shown = draft !== null && draft.source === value ? draft.text : String(value);

  function commit(): void {
    if (draft === null || draft.source !== value) {
      setDraft(null);
      return;
    }
    const text = draft.text.trim();
    const parsed = Number(text);
    setDraft(null);
    if (text === "" || !Number.isFinite(parsed) || parsed === value) {
      return;
    }
    onCommit(parsed);
  }

  return (
    <Input
      size="small"
      aria-label={label}
      value={shown}
      onChange={(event) => setDraft({ source: value, text: event.target.value })}
      onBlur={commit}
      onPressEnter={commit}
    />
  );
}

const CORNER_SIGNS: Array<[Corner, number, number]> = [
  ["nw", -1, -1],
  ["ne", 1, -1],
  ["sw", -1, 1],
  ["se", 1, 1],
];

/** Corner points of a rotated rectangle, in plane coordinates. */
function rotatedCorners(
  cx: number,
  cy: number,
  halfWidth: number,
  halfHeight: number,
  degrees: number,
): Array<[Corner, number, number]> {
  const radians = (degrees * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  return CORNER_SIGNS.map(([corner, signX, signY]) => {
    const localX = signX * halfWidth;
    const localY = signY * halfHeight;
    return [corner, cx + localX * cos - localY * sin, cy + localX * sin + localY * cos] as [
      Corner,
      number,
      number,
    ];
  });
}

export function InspectionImageEditor({
  name,
  contentUrl,
  initialEdit,
  saveState,
  onCommit,
  onRetrySave,
  onClose,
}: InspectionImageEditorProps) {
  const { t } = useTranslation();
  const [edit, setEditState] = useState<EditState | null>(() => toEditState(initialEdit));
  const editRef = useRef<EditState | null>(edit);
  const [undoStack, setUndoStack] = useState<EditState[]>([]);
  const [redoStack, setRedoStack] = useState<EditState[]>([]);
  const [mode, setMode] = useState<EditorMode>("move");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [closing, setClosing] = useState(false);
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<DragSession | null>(null);
  const sourceRef = useRef<HTMLImageElement | null>(null);
  const onCommitRef = useRef(onCommit);

  useEffect(() => {
    onCommitRef.current = onCommit;
  });

  function setEdit(next: EditState | null): void {
    editRef.current = next;
    setEditState(next);
  }

  /** Normalize, record one history entry and hand the state to the parent. */
  function commitState(next: EditState, base: EditState): void {
    const normalized = normalizeEditState(next);
    setEdit(normalized);
    if (JSON.stringify(normalized) === JSON.stringify(base)) {
      return;
    }
    setUndoStack((stack) => [...stack, base]);
    setRedoStack([]);
    onCommitRef.current(normalized);
  }

  function undo(): void {
    const base = editRef.current;
    const previous = undoStack[undoStack.length - 1];
    if (base === null || previous === undefined) {
      return;
    }
    setUndoStack(undoStack.slice(0, -1));
    setRedoStack([...redoStack, base]);
    const restored = normalizeEditState(previous);
    setEdit(restored);
    onCommitRef.current(restored);
  }

  function redo(): void {
    const base = editRef.current;
    const next = redoStack[0];
    if (base === null || next === undefined) {
      return;
    }
    setRedoStack(redoStack.slice(1));
    setUndoStack([...undoStack, base]);
    const restored = normalizeEditState(next);
    setEdit(restored);
    onCommitRef.current(restored);
  }

  // Editor shortcuts run in the capture phase and mark the event handled so
  // the canvas keyboard listener behind the modal never sees the same key.
  const keyboardRef = useRef({ undo, redo });
  useEffect(() => {
    keyboardRef.current = { undo, redo };
  });

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent): void {
      if (event.defaultPrevented || event.altKey || !(event.ctrlKey || event.metaKey)) {
        return;
      }
      if (isTextEntryElement(document.activeElement)) {
        return;
      }
      const key = event.key.toLowerCase();
      if (key === "z") {
        event.preventDefault();
        if (event.shiftKey) {
          keyboardRef.current.redo();
        } else {
          keyboardRef.current.undo();
        }
        return;
      }
      if (key === "y") {
        event.preventDefault();
        keyboardRef.current.redo();
      }
    }
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, []);

  // Source dimensions arrive from the original file for a usage that has no
  // stored edit state yet; stored states already carry their own.
  function handleSourceLoad(): void {
    const image = sourceRef.current;
    if (image === null || editRef.current !== null) {
      return;
    }
    const width = image.naturalWidth;
    const height = image.naturalHeight;
    if (width > 0 && height > 0) {
      setEdit(defaultEditState(width, height));
    }
  }
  useEffect(() => {
    handleSourceLoad();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function handleStageMouseDown(event: React.MouseEvent<SVGSVGElement>): void {
    const base = editRef.current;
    if (base === null) {
      return;
    }
    const target = event.target as SVGElement;
    const kind = target.getAttribute("data-drag");
    if (kind === null) {
      setSelectedId(null);
      return;
    }
    event.preventDefault();
    const annotationId = target.getAttribute("data-annotation-id");
    const corner = target.getAttribute("data-corner") as Corner | null;
    if (annotationId !== null) {
      setSelectedId(annotationId);
    }
    const view = stageView(base, STAGE_WIDTH, STAGE_HEIGHT);
    dragRef.current = {
      kind: kind as DragSession["kind"],
      corner,
      annotationId,
      startX: event.clientX,
      startY: event.clientY,
      factor: view.width / STAGE_WIDTH,
      base,
      latest: base,
    };
    setDragging(true);
  }

  function applyDrag(session: DragSession, dx: number, dy: number): EditState {
    switch (session.kind) {
      case "pan":
        return dragPan(session.base, dx, dy);
      case "crop-move":
        return dragCropMove(session.base, dx, dy);
      case "crop-resize":
        return dragCropResize(session.base, session.corner ?? "se", dx, dy);
      case "annotation-move":
        return dragAnnotationMove(session.base, session.annotationId ?? "", dx, dy);
      case "annotation-resize":
        return dragAnnotationResize(
          session.base,
          session.annotationId ?? "",
          session.corner ?? "se",
          dx,
          dy,
        );
    }
  }

  useEffect(() => {
    if (!dragging) {
      return;
    }
    function onMouseMove(event: MouseEvent): void {
      const session = dragRef.current;
      if (session === null) {
        return;
      }
      const dx = (event.clientX - session.startX) * session.factor;
      const dy = (event.clientY - session.startY) * session.factor;
      const next = normalizeEditState(applyDrag(session, dx, dy));
      session.latest = next;
      setEdit(next);
    }
    function onMouseUp(): void {
      const session = dragRef.current;
      dragRef.current = null;
      setDragging(false);
      if (session === null || JSON.stringify(session.latest) === JSON.stringify(session.base)) {
        return;
      }
      setUndoStack((stack) => [...stack, session.base]);
      setRedoStack([]);
      onCommitRef.current(session.latest);
    }
    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
    return () => {
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
    };
  }, [dragging]);

  async function requestClose(): Promise<void> {
    if (closing) {
      return;
    }
    setClosing(true);
    try {
      await onClose();
    } finally {
      setClosing(false);
    }
  }

  function addAnnotation(): void {
    const base = editRef.current;
    if (base === null || base.annotations.length >= MAX_ANNOTATIONS) {
      return;
    }
    const center = planeToContent(base, {
      x: base.crop.x + base.crop.width / 2,
      y: base.crop.y + base.crop.height / 2,
    });
    const annotation: ImageEditAnnotation = {
      annotation_id: nextAnnotationId(),
      cx: center.x,
      cy: center.y,
      width: (base.crop.width * 0.25) / base.scale,
      height: (base.crop.height * 0.25) / base.scale,
      rotation: 0,
      color: "#ff0000",
      line_width: "medium",
    };
    commitState({ ...base, annotations: [...base.annotations, annotation] }, base);
    setSelectedId(annotation.annotation_id);
  }

  function updateAnnotation(annotationId: string, patch: Partial<ImageEditAnnotation>): void {
    const base = editRef.current;
    if (base === null) {
      return;
    }
    commitState(
      {
        ...base,
        annotations: base.annotations.map((annotation) =>
          annotation.annotation_id === annotationId ? { ...annotation, ...patch } : annotation,
        ),
      },
      base,
    );
  }

  function removeAnnotation(annotationId: string): void {
    const base = editRef.current;
    if (base === null) {
      return;
    }
    commitState(
      {
        ...base,
        annotations: base.annotations.filter((entry) => entry.annotation_id !== annotationId),
      },
      base,
    );
    if (selectedId === annotationId) {
      setSelectedId(null);
    }
  }

  function resetTransformState(): void {
    const base = editRef.current;
    if (base === null) {
      return;
    }
    commitState(resetTransform(base), base);
  }

  function confirmClearAnnotations(): void {
    Modal.confirm({
      title: t("inspectionWork.imageEditor.removeAllAnnotations"),
      content: t("inspectionWork.imageEditor.removeAllConfirm"),
      okText: t("inspectionWork.figures.deleteConfirm"),
      cancelText: t("inspectionWork.canvas.cancel"),
      okButtonProps: { danger: true, autoInsertSpace: false },
      cancelButtonProps: { autoInsertSpace: false },
      onOk: () => {
        const base = editRef.current;
        if (base !== null) {
          commitState(clearAnnotations(base), base);
        }
      },
    });
  }

  const stage = (() => {
    if (edit === null) {
      return null;
    }
    const view = stageView(edit, STAGE_WIDTH, STAGE_HEIGHT);
    const factor = view.width / STAGE_WIDTH;
    const handle = 8 * factor;
    const crop = edit.crop;
    const dim =
      `M${view.x},${view.y} h${view.width} v${view.height} h${-view.width} Z ` +
      `M${crop.x},${crop.y} h${crop.width} v${crop.height} h${-crop.width} Z`;
    const cropCorners: Array<[Corner, number, number]> = [
      ["nw", crop.x, crop.y],
      ["ne", crop.x + crop.width, crop.y],
      ["sw", crop.x, crop.y + crop.height],
      ["se", crop.x + crop.width, crop.y + crop.height],
    ];
    const selected = edit.annotations.find((entry) => entry.annotation_id === selectedId) ?? null;
    const selectedRect = selected === null ? null : annotationSvgRect(edit, selected);
    return (
      <svg
        className="image-editor__stage"
        width={STAGE_WIDTH}
        height={STAGE_HEIGHT}
        viewBox={`${view.x} ${view.y} ${view.width} ${view.height}`}
        aria-label={t("inspectionWork.imageEditor.stage")}
        onMouseDown={handleStageMouseDown}
      >
        <rect
          x={view.x}
          y={view.y}
          width={view.width}
          height={view.height}
          fill="#f6f8fa"
          data-drag={mode === "move" ? "pan" : undefined}
        />
        <image
          href={contentUrl}
          width={edit.source_width}
          height={edit.source_height}
          transform={contentSvgTransform(edit)}
          data-drag={mode === "move" ? "pan" : undefined}
        />
        <path d={dim} fill="rgba(16,22,26,0.45)" fillRule="evenodd" pointerEvents="none" />
        <rect
          x={crop.x}
          y={crop.y}
          width={crop.width}
          height={crop.height}
          fill="none"
          stroke="#0969da"
          strokeWidth={2 * factor}
          data-drag={mode === "crop" ? "crop-move" : undefined}
          pointerEvents={mode === "crop" ? "all" : "none"}
        />
        {mode === "crop" &&
          cropCorners.map(([corner, x, y]) => (
            <rect
              key={corner}
              x={x - handle / 2}
              y={y - handle / 2}
              width={handle}
              height={handle}
              fill="#ffffff"
              stroke="#0969da"
              strokeWidth={factor}
              data-drag="crop-resize"
              data-corner={corner}
            />
          ))}
        {edit.annotations.map((annotation) => {
          const rect = annotationSvgRect(edit, annotation);
          return (
            <rect
              key={annotation.annotation_id}
              {...rect}
              fill="none"
              stroke={annotation.color}
              strokeWidth={annotationStrokeWidth(edit, annotation.line_width)}
              pointerEvents="all"
              data-drag="annotation-move"
              data-annotation-id={annotation.annotation_id}
            />
          );
        })}
        {selected !== null &&
          selectedRect !== null &&
          rotatedCorners(
            selectedRect.x + selectedRect.width / 2,
            selectedRect.y + selectedRect.height / 2,
            selectedRect.width / 2,
            selectedRect.height / 2,
            edit.rotation + selected.rotation,
          ).map(([corner, x, y]) => (
            <rect
              key={corner}
              x={x - handle / 2}
              y={y - handle / 2}
              width={handle}
              height={handle}
              fill="#ffffff"
              stroke="#0969da"
              strokeWidth={factor}
              data-drag="annotation-resize"
              data-corner={corner}
              data-annotation-id={selected.annotation_id}
            />
          ))}
      </svg>
    );
  })();

  const outOfCrop = edit === null ? 0 : edit.annotations.length - visibleAnnotations(edit).length;

  const footer = (
    <div className="image-editor__footer">
      <Button size="small" autoInsertSpace={false} disabled={undoStack.length === 0} onClick={undo}>
        {t("inspectionWork.imageEditor.undo")}
      </Button>
      <Button size="small" autoInsertSpace={false} disabled={redoStack.length === 0} onClick={redo}>
        {t("inspectionWork.imageEditor.redo")}
      </Button>
      <Button
        size="small"
        autoInsertSpace={false}
        disabled={edit === null}
        onClick={resetTransformState}
      >
        {t("inspectionWork.imageEditor.resetTransform")}
      </Button>
      <Button
        size="small"
        danger
        autoInsertSpace={false}
        disabled={edit === null || edit.annotations.length === 0}
        onClick={confirmClearAnnotations}
      >
        {t("inspectionWork.imageEditor.removeAllAnnotations")}
      </Button>
      <Button
        size="small"
        type="primary"
        autoInsertSpace={false}
        loading={closing}
        style={{ marginInlineStart: "auto" }}
        onClick={() => void requestClose()}
      >
        {t("inspectionWork.imageEditor.close")}
      </Button>
    </div>
  );

  return (
    <Modal
      open
      title={t("inspectionWork.imageEditor.title", { name })}
      width={760}
      onCancel={() => void requestClose()}
      footer={footer}
    >
      <div className="image-editor">
        <img
          ref={sourceRef}
          className="image-editor__source"
          src={contentUrl}
          alt=""
          aria-hidden="true"
          onLoad={handleSourceLoad}
        />
        <div className="image-editor__header">
          <Tag color={SAVE_COLORS[saveState]}>{t(`inspectionWork.saveState.${saveState}`)}</Tag>
          <Radio.Group
            size="small"
            optionType="button"
            value={mode}
            aria-label={t("inspectionWork.imageEditor.editMode")}
            onChange={(event) => setMode(event.target.value)}
            options={[
              { value: "move", label: t("inspectionWork.imageEditor.moveMode") },
              { value: "crop", label: t("inspectionWork.imageEditor.cropMode") },
            ]}
          />
          <Button
            size="small"
            autoInsertSpace={false}
            disabled={edit === null || edit.annotations.length >= MAX_ANNOTATIONS}
            onClick={addAnnotation}
          >
            {t("inspectionWork.imageEditor.addAnnotation")}
          </Button>
        </div>
        {saveState === "failed" && (
          <div className="image-editor__error" role="alert">
            <span>{t("inspectionWork.imageEditor.saveFailed")}</span>
            <Button size="small" autoInsertSpace={false} onClick={onRetrySave}>
              {t("inspectionWork.retrySave")}
            </Button>
          </div>
        )}
        {edit === null ? (
          <p className="image-editor__loading">{t("inspectionWork.imageEditor.loading")}</p>
        ) : (
          <div className="image-editor__body">
            {stage}
            {outOfCrop > 0 && (
              <p className="image-editor__notice" role="status">
                {t("inspectionWork.imageEditor.outOfCrop", { count: outOfCrop })}
              </p>
            )}
            <div className="image-editor__fields">
              <NumberField
                label={t("inspectionWork.imageEditor.rotation")}
                value={edit.rotation}
                onCommit={(value) => commitState({ ...edit, rotation: value }, edit)}
              />
              <NumberField
                label={t("inspectionWork.imageEditor.scale")}
                value={edit.scale}
                onCommit={(value) => commitState({ ...edit, scale: value }, edit)}
              />
              <NumberField
                label={t("inspectionWork.imageEditor.translateX")}
                value={edit.translate.x}
                onCommit={(value) =>
                  commitState({ ...edit, translate: { ...edit.translate, x: value } }, edit)
                }
              />
              <NumberField
                label={t("inspectionWork.imageEditor.translateY")}
                value={edit.translate.y}
                onCommit={(value) =>
                  commitState({ ...edit, translate: { ...edit.translate, y: value } }, edit)
                }
              />
              <NumberField
                label={t("inspectionWork.imageEditor.cropX")}
                value={edit.crop.x}
                onCommit={(value) =>
                  commitState({ ...edit, crop: { ...edit.crop, x: value } }, edit)
                }
              />
              <NumberField
                label={t("inspectionWork.imageEditor.cropY")}
                value={edit.crop.y}
                onCommit={(value) =>
                  commitState({ ...edit, crop: { ...edit.crop, y: value } }, edit)
                }
              />
              <NumberField
                label={t("inspectionWork.imageEditor.cropWidth")}
                value={edit.crop.width}
                onCommit={(value) =>
                  commitState({ ...edit, crop: { ...edit.crop, width: value } }, edit)
                }
              />
              <NumberField
                label={t("inspectionWork.imageEditor.cropHeight")}
                value={edit.crop.height}
                onCommit={(value) =>
                  commitState({ ...edit, crop: { ...edit.crop, height: value } }, edit)
                }
              />
            </div>
            <div className="image-editor__annotations">
              <div className="image-editor__annotation-list">
                {edit.annotations.length === 0 && (
                  <p className="image-editor__empty">
                    {t("inspectionWork.imageEditor.noAnnotations")}
                  </p>
                )}
                {edit.annotations.map((annotation, index) => (
                  <div className="image-editor__annotation" key={annotation.annotation_id}>
                    <Button
                      size="small"
                      type={selectedId === annotation.annotation_id ? "primary" : "default"}
                      autoInsertSpace={false}
                      onClick={() => setSelectedId(annotation.annotation_id)}
                    >
                      {t("inspectionWork.imageEditor.annotationItem", { index: index + 1 })}
                    </Button>
                    <div className="image-editor__fields">
                      <NumberField
                        label={t("inspectionWork.imageEditor.annotationCenterX")}
                        value={annotation.cx}
                        onCommit={(value) =>
                          updateAnnotation(annotation.annotation_id, { cx: value })
                        }
                      />
                      <NumberField
                        label={t("inspectionWork.imageEditor.annotationCenterY")}
                        value={annotation.cy}
                        onCommit={(value) =>
                          updateAnnotation(annotation.annotation_id, { cy: value })
                        }
                      />
                      <NumberField
                        label={t("inspectionWork.imageEditor.annotationWidth")}
                        value={annotation.width}
                        onCommit={(value) =>
                          updateAnnotation(annotation.annotation_id, { width: value })
                        }
                      />
                      <NumberField
                        label={t("inspectionWork.imageEditor.annotationHeight")}
                        value={annotation.height}
                        onCommit={(value) =>
                          updateAnnotation(annotation.annotation_id, { height: value })
                        }
                      />
                      <NumberField
                        label={t("inspectionWork.imageEditor.annotationRotation")}
                        value={annotation.rotation}
                        onCommit={(value) =>
                          updateAnnotation(annotation.annotation_id, { rotation: value })
                        }
                      />
                      <label className="image-editor__color-field">
                        <span>{t("inspectionWork.imageEditor.annotationColor")}</span>
                        <input
                          className="image-editor__color"
                          type="color"
                          aria-label={t("inspectionWork.imageEditor.annotationColor")}
                          value={annotation.color}
                          onChange={(event) =>
                            updateAnnotation(annotation.annotation_id, {
                              color: event.target.value,
                            })
                          }
                        />
                      </label>
                      <Radio.Group
                        size="small"
                        optionType="button"
                        aria-label={t("inspectionWork.imageEditor.annotationLineWidth")}
                        value={annotation.line_width}
                        onChange={(event) =>
                          updateAnnotation(annotation.annotation_id, {
                            line_width: event.target.value,
                          })
                        }
                        options={[
                          { value: "thin", label: t("inspectionWork.imageEditor.lineWidthThin") },
                          {
                            value: "medium",
                            label: t("inspectionWork.imageEditor.lineWidthMedium"),
                          },
                          { value: "thick", label: t("inspectionWork.imageEditor.lineWidthThick") },
                        ]}
                      />
                      <Button
                        size="small"
                        danger
                        autoInsertSpace={false}
                        onClick={() => removeAnnotation(annotation.annotation_id)}
                      >
                        {t("inspectionWork.imageEditor.deleteAnnotation")}
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
