# 01: 側欄頁籤與可調寬度

**What to build:** 檢測作業右欄變成「素材」與「其他」兩顆頁籤，其他頁籤保留工具、判定、備註、作業期間的內容與順序。寬版三欄版面下，面板左緣有拖曳把手可以調整寬度，寬度會被記住，雙擊把手回到預設；一般版與精簡版的覆蓋面板沿用記住的寬度但不出現把手。面板變寬時畫布工具列不會被蓋住。

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] 右欄出現「素材」「其他」兩顆頁籤，切到其他時工具、判定、備註、作業期間的內容與順序跟現在一樣。
- [x] 寬版視窗下面板左緣有拖曳把手，拖曳後寬度落在 240–560 之間。
- [x] 重新載入頁面後面板寬度與上次相同；雙擊把手回到 360。
- [x] 一般版與精簡版沒有拖曳把手，覆蓋面板的寬度等於記住的寬度。
- [x] 面板拉到最寬時，畫布工具列仍完整可見，且不與面板重疊（`project-workspace-layout.spec.ts` 的「素材面板拉寬後工具列不被遮住，素材列跟著撐開」）。

## Answer

commit `57dc2c7`。右欄改為「素材／其他」頁籤；寬度由 `useMaterialPanelWidth` 管理並寫入
localStorage，版面以 `--material-panel-width` 同時驅動面板欄寬與畫布工具列預留空間。

驗證：`ProjectInspectionWorkSidePanel.test.tsx`（頁籤切換、寬度拖曳、記憶、雙擊回復、覆蓋
模式無把手）與 `ProjectInspectionWorkTab.test.tsx`（工具、判定、備註、期間改到其他頁籤後
仍可操作）全數通過。工具列不重疊一項留給版面 e2e。

後續：`ProjectInspectionWorkCompletion.test.tsx` 的開啟流程也要先切到其他頁籤才看得到判定
條件，已在該檔的 `openWork` 補上。頁籤狀態改放在工作台層（`WorkEditor` 會依 work_id 重
掛），切換檢測對象時停在原本的頁籤，不會跳回素材。
