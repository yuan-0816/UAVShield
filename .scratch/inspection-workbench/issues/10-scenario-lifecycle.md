# 10 — 完成情境排序、移出、恢復與永久刪除

**What to build:** 讓檢測人員管理目前檢測對象作業中的情境順序與生命週期，清楚區分可恢復的「移出本次檢測」和真正永久刪除。

**Blocked by:** 06 — 完成操作節點、結果節點與基本連線

**Status:** resolved

- [x] 可拖曳情境框標題列調整目前參與情境的上下順序，框內節點相對位置與連線保持不變。
- [x] 順序變更後，系統外層線與畫布顯示立即更新並自動保存。
- [x] 情境標題列更多選單提供移出本次檢測與永久刪除兩個不同操作。
- [x] 移出只改變參與狀態，完整保留名稱、節點、連線、欄位值、答案、結果、圖組及素材使用關聯。
- [x] 工具列在新增情境旁提供已移除情境入口，可查看並恢復目前作業的已移除情境。
- [x] 恢復後帶回完整資料並回到原本排序語意，不重新建立空白情境。
- [x] 永久刪除含資料情境前列出受影響節點、欄位、答案、結果、圖組及素材引用並要求確認；完全空白時可直接刪除。
- [x] 永久刪除只解除素材使用關聯，照片改為未使用，原始照片、截圖及 Raw data 不移動到 trash。
- [x] 已完成作業不能排序、移出、恢復或永久刪除情境，須先重新開啟。
- [x] 重新開啟專案後，參與、已移除、順序及所有保留資料仍一致。

## Answer

### 實作內容

- **資料模型**（`backend/src/uavshield/inspection_work/models.py`）：`InspectionScenario` 新增 `excluded: bool = False`。陣列位置是情境的主排序，`excluded` 情境保留原槽位，因此恢復時回到原本排序語意，不重建空白情境。新增命令與預覽模型：`InspectionScenarioCommandRequest`（移出／恢復）、`InspectionScenarioOrderRequest`（排序，參與情境 id 的完全置換）、`InspectionScenarioDeleteRequest`（含 `confirm`）、`ScenarioDeleteImpact` 與 `ScenarioMaterialUsage`（刪除影響預覽）。
- **後端服務**（`backend/src/uavshield/inspection_work/service.py`）：
  - `exclude_scenario`／`restore_scenario`：只翻轉 `excluded`，其餘欄位一律不動；重複移出、未移出就恢復皆回 422 結構化問題。
  - `reorder_scenarios`：只接受目前參與情境 id 的置換；已移出情境維持原陣列槽位，參與情境依請求填入其餘槽位。排序與移出／恢復都走 `_apply_structure_change`（project lock、revision 保護、`structure_signature` 偵測變更、自動轉為進行中）。
  - `validate_canvas`：情境名稱唯一性只套用於目前參與情境（已移出情境可暫時重名）；恢復時若與參與情境重複則回 `duplicateScenarioName`（欄位路徑 `scenarios.{index}.name`）。
  - `scenario_delete_impact`（唯讀預覽）與 `delete_scenario`（永久刪除）：含資料情境未確認時回 422 `scenario_delete_confirm_required`；完全空白（無節點、無連線、無素材引用）直接刪除。刪除只把整個情境物件移除，並以 `scenario_content_strings`（情境內容內的字串集合）與素材 `usage_ids` 求交集，僅解除屬於該情境的素材使用關聯；素材記錄、實體檔案與 `trash` 一律不動。`field_value_count`／`answer_count`／`figure_group_count` 三個類別目前恒為 0，其儲存結構隨票 07／11／17 落地後在此擴充（刪除路徑移除整個情境物件，不受影響）。
  - `require_editable`：`status == "completed"` 時，排序、移出、恢復、永久刪除一律回 409 `inspection_work_completed`。
