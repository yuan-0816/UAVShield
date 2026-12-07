import { Modal, Tag } from "antd";
import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { useTranslation } from "react-i18next";

import {
  inspectionMaterialContentUrl,
  type InspectionMaterialRecord,
  type InspectionWorkTarget,
} from "../api/inspectionWork";
import { applyGesture, type Gesture } from "./imageEditorGesture";
import {
  contentSvgTransform,
  defaultEditState,
  normalizeEditState,
  zoomAround,
  type EditPoint,
  type EditState,
} from "./imageEditState";
import { formatMaterialSize } from "./inspectionMaterialFormat";

type InspectionMaterialViewerProps = {
  projectPath: string;
  testItemId: string;
  target: InspectionWorkTarget;
  record: InspectionMaterialRecord;
  position: number;
  total: number;
  onPrevious: () => void;
  onNext: () => void;
  onClose: () => void;
};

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

/** In-app photo viewer of one material (ticket 06).

  The stage reuses the image editor's pan and zoom geometry: `applyGesture`
  for crop-pan and `zoomAround` for the wheel, both kept in the editor's edit
  state with the whole photo as the fixed view. The viewer adds no crop,
  annotation, rotation or export controls; double-click restores the fit.
*/
export function InspectionMaterialViewer({
  projectPath,
  testItemId,
  target,
  record,
  position,
  total,
  onPrevious,
  onNext,
  onClose,
}: InspectionMaterialViewerProps) {
  const { t } = useTranslation();
  const contentUrl = inspectionMaterialContentUrl(
    projectPath,
    testItemId,
    target,
    record.material_id,
    record.content_version ?? null,
    "display",
  );
  const [edit, setEditState] = useState<EditState | null>(null);
  const editRef = useRef<EditState | null>(null);
  const gestureRef = useRef<Gesture | null>(null);
  const [gestureActive, setGestureActive] = useState(false);
  const sourceRef = useRef<HTMLImageElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);

  function setEdit(next: EditState | null): void {
    editRef.current = next;
    setEditState(next);
  }

  function handleSourceLoad(): void {
    const image = sourceRef.current;
    const width = image?.naturalWidth ?? 0;
    const height = image?.naturalHeight ?? 0;
    if (width > 0 && height > 0) {
      setEdit(defaultEditState(width, height));
    }
  }

  function resetView(): void {
    const width = editRef.current?.source_width ?? sourceRef.current?.naturalWidth ?? 0;
    const height = editRef.current?.source_height ?? sourceRef.current?.naturalHeight ?? 0;
    if (width > 0 && height > 0) {
      setEdit(defaultEditState(width, height));
    }
  }

  function clientToPlane(clientX: number, clientY: number): EditPoint | null {
    const svg = svgRef.current;
    const state = editRef.current;
    if (svg === null || state === null) {
      return null;
    }
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      return null;
    }
    const scale = Math.min(rect.width / state.source_width, rect.height / state.source_height);
    if (scale <= 0) {
      return null;
    }
    return {
      x: (clientX - rect.left - (rect.width - state.source_width * scale) / 2) / scale,
      y: (clientY - rect.top - (rect.height - state.source_height * scale) / 2) / scale,
    };
  }

  function handleStageMouseDown(event: ReactMouseEvent<SVGSVGElement>): void {
    if (event.button !== 0) {
      return;
    }
    const state = editRef.current;
    if (state === null) {
      return;
    }
    const rect = svgRef.current?.getBoundingClientRect();
    const scale = Math.min(
      (rect?.width ?? 0) / state.source_width,
      (rect?.height ?? 0) / state.source_height,
    );
    event.preventDefault();
    gestureRef.current = {
      kind: "crop-pan",
      handle: null,
      annotationId: null,
      startX: event.clientX,
      startY: event.clientY,
      factor: 1 / Math.max(scale, 1e-6),
      startPlane: { x: 0, y: 0 },
      startAngle: 0,
      minPlane: 1,
      drawColor: "#000000",
      base: state,
      latest: state,
    };
    setGestureActive(true);
  }

  useEffect(() => {
    if (!gestureActive) {
      return undefined;
    }
    function onMouseMove(event: MouseEvent): void {
      const gesture = gestureRef.current;
      if (gesture === null) {
        return;
      }
      const dx = (event.clientX - gesture.startX) * gesture.factor;
      const dy = (event.clientY - gesture.startY) * gesture.factor;
      gesture.latest = normalizeEditState(applyGesture(gesture, dx, dy, false, null));
      setEdit(gesture.latest);
    }
    function onMouseUp(): void {
      gestureRef.current = null;
      setGestureActive(false);
    }
    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
    return () => {
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
    };
  }, [gestureActive]);

  useEffect(() => {
    const element = stageRef.current;
    if (element === null) {
      return undefined;
    }
    function onWheel(event: WheelEvent): void {
      const state = editRef.current;
      if (state === null) {
        return;
      }
      const anchor = clientToPlane(event.clientX, event.clientY);
      if (anchor === null) {
        return;
      }
      event.preventDefault();
      const factor = Math.exp(-event.deltaY * 0.0015);
      setEdit(normalizeEditState(zoomAround(state, factor, anchor)));
    }
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, []);

  // Viewer shortcuts run in the capture phase so the canvas behind the modal
  // never sees the same key. A focused text field keeps its arrow keys.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent): void {
      if (event.defaultPrevented || isTextEntryElement(document.activeElement)) {
        return;
      }
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        event.stopPropagation();
        onPrevious();
        return;
      }
      if (event.key === "ArrowRight") {
        event.preventDefault();
        event.stopPropagation();
        onNext();
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    }
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [onClose, onNext, onPrevious]);

  return (
    <Modal
      open
      centered
      keyboard={false}
      footer={null}
      width="min(1100px, 94vw)"
      title={record.display_name}
      className="inspection-material-viewer-modal"
      styles={{ body: { padding: 0 } }}
      onCancel={onClose}
    >
      <div className="inspection-material-viewer">
        <img
          ref={sourceRef}
          className="inspection-material-viewer__source"
          src={contentUrl}
          alt=""
          aria-hidden="true"
          onLoad={handleSourceLoad}
        />
        <div ref={stageRef} className="inspection-material-viewer__stage-wrap">
          {record.presence !== "normal" ? (
            <p className="inspection-material-viewer__loading">
              {t("inspectionWork.materials.viewerUnavailable")}
            </p>
          ) : edit === null ? (
            <p className="inspection-material-viewer__loading">
              {t("inspectionWork.imageEditor.loading")}
            </p>
          ) : (
            <svg
              ref={svgRef}
              className={
                gestureActive
                  ? "inspection-material-viewer__stage inspection-material-viewer__stage--dragging"
                  : "inspection-material-viewer__stage"
              }
              viewBox={`0 0 ${edit.source_width} ${edit.source_height}`}
              preserveAspectRatio="xMidYMid meet"
              aria-label={t("inspectionWork.materials.viewerImageLabel")}
              onMouseDown={handleStageMouseDown}
              onDoubleClick={resetView}
            >
              <image
                href={contentUrl}
                x={0}
                y={0}
                width={edit.source_width}
                height={edit.source_height}
                preserveAspectRatio="none"
                transform={contentSvgTransform(edit)}
                pointerEvents="none"
              />
            </svg>
          )}
        </div>
        <div className="inspection-material-viewer__meta">
          <div className="inspection-material-viewer__summary">
            <Tag color={record.used ? "success" : "default"}>
              {t(record.used ? "inspectionWork.materials.used" : "inspectionWork.materials.unused")}
            </Tag>
            <span className="inspection-material-viewer__position">
              {t("inspectionWork.materials.viewerPosition", { current: position, total })}
            </span>
            <span className="inspection-material-viewer__hint">
              {t("inspectionWork.materials.viewerHint")}
            </span>
          </div>
          <div className="inspection-material-viewer__meta-line">
            <span>
              {t("inspectionWork.materials.originalName", { value: record.original_filename })}
            </span>
            <span>{formatMaterialSize(t, record.size_bytes)}</span>
          </div>
          <p
            className={
              record.description === ""
                ? "inspection-material-viewer__description inspection-material-viewer__description--empty"
                : "inspection-material-viewer__description"
            }
          >
            {record.description === ""
              ? t("inspectionWork.materials.descriptionEmpty")
              : record.description}
          </p>
        </div>
      </div>
    </Modal>
  );
}
