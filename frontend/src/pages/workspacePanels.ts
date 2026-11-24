import { useCallback, useRef, useState } from "react";

import { useMediaQuery } from "../useMediaQuery";

export type OverlayPanel = "items" | "materials";

/**
  Two-panel state of the inspection workbench (spec 工作區與導覽).

  The wide layout keeps both panels resident, the standard layout overlays the
  materials panel, and the compact layout shows one overlay at a time: opening
  the item navigation temporarily replaces the materials panel and restores it
  afterwards when it was open before. The state lives in the project page so a
  manual collapse survives section switches and resets when another project
  opens (the workspace page is keyed by project path).
*/
export type WorkspacePanels = {
  /** 精簡版：一次只顯示一側覆蓋面板。 */
  compact: boolean;
  itemNavigationOpen: boolean;
  materialPanelOpen: boolean;
  activeOverlay: OverlayPanel;
  toggleItemNavigation: () => void;
  toggleMaterialPanel: () => void;
  closeItemNavigation: () => void;
  /** 選定測項後收起覆蓋式測項導覽，把畫布還給使用者。 */
  selectItem: () => void;
};

const compactQuery = "(max-width: 900px)";

export function useWorkspacePanels(): WorkspacePanels {
  const compact = useMediaQuery(compactQuery);
  const [itemNavigationOpen, setItemNavigationOpen] = useState(() => !compact);
  const [materialPanelOpen, setMaterialPanelOpen] = useState(true);
  const [activeOverlay, setActiveOverlay] = useState<OverlayPanel>("materials");
  const restoreMaterialAfterItemNavigation = useRef(true);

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

  const selectItem = useCallback(() => {
    if (compact) closeItemNavigation();
  }, [closeItemNavigation, compact]);

  return {
    compact,
    itemNavigationOpen,
    materialPanelOpen,
    activeOverlay,
    toggleItemNavigation,
    toggleMaterialPanel,
    closeItemNavigation,
    selectItem,
  };
}
