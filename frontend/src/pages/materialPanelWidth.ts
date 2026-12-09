import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

/** 右欄素材面板的寬度：使用者拖曳的結果存在 localStorage，全站共用一份。

  面板寬度同時驅動面板本身與畫布工具列的預留空間（CSS 變數），
  所以這裡只回傳像素值，樣式端不重複換算。

  拖曳期間不提交 React 狀態：每個原始 pointermove 只記住最新指標位置，
  每個動畫影格最多套用一次直接寫在 `.workbench-layout-a` 的 CSS 變數，
  讓面板邊界、寬版 grid 與工具列預留空間同步跟上。放開指標才把最後寬度
  提交回 React 狀態並持久化。 */

export const MATERIAL_PANEL_WIDTH_KEY = "uavshield.material-panel-width";
export const MATERIAL_PANEL_WIDTH_DEFAULT = 360;
export const MATERIAL_PANEL_WIDTH_MIN = 240;
export const MATERIAL_PANEL_WIDTH_MAX = 560;

const MATERIAL_PANEL_WIDTH_VAR = "--material-panel-width";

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

function widthForPointer(layoutRight: number, pointerX: number): number {
  // 像素寬度以整數提交，重新載入後才與拖曳當下的視覺寬度一致。
  return Math.round(clampMaterialPanelWidth(layoutRight - pointerX));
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
  // 已提交的寬度；effect 更新，因此指標放開時不可拿它當最後位置。
  const widthRef = useRef(width);
  const layoutRef = useRef<HTMLElement | null>(null);
  const handleRef = useRef<HTMLElement | null>(null);
  const layoutRightRef = useRef(0);
  // 每個影格只採用的最新指標位置；null 表示本次拖曳還沒有移動。
  const latestPointerXRef = useRef<number | null>(null);
  const frameRef = useRef<number | null>(null);
  const draggingRef = useRef(false);
  // 最近一次直接寫進 CSS 變數的寬度；React 重新渲染後用它補回畫面。
  const liveWidthRef = useRef<number | null>(null);
  // 拖曳期間掛在 window 上的監聽器拆除函式；指標放開或取消時同步移除。
  const teardownRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    widthRef.current = width;
  }, [width]);

  const applyLiveWidth = useCallback((value: number) => {
    liveWidthRef.current = value;
    const layout = layoutRef.current;
    if (layout === null) return;
    layout.style.setProperty(MATERIAL_PANEL_WIDTH_VAR, `${value}px`);
    handleRef.current?.setAttribute("aria-valuenow", String(value));
  }, []);

  const endDrag = useCallback(
    (commit: boolean) => {
      const teardown = teardownRef.current;
      teardownRef.current = null;
      teardown?.();
      if (!draggingRef.current) return;
      draggingRef.current = false;
      if (frameRef.current !== null) {
        window.cancelAnimationFrame(frameRef.current);
        frameRef.current = null;
      }
      const pointerX = latestPointerXRef.current;
      latestPointerXRef.current = null;
      if (!commit) {
        // 重設或卸載：丟棄未提交的拖曳位置，由呼叫端決定寬度。
        applyLiveWidth(widthRef.current);
        setResizing(false);
        return;
      }
      // widthRef 由 effect 更新，指標放開時可能落後一個影格；以最後指標位置
      // 換算最終寬度，沒有移動時才沿用已提交值。
      const finalWidth =
        pointerX === null ? widthRef.current : widthForPointer(layoutRightRef.current, pointerX);
      widthRef.current = finalWidth;
      setWidth(finalWidth);
      persistMaterialPanelWidth(finalWidth);
      applyLiveWidth(finalWidth);
      setResizing(false);
    },
    [applyLiveWidth],
  );

  // 無關的重新渲染會把 React 提交的舊寬度寫回 inline style；拖曳中在每次
  // commit 後補回目前影格寬度，確保第一幀與後續影格都不會跳回舊值。
  useLayoutEffect(() => {
    if (draggingRef.current && liveWidthRef.current !== null) {
      applyLiveWidth(liveWidthRef.current);
    }
  });

  const startResize = useCallback(
    (layout: HTMLElement | null) => {
      if (layout === null) return;
      // 前一次拖曳若未正常結束，先拆除監聽器但不提交。
      endDrag(false);
      layoutRef.current = layout;
      handleRef.current = layout.querySelector<HTMLElement>(".material-panel-resize");
      layoutRightRef.current = layout.getBoundingClientRect().right;
      latestPointerXRef.current = null;
      draggingRef.current = true;
      // 上一次拖曳若留下不同的視覺寬度，先回到已提交值再開始。
      applyLiveWidth(widthRef.current);
      setResizing(true);

      // 監聽器同步掛上，任何快速放開都不會落在 React effect 之後。
      function onPointerMove(event: PointerEvent): void {
        latestPointerXRef.current = event.clientX;
        if (frameRef.current !== null) return;
        frameRef.current = window.requestAnimationFrame(() => {
          frameRef.current = null;
          if (!draggingRef.current) return;
          const pointerX = latestPointerXRef.current;
          if (pointerX === null) return;
          applyLiveWidth(widthForPointer(layoutRightRef.current, pointerX));
        });
      }
      function onPointerEnd(): void {
        endDrag(true);
      }
      window.addEventListener("pointermove", onPointerMove);
      window.addEventListener("pointerup", onPointerEnd);
      window.addEventListener("pointercancel", onPointerEnd);
      window.addEventListener("blur", onPointerEnd);
      teardownRef.current = () => {
        window.removeEventListener("pointermove", onPointerMove);
        window.removeEventListener("pointerup", onPointerEnd);
        window.removeEventListener("pointercancel", onPointerEnd);
        window.removeEventListener("blur", onPointerEnd);
      };
    },
    [applyLiveWidth, endDrag],
  );

  const resetWidth = useCallback(() => {
    endDrag(false);
    widthRef.current = MATERIAL_PANEL_WIDTH_DEFAULT;
    setWidth(MATERIAL_PANEL_WIDTH_DEFAULT);
    persistMaterialPanelWidth(MATERIAL_PANEL_WIDTH_DEFAULT);
    applyLiveWidth(MATERIAL_PANEL_WIDTH_DEFAULT);
  }, [applyLiveWidth, endDrag]);

  // 卸載時移除可能還掛著的監聽器與待執行的影格。
  useEffect(
    () => () => {
      teardownRef.current?.();
      teardownRef.current = null;
      draggingRef.current = false;
      if (frameRef.current !== null) {
        window.cancelAnimationFrame(frameRef.current);
        frameRef.current = null;
      }
    },
    [],
  );

  return { width, resizing, startResize, resetWidth };
}
