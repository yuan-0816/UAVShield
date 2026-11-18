# 05 — 建立選填共用步驟與空白情境框

**What to build:** 在目前檢測對象作業的正式畫布中，呈現系統起始點、選填的線性專案共用步驟、多個專案檢測情境框及最終作業結果，並讓檢測人員從空白建立本案情境。

**Blocked by:** 03 — 支援分開檢測與 UAV＋GCS 共同檢測；04 — 建立 revision 保護與統一自動儲存

**Status:** resolved

- [x] 每個檢測對象作業使用一個 React Flow 大畫布，初次進入自動執行顯示全部。
- [x] 畫布左側具有固定系統起始點，右側具有目前作業結果，兩者不是可編輯決策樹節點。
- [x] 完全沒有共用步驟是合法狀態，起始點直接連到所有目前參與檢測的情境。
- [x] 起始點與情境區之間顯示新增共用步驟入口；共用步驟只使用線性操作節點且不保存標題。
- [x] 刪除全部共用步驟後，恢復起始點直連情境及新增入口。
- [x] 新增情境立即在目前作業底部建立沒有節點的空白情境框，並聚焦新情境。
- [x] 情境名稱可直接在框上編輯，空白時顯示預留提示，不另開名稱對話框。
- [x] 點擊新增第一個步驟後才建立唯一入口操作節點；不能以判斷或結果節點起始。
- [x] 同一作業目前參與檢測的情境名稱依整理後、不分英文字母大小寫檢查唯一；已移除情境不參與比較。
- [x] 系統外層連線由目前共用步驟與情境順序產生，不能由使用者刪除或改接。
- [x] 新增與命名等操作使用統一自動儲存並於重新開啟後還原。

## Answer

**Status:** resolved

### 實作內容

後端（`backend/src/uavshield/inspection_work/`）：

- `models.py`：新增 `NodeKind`、`InspectionCanvasNode`（node_id/kind/text）、`InspectionScenario`（scenario_id/name/nodes）；`InspectionWorkData` 增加 `common_steps` 與 `scenarios`；`InspectionWorkSaveRequest` 增加可省略的結構欄位（省略＝保留既有畫布）；`InspectionWorkResponse` 回傳完整結構；新增 `InspectionCanvasCommandRequest`（情境、共用步驟、入口步驟三個建立命令共用，ID 一律由後端 uuid 產生）。
- `service.py`：`save_work` 接受完整結構快照，先正規化情境名稱（`normalize_single_line`）再執行 `validate_canvas`（情境名稱整理後不分大小寫唯一、空白名稱可暫存；全畫布元素 ID 唯一；情境已有節點時入口必須是操作節點；目前只允許 operation 節點），驗證失敗回 422 `inspection_work_invalid` 並附 field_path issues；`structure_signature` 判斷結構變更，`next_status` 擴充為「備註或結構變更」首次保存轉 `in_progress`；新增 `_apply_structure_change`（project lock + expected_revision 保護 + revision+1）與 `add_scenario`、`add_common_step`、`add_scenario_step` 三個命令（入口命令對已有節點的情境回 422 `scenarioHasEntry`、未知情境回 404）。
- `router.py`：新增 `POST /api/inspection-work/scenario`、`/common-step`、`/scenario-step`，皆回 `InspectionWorkResponse`。
- OpenAPI：`test_inspection_work_canvas.py` 的 schema 回歸測試涵蓋三個新端點與結構欄位。

前端（`frontend/src/`）：

