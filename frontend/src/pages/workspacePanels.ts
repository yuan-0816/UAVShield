import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";

import { useMediaQuery } from "../useMediaQuery";
import { COMPACT_LAYOUT_QUERY } from "../layoutBreakpoints";

export type OverlayPanel = "items" | "materials";

/**
  檢測作業的兩側面板狀態（spec 工作區與導覽）。

  寬版讓測項導覽、畫布、素材工具面板同時常駐（兩側仍可由使用者收合）；
  一般版素材工具改為畫布覆蓋面板；精簡版兩側都是覆蓋面板、一次只顯示一側：
  開啟測項導覽時暫時取代素材工具，選定測項後若素材先前是開的就恢復。

  狀態放在專案層：切換頁籤回來保留使用者手動收合的結果，開啟另一個專案時
  隨專案頁面重建回到預設。
*/
export type WorkspacePanels = {
  /** 精簡版：一次只顯示一側覆蓋面板。 */
  compact: boolean;
  itemNavigationOpen: boolean;
  materialPanelOpen: boolean;
  activeOverlay: OverlayPanel;
  /** 測項導覽目前是否真的看得見：精簡版只有覆蓋層是測項時才顯示。 */
  itemNavigationVisible: boolean;
  toggleItemNavigation: () => void;
  toggleMaterialPanel: () => void;
  /** 選定測項後收起覆蓋式測項導覽，把畫布還給使用者（票 35）。 */
  onItemSelected: () => void;
};

/** 專案層的面板狀態；由專案頁面提供，工作台直接讀（票 35）。 */
export const WorkspacePanelsContext = createContext<WorkspacePanels | null>(null);

/** 沒有專案 Provider 時（例如工作台單獨渲染）退回本模組自己的狀態。 */
export function useWorkspacePanelsState(): WorkspacePanels {
  const provided = useContext(WorkspacePanelsContext);
  const fallback = useWorkspacePanels();
  return provided ?? fallback;
}

export function useWorkspacePanels(): WorkspacePanels {
  const compact = useMediaQuery(COMPACT_LAYOUT_QUERY);
  const [itemNavigationOpen, setItemNavigationOpen] = useState(() => !compact);
  const [materialPanelOpen, setMaterialPanelOpen] = useState(true);
  const [activeOverlay, setActiveOverlay] = useState<OverlayPanel>("materials");
  const restoreMaterialAfterItemNavigation = useRef(true);
  // 只有使用者按過左上角才算調整過：精簡版的預設收起不算，放大後要恢復常駐。
  const adjustedByUser = useRef(false);

  useEffect(() => {
    if (compact || adjustedByUser.current) return;
    setItemNavigationOpen(true);
  }, [compact]);

  const openItemNavigation = useCallback(() => {
    if (compact) {
      restoreMaterialAfterItemNavigation.current = materialPanelOpen;
      setMaterialPanelOpen(false);
      setActiveOverlay("items");
    }
    setItemNavigationOpen(true);
  }, [compact, materialPanelOpen]);

  const closeItemNavigation = useCallback(() => {
    setItemNavigationOpen(false);
    if (compact && restoreMaterialAfterItemNavigation.current) {
      setMaterialPanelOpen(true);
      setActiveOverlay("materials");
    }
  }, [compact]);

  const toggleItemNavigation = useCallback(() => {
    adjustedByUser.current = true;
    if (itemNavigationOpen && (!compact || activeOverlay === "items")) {
      closeItemNavigation();
      return;
    }
    openItemNavigation();
  }, [activeOverlay, closeItemNavigation, itemNavigationOpen, openItemNavigation, compact]);

  const toggleMaterialPanel = useCallback(() => {
    if (materialPanelOpen) {
      setMaterialPanelOpen(false);
      return;
    }
    if (compact) setItemNavigationOpen(false);
    setActiveOverlay("materials");
    setMaterialPanelOpen(true);
  }, [compact, materialPanelOpen]);

  const onItemSelected = useCallback(() => {
    if (compact) closeItemNavigation();
  }, [closeItemNavigation, compact]);

  const itemNavigationVisible = compact
    ? itemNavigationOpen && activeOverlay === "items"
    : itemNavigationOpen;

  return {
    compact,
    itemNavigationOpen,
    materialPanelOpen,
    activeOverlay,
    itemNavigationVisible,
    toggleItemNavigation,
    toggleMaterialPanel,
    onItemSelected,
  };
}
