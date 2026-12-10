# 檢測工作區

修改檢測作業頁、右側面板、檢測作業問題、素材列、完成檢測 guard 或面板寬度時，先讀本文件。這裡只列入口、關鍵不變量與測試入口；實際行為以程式碼與測試為準。模組內新增或刪除檔案不需要更新本文件，只有模組邊界、source of truth 或行為規則改變時才更新。

## 入口

- 工作台骨架：`frontend/src/pages/ProjectInspectionWorkTab.tsx`。`ProjectInspectionWorkTab` 擁有 `selection`、`sideTab`、面板寬度與 `layoutMode`；`WorkPane` 載入目前作業；`WorkEditor` 擁有結構、autosave、完成檢測、問題導向、三個 tabpanel 與頁首 portal。
- 欄位頁籤：`ProjectInspectionWorkFields.tsx`。
- 畫布與問題：`InspectionWorkCanvas.tsx`、`inspectionFlowProblems.ts`、`inspectionWorkProblems.ts`、`InspectionCanvasToolbar.tsx`。
- 素材列與本機上傳投影：`ProjectInspectionWorkMaterials.tsx`、`materialUploads.ts`、`MaterialUploadsProvider.tsx`。
- 全域上傳中心與完成檢測警告：`ProjectUploadCenter.tsx`、`uploadCenter.ts`、`InspectionUploadWarningContent.tsx`。
- 後端邊界：`backend/src/uavshield/inspection_work/service.py`、`completion.py`；上傳狀態機與中心在 `upload_ingress/`、`upload_center/`。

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

- 元件測試：`ProjectInspectionWorkTab.test.tsx`、`ProjectInspectionWorkSidePanel.test.tsx`、`ProjectInspectionWorkFields.test.tsx`、`ProjectInspectionWorkCompletion.test.tsx`、`ProjectInspectionWorkFlowProblems.test.tsx`、`InspectionWorkProblemsContent.test.tsx`、`ProjectInspectionWorkMaterials.test.tsx`、`materialUploads.test.ts`、`ProjectUploadCenter.test.tsx`、`ProjectInspectionWorkLocalUploads.test.tsx`。
- 正式流程：`frontend/e2e/project-inspection-work-*.spec.ts`、`project-upload-center.spec.ts`、`external-upload-full-flow.spec.ts`、`project-workspace-layout.spec.ts`、`formal-inspection-tracer.spec.ts`。
- 後端：`backend/tests/test_upload_jobs.py`、`test_local_material_uploads.py`、`test_project_upload_center.py`、`test_completion_upload_guard.py`。
- 共用種子與量測：`frontend/e2e/seed-helpers.ts`、`frontend/e2e/workspace-helpers.ts`。
- 執行方式與 `PLAYWRIGHT_PORT`、`ensure-dist` 行為見 `docs/engineering/testing.md`。
