/* eslint-disable react-hooks/refs -- the editor keeps the in-flight gesture,
   wheel debounce and keyboard shortcuts in refs so a mouse move never has to
   wait for a render; the visible state is mirrored in React state. */

import {
  BorderOutlined,
  CloseOutlined,
  RedoOutlined,
  ReloadOutlined,
  RotateLeftOutlined,
  RotateRightOutlined,
  SelectOutlined,
  SwapOutlined,
  UndoOutlined,
} from "@ant-design/icons";
import { Button, Modal, Select, Slider, Tag, Tooltip } from "antd";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";

import type { ImageEditAnnotation, ImageEditState } from "../api/inspectionWork";
import {
  CROP_HANDLES,
  MAX_ANNOTATIONS,
  annotationPlaneRect,
  annotationStrokeWidth,
  annotationSvgRect,
  appliedView,
  clampCropToBounds,
  contentSvgTransform,
  cropModeView,
  defaultEditState,
  dragAnnotationMove,
  dragAnnotationResize,
  dragCropMove,
  dragCropResize,
  dragPan,
  fitCropToAspect,
  flipAxis,
  normalizeEditState,
  planeToContent,
  resetTransform,
  rotateBy,
  toEditState,
  transformedBounds,
  visibleAnnotations,
  zoomAround,
  type CropHandle,
  type EditPoint,
  type EditRect,
  type EditState,
} from "./imageEditState";
import "./InspectionImageEditor.css";

/** Non-destructive image editor of one figure usage (ticket 18, 07).

  The modal is a fixed, centred work area: title bar and toolbar stay put, the
  stage takes the remaining space and scales the image to fit, so nothing ever
  scrolls. Crop is a mouse mode with a draggable frame, eight handles, wheel
  zoom and a free-angle slider. Leaving the mode applies the crop; the same
  transform drives the preview and the applied result.

  The component owns a session copy of the edit state plus an in-memory undo
  and redo history. A gesture only re-renders the stage; one history entry and
  one autosave are produced when it ends. Closing awaits the last save through
  the parent.
*/

/** jsdom and the first paint before ResizeObserver runs use this fallback. */
const FALLBACK_STAGE = { width: 900, height: 520 };
const HISTORY_LIMIT = 100;
const DEFAULT_COLOR = "#ff0000";
const DEFAULT_LINE_WIDTH: ImageEditAnnotation["line_width"] = "medium";

const ASPECT_KEYS = ["free", "source", "1:1", "4:3", "3:4", "16:9", "9:16"] as const;
type AspectKey = (typeof ASPECT_KEYS)[number];

export type ImageEditorSaveState = "unsaved" | "saving" | "saved" | "failed";

type EditorMode = "select" | "crop";

type Gesture = {
  kind: "crop-pan" | "crop-move" | "crop-resize" | "annotation-move" | "annotation-resize";
  handle: CropHandle | null;
  corner: "nw" | "ne" | "sw" | "se" | null;
  annotationId: string | null;
  startX: number;
  startY: number;
  /** Plane units per screen pixel, fixed for the whole gesture. */
  factor: number;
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

/** antd v6 dropped CropOutlined; this is the same crop glyph drawn locally. */
function CropIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="1em"
      height="1em"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M6 2v14a2 2 0 0 0 2 2h14" />
      <path d="M2 6h14a2 2 0 0 1 2 2v14" />
    </svg>
  );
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

function aspectRatioFor(key: AspectKey, state: EditState): number | null {
  switch (key) {
    case "free":
      return null;
    case "source":
      return state.source_width / state.source_height;
    case "1:1":
      return 1;
    case "4:3":
      return 4 / 3;
    case "3:4":
      return 3 / 4;
    case "16:9":
      return 16 / 9;
    case "9:16":
      return 9 / 16;
  }
}

