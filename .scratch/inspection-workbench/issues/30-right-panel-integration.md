# 30 — 整合右側素材與作業面板

**What to build:** 依偏離報告 `.scratch/inspection-workbench/ui-review-vs-prototype.md` 偏離 5、6 與票 D 規格，把右欄做完整（spec.md:271、reconciliation handoff:43）：

1. 右側固定區依序為：流程問題、本作業使用工具、本作業判定、照片區、檔案室（切換對象時整體脈絡一起切換）。
2. 現況是工具區（`ProjectInspectionWorkTab.tsx:2450`）、判定區（2500）、備註、期間全堆在畫布上方，素材區在畫布下方，流程問題清單落在最底部（2784-2796）——全部移入右欄。
3. 本作業使用工具區固定展開（US164）；判定區顯示規範條件核取方塊（US165）；流程問題清單在右欄素材區上方、點擊項目定位節點/連線（US93-95）。
4. 照片區與檔案室依票 14/15/16 的既有功能搬移，不重寫素材邏輯。

**驗收標準:**

- [x] 右欄固定顯示：流程問題、工具、判定、照片區、檔案室
- [x] 畫布上方不再有工具/判定/備註/期間區塊；素材區不在畫布下方
- [x] 工具區固定展開、判定條件核取方塊正確顯示、流程問題可定位
- [x] 切換檢測對象時右欄整體切換
- [x] 受影響 Vitest 逐檔通過、`pnpm typecheck` 通過

**Blocked by:** 29 — 建立三欄工作台骨架與測項導覽清單

**Status:** resolved

## Answer

- **右欄整合**：`ProjectInspectionWorkTab` 固定渲染右欄 `aside`（`ref={setSideHost}`），未選測項時保留 `sidePanelLabel`／`sidePanelHint` 佔位；選定測項後由 `WorkEditor` 以 `react-dom` 的 `createPortal` 把面板依序寫入同一個 `aside`：流程問題清單、本作業使用工具、本作業判定、作業備註、作業期間、素材區（照片區與檔案室）。`WorkPane` 不再在畫布下方渲染素材區，改把 `sideHost` 與 `copyTargets` 傳給編輯器；面板 JSX 是整段搬移，未重寫任何工具、判定、備註、期間與素材邏輯。
- **主欄保留**：儲存狀態 Tag 與失敗提示、測項標題與對象切換、複製作業、欄位管理按鈕與面板、畫布、圖片編輯與刪除情境 Modal、完成檢測缺漏清單；`InspectionCompletionProblemList` 留在主欄，右欄只放規格列出的五組面板。
- **行為保留**：工具三態與候選工具勾選（US164 固定展開）、判定 NA 與規範條件核取（US165）、備註與期間 autosave、素材上傳／回收區／跨對象複製、流程問題由畫布工具列按鈕展開並定位節點（US93-95）。切換測項或對象時 `WorkEditor` 以 `work_id` 為 key 重掛，右欄整體隨之換成新對象的工具狀態、判定與素材清單。
- **樣式**：`styles.css` 只新增 `.inspection-workbench__side > * + *:not(p)` 面板間距（佔位說明不套用），三欄 grid 與窄畫面降欄規則沿用票 29。
- **測試**：新增 `ProjectInspectionWorkSidePanel.test.tsx`（右欄 landmark 內五組面板順序、照片區先於檔案室、主欄不再容納工具／判定／備註／期間與素材區、工具固定展開與判定條件核取、展開流程問題後位於素材區之上、UAV→GCS 切換時右欄工具狀態／判定 NA／素材清單整體切換）。受影響 Vitest 小批逐檔執行：SidePanel 2；TabNavigation+Tab+FlowProblems+Judgment 33；Period+Copy+Mode+Materials 31（Copy 一例同批 5s 逾時，單獨重跑 5/5 全綠）；Completion+Canvas 22（Canvas 一例同批 15s 逾時，單獨重跑 18/18 全綠）；CanvasToolbar+Decision 18；Fields+Figures 17；ImageEditor+ScenarioLifecycle 15；TextInput 6；styles 4。兩次逾時均屬已知負載浮動，重跑全綠。`pnpm typecheck`（pyright + tsc）0 errors，`eslint .` 通過；`prettier --check .` 在基準樹即因 CRLF/LF 全庫失敗（非本票範圍），本票改動檔案已用 `prettier --write` 格式化。
- **E2E**：未調整任何 e2e selector（全部以 role／區域名稱定位，搬移不影響）。單檔執行：`formal-inspection-tracer` 2/2、`external-batch-upload` 1/1、`unsaved-navigation-guard` 2/2、`upload-ingress` 1/1 全綠；未跑完整 `pnpm test:e2e`。
- **合併**：merge `integration/inspection-workbench`（tip 71c275b，票 32）無衝突；合併後複驗 SidePanel+TabNavigation+FlowProblems 16、Tab+Judgment+Period 23、Canvas+inspectionCanvasLayout 39 與 `pnpm typecheck` 全綠。

## Addendum — code review 2 修正（第 3 項）

- **右欄不再有空白窗口**：`aside` 永遠渲染，空白區間出現在「已選定測項」到「`workQuery` 成功」之間——此時未選測項的 `sidePanelLabel`／`sidePanelHint` 佔位已被隱藏，而 `WorkEditor` 尚未掛載、沒有任何面板 portal 進來。`WorkPane` 改為在 `workQuery.isPending`／`isError` 時把載入（`Spin tip`／`inspectionWork.loading`）與失敗（`Alert`／`inspectionWork.loadFailed` ＋ `translateApiError` 說明）狀態以 `createPortal` 送進 `sideHost`；`workQuery.isSuccess` 的同一個渲染裡 `WorkEditor` 面板接管同一個 `aside`，主欄只保留測項標題、對象切換與複製作業。`sideHost` 意外為 `null` 時退回主欄原位渲染，未選測項的佔位與 `WorkEditor` 內部 `sideHost !== null` 的 portal 閘條件都不變。
- **測試**：`ProjectInspectionWorkSidePanel.test.tsx` 的 `mockSidePanelApi` 增加 `holdWork`（以 gate 卡住 work GET）與 `workError`（work GET 回 500）兩個選項，新增兩例：載入期間 `aside` 內可見「載入檢測作業中」且沒有工具面板、release 後換成完整面板且載入文字消失；失敗時 `aside` 內可見「無法載入檢測作業」與可理解原因，主欄仍保留「檢測對象作業」區。兩例在修正前為紅。

## Addendum — 2026-11-24 視覺規格覆蓋

- 右側面板的內容、順序及目前檢測對象脈絡仍有效；其外層位置與響應式行為改依 `spec.md` 與票 35。
- 素材與工具預設展開；一般與精簡寬度使用畫布右側覆蓋面板，不得移到畫布下方，面板內操作不得自動收合。
