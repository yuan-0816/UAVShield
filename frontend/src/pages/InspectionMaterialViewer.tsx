import { LeftOutlined, RightOutlined } from "@ant-design/icons";
import { Button, Modal } from "antd";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { inspectionMaterialContentUrl } from "../api/inspectionWork";
import type { InspectionMaterialRecord, InspectionWorkTarget } from "../api/inspectionWork";
import { MaterialFacts } from "./MaterialFacts";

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

type View = { scale: number; x: number; y: number };

const MIN_SCALE = 1;
const MAX_SCALE = 8;
const VIEW_RESET: View = { scale: MIN_SCALE, x: 0, y: 0 };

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

function clampScale(value: number): number {
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, value));
}

/** In-app photo viewer of one material (ticket 06).

  Pan with the mouse, zoom with the wheel around the cursor and double-click to
  reset. No crop, annotation, rotation or export controls. The image is shown
  fitted; the transform starts at scale 1 so there is never a blank stage. */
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
  const [stageEl, setStageEl] = useState<HTMLDivElement | null>(null);
  const [view, setView] = useState<View>(VIEW_RESET);
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<{ pointerX: number; pointerY: number; x: number; y: number } | null>(null);

  useEffect(() => {
    const element = stageEl;
    if (element === null) {
      return undefined;
    }
    function onWheel(event: WheelEvent): void {
      event.preventDefault();
      const rect = element?.getBoundingClientRect();
      if (rect === undefined || rect.width <= 0 || rect.height <= 0) {
        return;
      }
      // 滑鼠滾輪可能以「行」或「頁」回報，直接拿 deltaY 當像素會幾乎沒反應。
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 100 : 1;
      const delta = event.deltaY * unit;
      const offsetX = event.clientX - rect.left - rect.width / 2;
      const offsetY = event.clientY - rect.top - rect.height / 2;
      setView((current) => {
        const scale = clampScale(current.scale * Math.exp(-delta * 0.0016));
        const ratio = 1 - scale / current.scale;
        return {
          scale,
          x: current.x + ratio * offsetX,
          y: current.y + ratio * offsetY,
        };
      });
    }
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [stageEl]);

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
        <div
          ref={setStageEl}
          className="inspection-material-viewer__stage-wrap"
          data-dragging={dragging}
          onPointerDown={(event) => {
            if (event.button !== 0 || record.presence !== "normal") return;
            // 按鈕（上下張）要能收到自己的點擊，不能被舞台的拖曳接管。
            if (event.target instanceof Element && event.target.closest("button") !== null) return;
            // jsdom 沒有 pointer capture；實機才有，缺了也不影響拖曳。
            try {
              event.currentTarget.setPointerCapture(event.pointerId);
            } catch {
              // 忽略：瀏覽器以外沒有指標捕獲。
            }
            dragRef.current = {
              pointerX: event.clientX,
              pointerY: event.clientY,
              x: view.x,
              y: view.y,
            };
            setDragging(true);
          }}
          onPointerMove={(event) => {
            const drag = dragRef.current;
            if (drag === null) return;
            setView((current) => ({
              ...current,
              x: drag.x + (event.clientX - drag.pointerX),
              y: drag.y + (event.clientY - drag.pointerY),
            }));
          }}
          onPointerUp={() => {
            dragRef.current = null;
            setDragging(false);
          }}
          onPointerCancel={() => {
            dragRef.current = null;
            setDragging(false);
          }}
          onDoubleClick={(event) => {
            if (event.target instanceof Element && event.target.closest("button") !== null) return;
            setView(VIEW_RESET);
          }}
        >
          {record.presence !== "normal" ? (
            <p className="inspection-material-viewer__loading">
              {t("inspectionWork.materials.viewerUnavailable")}
            </p>
          ) : (
            <>
              <img
                className="inspection-material-viewer__image"
                src={contentUrl}
                alt={record.display_name}
                draggable={false}
                style={{
                  transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})`,
                }}
              />
              <Button
                className="inspection-material-viewer__nav inspection-material-viewer__nav--prev"
                shape="circle"
                icon={<LeftOutlined />}
                aria-label={t("inspectionWork.materials.viewerPrevious")}
                title={t("inspectionWork.materials.viewerPrevious")}
                onClick={(event) => {
                  event.stopPropagation();
                  onPrevious();
                }}
              />
              <Button
                className="inspection-material-viewer__nav inspection-material-viewer__nav--next"
                shape="circle"
                icon={<RightOutlined />}
                aria-label={t("inspectionWork.materials.viewerNext")}
                title={t("inspectionWork.materials.viewerNext")}
                onClick={(event) => {
                  event.stopPropagation();
                  onNext();
                }}
              />
            </>
          )}
        </div>
        <div className="inspection-material-viewer__meta">
          <div className="inspection-material-viewer__summary">
            <span className="inspection-material-viewer__position">
              {t("inspectionWork.materials.viewerPosition", { current: position, total })}
            </span>
            <span className="inspection-material-viewer__hint">
              {t("inspectionWork.materials.viewerHint")}
            </span>
          </div>
          <MaterialFacts
            variant="viewer"
            record={record}
            used={record.kind === "photo" ? record.used : undefined}
          />
        </div>
      </div>
    </Modal>
  );
}