- **後端路由**（`backend/src/uavshield/inspection_work/router.py`）：`POST /api/inspection-work/scenario-order`、`POST /api/inspection-work/scenario-exclude`、`POST /api/inspection-work/scenario-restore`、`POST /api/inspection-work/scenario-delete`、`GET /api/inspection-work/scenario-delete-impact`；新增 `InspectionWorkCompletedError` 與 `ScenarioDeleteConfirmRequiredError` 的錯誤轉譯。
- **前端版面**（`frontend/src/pages/inspectionCanvasLayout.ts`）：`CanvasScenario` 攜含 `excluded`（`normalizeWorkStructure` 保留原值）；`buildCanvasLayout`／`buildCanvasEdges` 與畫布渲染只取 `participatingScenarios`，外層線隨順序即時重算；新增純函式 `scenarioOrderAfterDrag` 依拖曳落點的垂直中心計算新順序。
- **畫布**（`frontend/src/pages/InspectionWorkCanvas.tsx`）：情境框標題列新增拖曳把手（`.inspection-canvas-scenario__drag`，React Flow `dragHandle`，框 `draggable` 受 `commandsBlocked` 控制）；拖曳過程中框與其內節點以同一偏移一起移動，放開時送出完整參與順序、清除暫存位移，框內節點資料與連線不變。標題列更多選單（`Dropdown`）含「移出本次檢測」與「永久刪除」。工具列在「新增情境」旁新增「已移除情境」入口，Modal 列出已移出情境與「恢復」按鈕（空清單有提示文案）。已移出情境不渲染框、節點與內連線。
- **工作編輯器**（`frontend/src/pages/ProjectInspectionWorkTab.tsx`）：`excludeScenario`／`restoreScenario`／`reorderScenarios` 走命令端點並套用回應（revision 同步）；永久刪除流程先取 `scenario-delete-impact`，空白情境直接送 `confirm: false`，含資料情境開確認 Modal 列出七類影響（節點、連線、結果、欄位值、判斷答案、報告圖組、素材引用）與逐項素材引用，確認後送 `confirm: true`，失敗時錯誤顯示在 Modal 內。`commandsBlocked` 納入 `work.status === "completed"`，完成作業停用排序、移出、恢復、刪除入口。
- **i18n**（`frontend/src/i18n/zh-TW.ts`）：`errors.inspectionWork.*`（workCompleted、scenarioAlreadyExcluded、scenarioNotExcluded、scenarioOrderInvalid、scenarioDeleteConfirmRequired）與 `inspectionWork.canvas.*`（更多選單、已移除情境、恢復、刪除影響清單、拖曳提示等）全部為繁體中文，無硬編碼顯示字串。
- **OpenAPI 型別**：`pnpm api:types` 重新產生 `frontend/src/api/generated.ts`；`frontend/src/api/inspectionWork.ts` 新增五個端點函式與型別。

### 關鍵路徑

- `backend/src/uavshield/inspection_work/{models,service,router}.py`
- `backend/tests/test_inspection_work_scenario_lifecycle.py`（13 個測試）
- `frontend/src/pages/{InspectionWorkCanvas,ProjectInspectionWorkTab,inspectionCanvasLayout}.ts(x)`
- `frontend/src/pages/ProjectInspectionWorkScenarioLifecycle.test.tsx`（7 個測試）
- `frontend/src/api/inspectionWork.ts`、`frontend/src/i18n/zh-TW.ts`、`frontend/src/styles.css`

### 驗證命令與結果

- `uv run --project backend pytest backend`（整合後全跑）：448 passed。
- `uv run --project backend pytest backend/tests/test_inspection_work_scenario_lifecycle.py`：13 passed（移出保留資料與重開一致、重複移出 422、完成作業 409、恢復回到原槽位、重名阻擋恢復、排序置換與槽位保留、id 置換校驗、影響預覽計數與素材引用、空白直接刪除、含資料須確認、只解除使用關聯且檔案與 trash 不變、完成作業阻擋刪除）。
- `uv run --project backend ruff check backend` 與 `ruff format --check backend`：All checks passed / 86 files already formatted。
- `pnpm typecheck`（pyright + tsc --noEmit）：0 errors。
- `pnpm api:types:check`：通過（generated.ts 與合併後後端一致）。
- `pnpm --filter uavshield-frontend exec vitest run src/pages/ProjectInspectionWorkScenarioLifecycle.test.tsx`：7 passed（移出後不上畫布、已移除入口與恢復、空清單、刪除影響 Modal 與確認、空白直接刪除、完成作業入口停用、標題列拖曳送出 scenario-order 且內節點隨框移動）。
- 受影響既有測試逐檔執行：`ProjectInspectionWorkCanvas.test.tsx`、`inspectionCanvasLayout.test.ts`、`inspectionConnections.test.ts`、`ProjectInspectionWorkTab.test.tsx`、`ProjectInspectionWorkMode.test.tsx`、`ProjectInspectionWorkTabNavigation.test.tsx`、`ProjectInspectionWorkMaterials.test.tsx` 皆通過；整合帶來的 `ExternalUploadQr.test.tsx`、`ExternalUploadPage.test.tsx`、`ProjectWorkspaceUploadClose.test.tsx` 亦通過。多檔同跑時出現過 5 秒逾時浮動（已知整包 flake），逐檔重跑皆綠。
- `pnpm build`：成功（既有 chunk 大小警告）。
- 未執行完整 `pnpm test:e2e`：倉庫現有 e2e spec 未涉及本票元件（依指示略過）；`pnpm lint` 的 `format:check` 在本機因 `core.autocrlf=true` 使全部 111 個檔案（含未修改檔）被判為需格式化，屬既有環境問題，eslint 與 ruff 均通過。

### 與整合分支的合併

- 已將 `integration/inspection-workbench`（26eadda，含票 24）合併入 `ticket-10`；唯一衝突 `frontend/src/api/generated.ts` 以 `pnpm api:types` 從合併後後端重新產生解決，兩側端點（QR 上傳與情境生命週期）皆保留，`api:types:check` 驗證無差異。