function rotatedOffset(angle: number, x: number, y: number): EditPoint {
  const radians = (angle * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  return { x: x * cos - y * sin, y: x * sin + y * cos };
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
  const checkerId = `image-editor-checker-${useId().replace(/:/g, "")}`;
  const clipId = `image-editor-clip-${useId().replace(/:/g, "")}`;
  const [edit, setEditState] = useState<EditState | null>(() => toEditState(initialEdit));
  const editRef = useRef<EditState | null>(edit);
  const [undoStack, setUndoStack] = useState<EditState[]>([]);
  const [redoStack, setRedoStack] = useState<EditState[]>([]);
  const [mode, setMode] = useState<EditorMode>("select");
  const modeRef = useRef<EditorMode>("select");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selectedIdRef = useRef<string | null>(null);
  const [aspect, setAspect] = useState<AspectKey>("free");
  const [closing, setClosing] = useState(false);
  const [gestureActive, setGestureActive] = useState(false);
  const [stageSize, setStageSize] = useState(FALLBACK_STAGE);
  const gestureRef = useRef<Gesture | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const stageWrapRef = useRef<HTMLDivElement | null>(null);
  const sourceRef = useRef<HTMLImageElement | null>(null);
  const onCommitRef = useRef(onCommit);
  const wheelBaseRef = useRef<EditState | null>(null);
  const wheelTimerRef = useRef<number | null>(null);
  const rotationBaseRef = useRef<EditState | null>(null);
  const keyboardRef = useRef({
    undo: () => {},
    redo: () => {},
    deleteSelected: () => {},
    escape: () => {},
    hasSelection: false,
  });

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
    setUndoStack((stack) => [...stack, base].slice(-HISTORY_LIMIT));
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
    setRedoStack([base, ...redoStack].slice(0, HISTORY_LIMIT));
    const restored = normalizeEditState(previous);
    setEdit(restored);
    setSelectedId(null);
    onCommitRef.current(restored);
  }

  function redo(): void {
    const base = editRef.current;
    const next = redoStack[0];
    if (base === null || next === undefined) {
      return;
    }
    setRedoStack(redoStack.slice(1));
    setUndoStack([...undoStack, base].slice(-HISTORY_LIMIT));
    const restored = normalizeEditState(next);
    setEdit(restored);
    setSelectedId(null);
    onCommitRef.current(restored);
  }

  function deleteSelected(): void {
    const base = editRef.current;
    const id = selectedIdRef.current;
    if (base === null || id === null) {
      return;
    }
    if (!base.annotations.some((annotation) => annotation.annotation_id === id)) {
      return;
    }
    commitState(
      {
        ...base,
        annotations: base.annotations.filter((annotation) => annotation.annotation_id !== id),
      },
      base,
    );
    setSelectedId(null);
  }

  function leaveCrop(): void {
    flushWheelCommit();
    modeRef.current = "select";
    setMode("select");
  }

  function changeMode(next: EditorMode): void {
    if (next === modeRef.current) {
      return;
    }
    if (next === "crop") {
      flushWheelCommit();
      setSelectedId(null);
      setAspect("free");
    } else {
      flushWheelCommit();
    }
    modeRef.current = next;
    setMode(next);
  }

  keyboardRef.current = {
    undo,
    redo,
    deleteSelected,
    escape: () => {
      if (modeRef.current === "crop") {
        leaveCrop();
      } else {
        setSelectedId(null);
      }
    },
    hasSelection: selectedId !== null,
  };

  function flushWheelCommit(): void {
    if (wheelTimerRef.current !== null) {
      window.clearTimeout(wheelTimerRef.current);
      wheelTimerRef.current = null;
    }
    const base = wheelBaseRef.current;
    wheelBaseRef.current = null;
    const current = editRef.current;
    if (base !== null && current !== null) {
      commitState(current, base);
    }
  }

  // Editor shortcuts run in the capture phase and mark the event handled so
  // the canvas keyboard listener behind the modal never sees the same key.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent): void {
      if (event.defaultPrevented || isTextEntryElement(document.activeElement)) {
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        keyboardRef.current.escape();
        return;
      }
      if (event.key === "Delete" || event.key === "Backspace") {
        if (keyboardRef.current.hasSelection) {
          event.preventDefault();
          keyboardRef.current.deleteSelected();
        }
        return;
      }
      if (!(event.ctrlKey || event.metaKey) || event.altKey) {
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

  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);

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

  useEffect(() => {
    const element = stageWrapRef.current;
    if (element === null) {
      return;
    }
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect !== undefined && rect.width > 0 && rect.height > 0) {
        setStageSize({ width: rect.width, height: rect.height });
      }
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    return () => {
      if (wheelTimerRef.current !== null) {
        window.clearTimeout(wheelTimerRef.current);
      }
    };
  }, []);

  function currentView(): EditRect {
    const base = editRef.current;
    if (base === null) {
      return { x: 0, y: 0, width: 1, height: 1 };
    }
    return modeRef.current === "crop" ? cropModeView(base) : appliedView(base);
  }

  /** Screen pixels per plane unit for the current stage size and view. */
  function viewportScale(view: EditRect): number {
    const rect = svgRef.current?.getBoundingClientRect();
    const width = rect !== undefined && rect.width > 0 ? rect.width : stageSize.width;
    const height = rect !== undefined && rect.height > 0 ? rect.height : stageSize.height;
    return Math.min(width / Math.max(view.width, 1e-6), height / Math.max(view.height, 1e-6));
  }

  function clientToPlane(
    clientX: number,
    clientY: number,
    view: EditRect,
    scale: number,
  ): EditPoint {
    const rect = svgRef.current?.getBoundingClientRect();
    const left = rect !== undefined ? rect.left : 0;
    const top = rect !== undefined ? rect.top : 0;
    const width = rect !== undefined && rect.width > 0 ? rect.width : stageSize.width;
    const height = rect !== undefined && rect.height > 0 ? rect.height : stageSize.height;
    const offsetX = (width - view.width * scale) / 2;
    const offsetY = (height - view.height * scale) / 2;
    return {
      x: view.x + (clientX - left - offsetX) / scale,
      y: view.y + (clientY - top - offsetY) / scale,
    };
  }

  function handleStageMouseDown(event: ReactMouseEvent<SVGSVGElement>): void {
    if (event.button !== 0) {
      return;
    }
    const base = editRef.current;
    if (base === null) {
      return;
    }
    const target = event.target instanceof Element ? event.target.closest("[data-drag]") : null;
    const drag = target?.getAttribute("data-drag") ?? null;
    const view = currentView();
    const scale = viewportScale(view);
    const factor = 1 / Math.max(scale, 1e-6);
    const baseState: EditState = base;

    function start(kind: Gesture["kind"], extra: Partial<Gesture> = {}): void {
      event.preventDefault();
      gestureRef.current = {
        kind,
        handle: null,
        corner: null,
        annotationId: null,
        startX: event.clientX,
        startY: event.clientY,
        factor,
        base: baseState,
        latest: baseState,
        ...extra,
      };
      setGestureActive(true);
    }

    if (modeRef.current === "crop") {
      if (drag === "crop-pan") {
        start("crop-pan");
        return;
      }
      if (drag === "crop-move") {
        start("crop-move");
        return;
      }
      if (drag === "crop-resize") {
        const handle = (target?.getAttribute("data-handle") ?? "se") as CropHandle;
        start("crop-resize", { handle });
      }
      return;
    }

    const annotationId = target?.getAttribute("data-annotation-id") ?? null;
    if (annotationId !== null && drag === "annotation-move") {
      setSelectedId(annotationId);
      start("annotation-move", { annotationId });
      return;
    }
    if (annotationId !== null && drag === "annotation-resize") {
      const corner = (target?.getAttribute("data-corner") ?? "se") as Gesture["corner"];
      setSelectedId(annotationId);
      start("annotation-resize", { annotationId, corner });
      return;
    }
    setSelectedId(null);
  }

  function applyGesture(gesture: Gesture, dx: number, dy: number): EditState {
    switch (gesture.kind) {
      case "crop-pan":
        return dragPan(gesture.base, dx, dy);
      case "crop-move":
        return dragCropMove(gesture.base, dx, dy);
      case "crop-resize":
        return dragCropResize(
          gesture.base,
          gesture.handle ?? "se",
          dx,
          dy,
          aspectRatioFor(aspect, gesture.base),
        );
      case "annotation-move":
        return dragAnnotationMove(gesture.base, gesture.annotationId ?? "", dx, dy);
      case "annotation-resize":
        return dragAnnotationResize(
          gesture.base,
          gesture.annotationId ?? "",
          gesture.corner ?? "se",
          dx,
          dy,
        );
    }
  }

  useEffect(() => {
    if (!gestureActive) {
      return;
    }
    function onMouseMove(event: MouseEvent): void {
      const gesture = gestureRef.current;
      if (gesture === null) {
        return;
      }
      const dx = (event.clientX - gesture.startX) * gesture.factor;
      const dy = (event.clientY - gesture.startY) * gesture.factor;
      const next = normalizeEditState(applyGesture(gesture, dx, dy));
      gesture.latest = next;
      setEdit(next);
    }
    function onMouseUp(): void {
      const gesture = gestureRef.current;
      gestureRef.current = null;
      setGestureActive(false);
      if (gesture === null) {
        return;
      }
      commitState(gesture.latest, gesture.base);
    }
    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
    return () => {
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gestureActive]);

  function onWheelZoom(clientX: number, clientY: number, deltaY: number): void {
    if (modeRef.current !== "crop") {
      return;
    }
    const base = wheelBaseRef.current ?? editRef.current;
    const current = editRef.current;
    if (base === null || current === null) {
      return;
    }
    wheelBaseRef.current = base;
    const view = currentView();
    const scale = viewportScale(view);
    const anchor = clientToPlane(clientX, clientY, view, scale);
    const factor = Math.exp(-deltaY * 0.0015);
    setEdit(normalizeEditState(zoomAround(current, factor, anchor)));
    if (wheelTimerRef.current !== null) {
      window.clearTimeout(wheelTimerRef.current);
    }
    wheelTimerRef.current = window.setTimeout(() => {
      wheelTimerRef.current = null;
      flushWheelCommit();
    }, 220);
  }

  useEffect(() => {
    if (mode !== "crop") {
      return;
    }
    const element = svgRef.current;
    if (element === null) {
      return;
    }
    function onWheel(event: WheelEvent): void {
      event.preventDefault();
      onWheelZoom(event.clientX, event.clientY, event.deltaY);
    }
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  function rotate(delta: number): void {
    const base = editRef.current;
    if (base === null) {
      return;
    }
    commitState(rotateBy(base, delta), base);
  }

  function flip(axis: "x" | "y"): void {
    const base = editRef.current;
    if (base === null) {
      return;
    }
    commitState(flipAxis(base, axis), base);
  }

  function onRotationChange(value: number): void {
    const base = rotationBaseRef.current ?? editRef.current;
    if (base === null) {
      return;
    }
    rotationBaseRef.current = base;
    // A tiny accidental drag snaps back to zero instead of storing 1 degree.
    const rotation = Math.abs(value) <= 5 ? 0 : value;
    setEdit(normalizeEditState({ ...base, rotation }));
  }

  function onRotationComplete(): void {
    const base = rotationBaseRef.current;
    rotationBaseRef.current = null;
    const current = editRef.current;
    if (base !== null && current !== null) {
      commitState(current, base);
    }
  }

  function changeAspect(next: AspectKey): void {
    setAspect(next);
    const base = editRef.current;
    if (base === null) {
      return;
    }
    commitState(fitCropToAspect(base, aspectRatioFor(next, base)), base);
  }

  function resetCrop(): void {
    const base = editRef.current;
    if (base === null) {
      return;
    }
    setAspect("free");
    commitState(
      clampCropToBounds({
        ...base,
        crop: { x: 0, y: 0, width: base.source_width, height: base.source_height },
      }),
      base,
    );
  }

  function resetAll(): void {
    const base = editRef.current;
    if (base === null) {
      return;
    }
    setAspect("free");
    commitState(resetTransform(base), base);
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
      color: DEFAULT_COLOR,
      line_width: DEFAULT_LINE_WIDTH,
    };
    commitState({ ...base, annotations: [...base.annotations, annotation] }, base);
    setSelectedId(annotation.annotation_id);
  }

  async function requestClose(): Promise<void> {
    if (closing) {
      return;
    }
    flushWheelCommit();
    setClosing(true);
    try {
      await onClose();
    } finally {
      setClosing(false);
    }
  }

  function toolButton(
    label: string,
    icon: ReactNode,
    options: { active?: boolean; disabled?: boolean; danger?: boolean; onClick: () => void },
  ): ReactNode {
    return (
      <Tooltip key={label} title={label}>
        <Button
          type={options.active === true ? "primary" : "text"}
          size="small"
          aria-label={label}
          icon={icon}
          danger={options.danger === true}
          disabled={options.disabled === true}
          onClick={options.onClick}
        />
      </Tooltip>
    );
  }

  const title = (
    <div className="image-editor-titlebar">
      <div className="image-editor-title-main">
        <span className="image-editor-title-text">
          {t("inspectionWork.imageEditor.title", { name })}
        </span>
        <Tag color={SAVE_COLORS[saveState]} className="image-editor-save">
          {t(`inspectionWork.saveState.${saveState}`)}
        </Tag>
      </div>
    </div>
  );

  const outOfCrop = edit === null ? 0 : edit.annotations.length - visibleAnnotations(edit).length;

  const contextBar = (() => {
    if (edit === null) {
      return <div className="image-editor-context-hint" />;
    }
    if (mode === "crop") {
      return (
        <div className="image-editor-cropbar">
          {toolButton(t("inspectionWork.imageEditor.rotateLeft"), <RotateLeftOutlined />, {
            onClick: () => rotate(-90),
          })}
          {toolButton(t("inspectionWork.imageEditor.rotateRight"), <RotateRightOutlined />, {
            onClick: () => rotate(90),
          })}
          {toolButton(t("inspectionWork.imageEditor.flipHorizontal"), <SwapOutlined />, {
            onClick: () => flip("x"),
          })}
          {toolButton(t("inspectionWork.imageEditor.flipVertical"), <SwapOutlined rotate={90} />, {
            onClick: () => flip("y"),
          })}
          <Tooltip title={t("inspectionWork.imageEditor.angle")}>
            <div className="image-editor-slider-field">
              <span className="image-editor-slider-label">
                {t("inspectionWork.imageEditor.angle")}
              </span>
              <Slider
                className="image-editor-angle-slider"
                min={-180}
                max={180}
                step={1}
                value={edit.rotation}
                ariaLabelForHandle={t("inspectionWork.imageEditor.angle")}
                tooltip={{ formatter: (value) => `${value}°` }}
                onChange={onRotationChange}
                onChangeComplete={onRotationComplete}
              />
            </div>
          </Tooltip>
          <Tooltip title={t("inspectionWork.imageEditor.aspect")}>
            <Select
              size="small"
              className="image-editor-aspect-select"
              aria-label={t("inspectionWork.imageEditor.aspect")}
              value={aspect}
              options={ASPECT_KEYS.map((key) => ({
                value: key,
                label:
                  key === "free"
                    ? t("inspectionWork.imageEditor.aspectFree")
                    : key === "source"
                      ? t("inspectionWork.imageEditor.aspectSource")
                      : key,
              }))}
              onChange={(value: AspectKey) => changeAspect(value)}
              popupMatchSelectWidth={false}
            />
          </Tooltip>
          {toolButton(t("inspectionWork.imageEditor.resetCrop"), <ReloadOutlined />, {
            onClick: resetCrop,
          })}
        </div>
      );
    }
    return (
      <div className="image-editor-context-hint">
        {outOfCrop > 0
          ? t("inspectionWork.imageEditor.outOfCrop", { count: outOfCrop })
          : t("inspectionWork.imageEditor.selectHint")}
      </div>
    );
  })();

  const stage = (() => {
    if (edit === null) {
      return null;
    }
    const view = mode === "crop" ? cropModeView(edit) : appliedView(edit);
    const renderScale = Math.min(
      stageSize.width / Math.max(view.width, 1e-6),
      stageSize.height / Math.max(view.height, 1e-6),
    );
    const unit = 1 / Math.max(renderScale, 1e-6);
    const handleSize = 10 * unit;
    const strokeUnit = 1.4 * unit;
    // Checkerboard sits behind the image footprint; in crop mode the padding
    // stays plain, and in the applied view it fills the whole crop window.
    const planeBounds = mode === "crop" ? transformedBounds(edit) : view;
    const crop = edit.crop;
    const selected =
      edit.annotations.find((annotation) => annotation.annotation_id === selectedId) ?? null;
    const selectedPlane = selected === null ? null : annotationPlaneRect(edit, selected);
    const interactive = mode === "select";
    const handles =
      selectedPlane === null || !interactive
        ? []
        : (
            [
              ["nw", -1, -1],
              ["ne", 1, -1],
              ["sw", -1, 1],
              ["se", 1, 1],
            ] as const
          ).map(([corner, sx, sy]) => {
            const offset = rotatedOffset(
              selectedPlane.rotation,
              (sx * selectedPlane.width) / 2,
              (sy * selectedPlane.height) / 2,
            );
            return {
              corner,
              x: selectedPlane.cx + offset.x,
              y: selectedPlane.cy + offset.y,
            };
          });

    return (
      <svg
        ref={svgRef}
        className="image-editor-stage"
        viewBox={`${view.x} ${view.y} ${view.width} ${view.height}`}
        preserveAspectRatio="xMidYMid meet"
        aria-label={t("inspectionWork.imageEditor.stage")}
        onMouseDown={handleStageMouseDown}
      >
        <defs>
          <pattern id={checkerId} patternUnits="userSpaceOnUse" width="32" height="32">
            <rect width="32" height="32" fill="#ffffff" />
            <rect width="16" height="16" fill="#dde3ea" />
            <rect x="16" y="16" width="16" height="16" fill="#dde3ea" />
          </pattern>
          <clipPath id={clipId}>
            <rect x={0} y={0} width={edit.source_width} height={edit.source_height} />
          </clipPath>
        </defs>
        <rect
          x={view.x}
          y={view.y}
          width={view.width}
          height={view.height}
          fill="#e9edf2"
          pointerEvents="none"
        />
        <rect
          x={planeBounds.x}
          y={planeBounds.y}
          width={planeBounds.width}
          height={planeBounds.height}
          fill={`url(#${checkerId})`}
          pointerEvents="none"
        />
        {/* Image, annotations and the crop preview share one transform group,
            so flips, rotation and the applied view can never diverge. */}
        <g transform={contentSvgTransform(edit)}>
          <image
            href={contentUrl}
            x={0}
            y={0}
            width={edit.source_width}
            height={edit.source_height}
            preserveAspectRatio="none"
            pointerEvents="none"
          />
          <g clipPath={`url(#${clipId})`}>
            {edit.annotations.map((annotation) => (
              <rect
                key={annotation.annotation_id}
                {...annotationSvgRect(edit, annotation)}
                fill="transparent"
                stroke={annotation.color}
                strokeWidth={annotationStrokeWidth(edit, annotation.line_width)}
                strokeOpacity={mode === "crop" ? 0.28 : 1}
                pointerEvents={interactive ? "all" : "none"}
                data-drag={interactive ? "annotation-move" : undefined}
                data-annotation-id={annotation.annotation_id}
              />
            ))}
          </g>
        </g>
        {selectedPlane !== null && interactive && (
          <g>
            <rect
              x={selectedPlane.cx - selectedPlane.width / 2}
              y={selectedPlane.cy - selectedPlane.height / 2}
              width={selectedPlane.width}
              height={selectedPlane.height}
              transform={`rotate(${selectedPlane.rotation} ${selectedPlane.cx} ${selectedPlane.cy})`}
              fill="none"
              stroke="#0969da"
              strokeWidth={strokeUnit}
              strokeDasharray={`${5 * unit} ${4 * unit}`}
              pointerEvents="none"
            />
            {handles.map((handle) => (
              <rect
                key={handle.corner}
                x={handle.x - handleSize / 2}
                y={handle.y - handleSize / 2}
                width={handleSize}
                height={handleSize}
                fill="#ffffff"
                stroke="#0969da"
                strokeWidth={strokeUnit}
                data-drag="annotation-resize"
                data-corner={handle.corner}
                data-annotation-id={selected?.annotation_id}
              />
            ))}
          </g>
        )}
        {mode === "crop" && (
          <g>
            <rect
              x={crop.x}
              y={crop.y}
              width={crop.width}
              height={crop.height}
              fill="transparent"
              data-drag="crop-pan"
            />
            <rect
              x={crop.x}
              y={crop.y}
              width={crop.width}
              height={crop.height}
              fill="none"
              stroke="rgba(0,0,0,0.55)"
              strokeWidth={3 * unit}
              pointerEvents="none"
            />
            <rect
              x={crop.x}
              y={crop.y}
              width={crop.width}
              height={crop.height}
              fill="none"
              stroke="#ffffff"
              strokeWidth={1.4 * unit}
              pointerEvents="none"
            />
            {[1, 2].map((third) => (
              <g key={third} pointerEvents="none">
                <line
                  x1={crop.x + (crop.width * third) / 3}
                  y1={crop.y}
                  x2={crop.x + (crop.width * third) / 3}
                  y2={crop.y + crop.height}
                  stroke="rgba(255,255,255,0.45)"
                  strokeWidth={strokeUnit}
                  strokeDasharray={`${4 * unit} ${4 * unit}`}
                />
                <line
                  x1={crop.x}
                  y1={crop.y + (crop.height * third) / 3}
                  x2={crop.x + crop.width}
                  y2={crop.y + (crop.height * third) / 3}
                  stroke="rgba(255,255,255,0.45)"
                  strokeWidth={strokeUnit}
                  strokeDasharray={`${4 * unit} ${4 * unit}`}
                />
              </g>
            ))}
            <circle
              cx={crop.x + crop.width / 2}
              cy={crop.y + crop.height / 2}
              r={11 * unit}
              fill="rgba(9,105,218,0.92)"
              stroke="#ffffff"
              strokeWidth={strokeUnit}
              data-drag="crop-move"
            />
            <path
              d={`M${crop.x + crop.width / 2 - 5 * unit},${crop.y + crop.height / 2} h${
                10 * unit
              } M${crop.x + crop.width / 2},${crop.y + crop.height / 2 - 5 * unit} v${10 * unit}`}
              stroke="#ffffff"
              strokeWidth={strokeUnit}
              pointerEvents="none"
            />
            {CROP_HANDLES.map(([handle, sx, sy]) => (
              <rect
                key={handle}
                x={crop.x + sx * crop.width - handleSize / 2}
                y={crop.y + sy * crop.height - handleSize / 2}
                width={handleSize}
                height={handleSize}
                fill="#ffffff"
                stroke="#0969da"
                strokeWidth={strokeUnit}
                data-drag="crop-resize"
                data-handle={handle}
              />
            ))}
          </g>
        )}
      </svg>
    );
  })();

  return (
    <Modal
      open
      centered
      closable={false}
      keyboard={false}
      footer={null}
      width="min(1200px, 96vw)"
      title={title}
      className="image-editor-modal"
      onCancel={() => void requestClose()}
      styles={{
        container: {
          height: "min(880px, 92vh)",
          maxHeight: "min(880px, 92vh)",
          display: "flex",
          flexDirection: "column",
          padding: 0,
          overflow: "hidden",
        },
        header: {
          margin: 0,
          padding: "10px 16px",
          borderBottom: "1px solid #e5e9ef",
          flex: "0 0 auto",
        },
        body: {
          flex: "1 1 auto",
          minHeight: 0,
          overflow: "hidden",
          padding: 0,
          display: "flex",
          flexDirection: "column",
        },
      }}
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
        <div className="image-editor-toolbar">
          {toolButton(t("inspectionWork.imageEditor.selectTool"), <SelectOutlined />, {
            active: mode === "select",
            onClick: () => changeMode("select"),
          })}
          {toolButton(t("inspectionWork.imageEditor.cropTool"), <CropIcon />, {
            active: mode === "crop",
            onClick: () => changeMode("crop"),
          })}
          {toolButton(t("inspectionWork.imageEditor.addAnnotation"), <BorderOutlined />, {
            disabled: edit === null || edit.annotations.length >= MAX_ANNOTATIONS,
            onClick: addAnnotation,
          })}
          <span className="image-editor-toolbar__divider" />
          {toolButton(t("inspectionWork.imageEditor.undo"), <UndoOutlined />, {
            disabled: undoStack.length === 0,
            onClick: undo,
          })}
          {toolButton(t("inspectionWork.imageEditor.redo"), <RedoOutlined />, {
            disabled: redoStack.length === 0,
            onClick: redo,
          })}
          {toolButton(t("inspectionWork.imageEditor.resetTransform"), <ReloadOutlined />, {
            disabled: edit === null,
            onClick: resetAll,
          })}
          <span className="image-editor-toolbar__spacer" />
          {toolButton(t("inspectionWork.imageEditor.close"), <CloseOutlined />, {
            disabled: closing,
            onClick: () => void requestClose(),
          })}
        </div>
        {saveState === "failed" && (
          <div className="image-editor-error" role="alert">
            <span>{t("inspectionWork.imageEditor.saveFailed")}</span>
            <Button size="small" autoInsertSpace={false} onClick={onRetrySave}>
              {t("inspectionWork.retrySave")}
            </Button>
          </div>
        )}
        <div className="image-editor-stage-wrap" ref={stageWrapRef}>
          {edit === null ? (
            <p className="image-editor-loading">{t("inspectionWork.imageEditor.loading")}</p>
          ) : (
            stage
          )}
        </div>
        <div className="image-editor-contextbar">{contextBar}</div>
      </div>
    </Modal>
  );
}