- `pages/inspectionCanvasLayout.ts`：純函式版面與外層連線。`buildCanvasLayout`（起始點固定最左、共用步驟單列、情境框同寬上下排列、入口節點置於框內、作業結果最右）；`buildCanvasEdges`（系統外層連線：起始點 → 共用步驟鏈 → 各情境 → 作業結果，零步驟時起始點直連情境）；`normalizeWorkStructure` 把 API 可省略欄位正規化為完整結構。
- `pages/InspectionWorkCanvas.tsx`：`@xyflow/react` 大畫布（`fitView` 初次顯示全部），自訂節點 `systemStart`／`commonStep`（含「＋新增下一步」與「刪除共用步驟」）／`scenarioFrame`（名稱直接在框上 Input 編輯、空白顯示預留提示、錯誤以 `role=alert` 顯示在框上、空白情境顯示「新增第一個步驟」）／`operation`（入口操作節點佔位）／`systemFinal`／`addCommonStepEntry`（虛線「＋新增共用步驟」，僅零步驟時顯示）；外層連線 `deletable:false`；節點內容採 React Flow 慣例加 `nodrag nopan`；新增情境後以 `fitView` 聚焦新情境；工具列置中提供「新增情境」，命令錯誤以 Alert 顯示。
- `pages/ProjectInspectionWorkTab.tsx`（WorkEditor）：結構納入統一自動儲存快照（`{note, common_steps, scenarios}`），備註失焦與情境名稱失焦排程保存、結構命令立即排程；`useAutosave` 新增 `sync(revision)` 讓建立命令後的保存沿用新版本；命令期間（phase 非 saved）停用畫布操作避免 revision 競爭；驗證錯誤依 field_path 分派到對應情境框。
- `api/inspectionWork.ts`：新增三個命令函式；`autosave.ts`：新增 `sync`；`i18n/zh-TW.ts`：新增 `inspectionWork.canvas.*` 與5個 `errors.inspectionWork.*` 鍵；`styles.css`：附加畫布樣式。
- 測試：`pages/inspectionCanvasLayout.test.ts`（外層連線拓撲7例：零步驟直連、穿過共用步驟、刪光後恢復直連、無情境直連結果、版面約束）；`pages/ProjectInspectionWorkCanvas.test.tsx`（整合7例：結構渲染、空白提示與入口、新增情境命令、名稱失焦保存且沿用命令後 revision、新增第一個步驟、共用步驟新增與刪除後恢復入口、名稱重複框上錯誤）。

### 合併

已將 `integration/inspection-workbench`（ticket 14 素材區）合併進 `ticket-05`，解決6個檔案衝突並保留雙方（`inspection_work/{models,router,service}.py`、`api/inspectionWork.ts`、`i18n/zh-TW.ts`、`ProjectInspectionWorkTab.tsx`），合併後重新執行 `pnpm api:types` 確認產生型別一致。

### 驗證（逐項實際執行）

- `uv run --project backend pytest backend` → **364 passed**（含 `test_inspection_work_canvas.py` 11 例與 ticket 14 素材測試）。
- `uv run --project backend ruff check backend` 與 `ruff format --check backend` → 通過。
- `uv run --project backend pyright --project backend` → 0 errors。
- `pnpm --filter uavshield-frontend typecheck` → 通過。
- `pnpm --filter uavshield-frontend lint`（eslint）→ 通過。
- `pnpm --filter uavshield-frontend exec prettier --check <本票觸及的9個檔案>` → 通過（倉庫整體 `format:check` 在本機因 `core.autocrlf=true` 的 CRLF 於所有既有檔案皆失敗，屬環境既有狀態）。
- `pnpm api:types` → `generated.ts` 與合併後後端一致（無差異）。
- Vitest 逐檔（依 `docs/engineering/testing.md` 驗收方式）：`inspectionCanvasLayout.test.ts` **7 passed**、`ProjectInspectionWorkCanvas.test.tsx` **7 passed**、`ProjectInspectionWorkTab.test.tsx` **10 passed**、`ProjectInspectionWorkTabNavigation.test.tsx` **6 passed**、`ProjectInspectionWorkMode.test.tsx` **6 passed**、合併後 `ProjectInspectionWorkMaterials.test.tsx` **5 passed**。
- 依指示略過 `pnpm test:e2e`（整合分支有已知的7個 Playwright 基線失敗，由平行分支修復）。
