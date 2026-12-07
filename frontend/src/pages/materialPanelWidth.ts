import { useCallback, useEffect, useRef, useState } from "react";

/** 右欄素材面板的寬度：使用者拖曳的結果存在 localStorage，全站共用一份。

  面板寬度同時驅動面板本身與畫布工具列的預留空間（CSS 變數），
  所以這裡只回傳像素值，樣式端不重複換算。 */

export const MATERIAL_PANEL_WIDTH_KEY = "uavshield.material-panel-width";
export const MATERIAL_PANEL_WIDTH_DEFAULT = 360;
export const MATERIAL_PANEL_WIDTH_MIN = 240;
export const MATERIAL_PANEL_WIDTH_MAX = 560;

export function clampMaterialPanelWidth(value: number): number {
  return Math.min(MATERIAL_PANEL_WIDTH_MAX, Math.max(MATERIAL_PANEL_WIDTH_MIN, value));
}

export function readMaterialPanelWidth(): number {
  const raw = window.localStorage.getItem(MATERIAL_PANEL_WIDTH_KEY);
  const parsed = raw === null ? Number.NaN : Number.parseInt(raw, 10);
  return Number.isFinite(parsed) ? clampMaterialPanelWidth(parsed) : MATERIAL_PANEL_WIDTH_DEFAULT;
}

function persistMaterialPanelWidth(value: number): void {
  window.localStorage.setItem(MATERIAL_PANEL_WIDTH_KEY, String(value));
}

export function useMaterialPanelWidth(): {
  width: number;
  resizing: boolean;
  /** `layout` is the grid that owns the panel column; its right edge stays correct
     even when the pointer is captured outside the window. */
  startResize: (layout: HTMLElement | null) => void;
  resetWidth: () => void;
} {
  const [width, setWidth] = useState(readMaterialPanelWidth);
  const [resizing, setResizing] = useState(false);
  const widthRef = useRef(width);
  const layoutRightRef = useRef(0);

  useEffect(() => {
    widthRef.current = width;
  }, [width]);

  useEffect(() => {
    if (!resizing) return;
    function onPointerMove(event: PointerEvent) {
      setWidth(clampMaterialPanelWidth(layoutRightRef.current - event.clientX));
    }
    function onPointerUp() {
      setResizing(false);
      persistMaterialPanelWidth(widthRef.current);
    }
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
    };
  }, [resizing]);

  const startResize = useCallback((layout: HTMLElement | null) => {
    if (layout === null) return;
    layoutRightRef.current = layout.getBoundingClientRect().right;
    setResizing(true);
  }, []);

  const resetWidth = useCallback(() => {
    setWidth(MATERIAL_PANEL_WIDTH_DEFAULT);
    persistMaterialPanelWidth(MATERIAL_PANEL_WIDTH_DEFAULT);
  }, []);

  return { width, resizing, startResize, resetWidth };
}
