# 檢測工作區

修改檢測作業頁、右側面板、檢測作業問題、素材列或面板寬度時，先讀本文件。這裡只列模組責任、關鍵符號與不變量；實際行為以程式碼與測試為準。

## 檔案責任

- `frontend/src/pages/ProjectInspectionWorkTab.tsx`
  - `ProjectInspectionWorkTab`：工作台外殼，擁有 `selection`、`sideTab`、面板寬度與 `layoutMode`（`standard`／`wide`／`compact`）。
  - `WorkPane`：載入目前作業、複製流程與切換作業。
  - `WorkEditor`：單一作業的編輯器，擁有結構、autosave、完成檢測、問題導向、欄位／其他／素材三個 tabpanel 與頁首 portal。
  - `WorkbenchHostsContext`：把頁首控制列、訊息列與右側面板容器傳給編輯器。
- `frontend/src/pages/ProjectInspectionWorkFields.tsx`：欄位頁籤內容；`FieldRow` 管理欄位值、引用狀態與改名／刪除；`PanelDialog` 是內層確認 Modal。
- `frontend/src/pages/ProjectInspectionWorkMaterials.tsx`：素材列、照片列拖曳（`FIGURE_MATERIAL_MIME`）、右鍵與鍵盤選單、縮圖檢視入口。
- `frontend/src/pages/InspectionMaterialViewer.tsx`、`MaterialFacts.tsx`：照片檢視器與素材摘要。
- `frontend/src/pages/inspectionFlowProblems.ts`：即時流程問題規則與 `locateTargets`（節點、連線、情境框、欄位引用、圖組）。
- `frontend/src/pages/inspectionWorkProblems.ts`：`InspectionWorkProblem` 的穩定身分、`composeInspectionWorkProblems`、`workProblemTarget`、`fieldNavigationScope`。
- `frontend/src/pages/InspectionWorkProblemsContent.tsx`：工具列 Popover 內的問題清單。
- `frontend/src/pages/InspectionCanvasToolbar.tsx`：`作業問題 N` 按鈕、Badge、Popover、完成檢測命令。
- `frontend/src/pages/InspectionWorkCanvas.tsx`：React Flow 畫布、問題標記、`locateRequest` 定位效果、節點與連線編輯。
- `frontend/src/pages/inspectionCanvasLayout.ts`：結構正規化、節點尺寸與自動排列。
- `frontend/src/pages/materialPanelWidth.ts`：`useMaterialPanelWidth`；拖曳時以 rAF 合併並直接寫 `--material-panel-width`，放開才提交與持久化。
- `frontend/src/pages/workspacePanels.ts`、`frontend/src/layoutBreakpoints.ts`：面板開合狀態與 `standard`／`wide`／`compact` 斷點。
- `frontend/src/pages/materialUploads.ts`、`MaterialUploadsContext.ts`、`MaterialUploadsProvider.tsx`
  - 專案層本機上傳佇列：每筆工作在入列時固定目的地，切換測項或卸載素材列不中止傳輸。
  - 暫時性區塊錯誤最多重試五次（`MATERIAL_UPLOAD_RETRY_LIMIT`），離線與待機等待不消耗次數。
  - `MaterialUploadsProvider` 在專案頁只建立一份 store；沒有 Provider 的面板共用同專案的 fallback store，不會產生第二條佇列。
  - `markCancelled` 只同步本機狀態（批次取消已由後端送出命令），`reselect` 則接管重新選取後的工作並從已確認 offset 續傳。
- `frontend/src/pages/ProjectUploadCenter.tsx`、`uploadCenter.ts`、`uploadProgress.ts`、`api/uploadCenter.ts`
  - 頁首全域上傳中心輪詢同一份專案上傳工作，彙整本機與外部來源；`composeUploadCenterRows` 合併後端列表與本機 store，同一 upload id 只出一列。
  - `uploadPercent` 是本機佇列與中心共用的百分比計算，避免兩處顯示不同。
  - 「待重新選檔」列提供重新選取原檔的 file input，選取後由本機 store 呼叫 reselect 端點續傳；取消確認的失敗訊息留在同一個 Modal 內。
- `frontend/src/pages/uploadCenterBus.ts`：工具列要求開啟頁首上傳中心的單向事件，避免工作編輯器直接依賴頁首元件。
- `frontend/src/pages/InspectionUploadWarningContent.tsx`：完成檢測被未完成上傳阻擋時的警告內容，提供查看中心、暫停接收與批次取消入口；上傳不計入作業問題數。
- `frontend/src/api/inspectionWork.ts`：工作、欄位、素材、可恢復本機上傳、完成檢測與複製 API；不再提供舊整檔上傳函式。

## 關鍵不變量

- `sideTab` 由工作台層持有，切換測項／檢測對象仍保留頁籤；`WorkEditor` 依 `work_id` 重掛，所以欄位草稿與對話狀態不跨作業。
- 右欄順序固定為素材、其他、欄位。欄位頁籤每次進入都重新取得欄位與引用狀態；未選取的 tabpanel 仍在 DOM 中但 `hidden`，測試查詢要限定可見面板。
- 三個頁籤共用同一個 240–560px 寬度、預設值、重設與 localStorage 鍵。
- 即時流程問題由目前結構重新計算；完成檢測缺漏只在成功保存／變更後整批清除。網路、伺服器、revision conflict 與儲存錯誤不進入問題清單。
- 統一問題身分是 `problem_type + scenario_id + element_kind + 排序後 element_ids`。導向時先看 `problem_type`（判定、工具、期間），再看元素種類；欄位問題優先命中共用欄位，其次才是情境欄位。
- 找不到欄位或區段控制時不切頁籤、不關 Popover；可導向項目成功後才關閉。
- 只有成功渲染的照片縮圖會開啟檢視器；整列仍可聚焦、拖曳與開右鍵選單，缺檔照片沒有直接點擊目標。
- 上傳工作是專案層狀態，不由素材列或 `WorkEditor` 持有；素材列只投影目前作業的進度，全域上傳中心與完成檢測警告讀取同一份狀態。貼上截圖等明確命令也走可恢復上傳工作，不退回整檔 XHR。
- 素材列有 `derived_status === "processing"` 的照片時，以短輪詢重新取得列表，直到縮圖與顯示副本完成，列不會停在「處理中」。
- 模式切換後，停用目的地的既有工作仍完成到原目的地；素材列不顯示停用作業的素材，也不提供停用素材入口。上傳中心與外部頁以停用標示說明目的地狀態。
- 外部上傳佇列以「進行中／需要處理／已完成」頁簽呈現；完成或失敗工作離開進行中頁簽。專案上傳中心看到工作完成時主動失效素材查詢，素材列不需切換作業即可更新。

## 測試入口

- 元件測試：`ProjectInspectionWorkTab.test.tsx`、`ProjectInspectionWorkSidePanel.test.tsx`、`ProjectInspectionWorkFields.test.tsx`、`ProjectInspectionWorkCompletion.test.tsx`、`ProjectInspectionWorkFlowProblems.test.tsx`、`InspectionWorkProblemsContent.test.tsx`、`ProjectInspectionWorkMaterials.test.tsx`。
- 正式流程：`frontend/e2e/project-inspection-work-*.spec.ts`、`project-upload-center.spec.ts`、`external-upload-full-flow.spec.ts`、`project-workspace-layout.spec.ts`、`formal-inspection-tracer.spec.ts`。
- 共用種子與量測：`frontend/e2e/seed-helpers.ts`、`frontend/e2e/workspace-helpers.ts`。
- 執行方式與 `PLAYWRIGHT_PORT`、`ensure-dist` 行為見 `docs/engineering/testing.md`。
