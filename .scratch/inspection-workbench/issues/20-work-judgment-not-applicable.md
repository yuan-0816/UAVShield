# 20 — 完成作業判定與本作業不適用

**What to build:** 讓每份檢測對象作業依規範結構化條件及 AND／OR 邏輯形成工作中結果，並提供明確的本作業不適用選擇及完成前一致性檢查。

**Blocked by:** 04 — 建立 revision 保護與統一自動儲存；07 — 完成判斷節點與有效路徑

**Status:** resolved

- [x] 右側面板在本作業使用工具下方固定顯示本作業判定與規範條件核取方塊。
- [x] UAV、GCS 或共同作業各自保存條件勾選結果；任一作業的修改不影響其他作業。
- [x] 畫布最右側作業結果即時顯示依 AND／OR 計算的工作中結果及缺漏，不重複列出完整條件。
- [x] 工作中結果不等於正式判定，只有完成檢測成功才保存正式結果。
- [x] 本作業不適用位於判定區最上方；勾選後條件不可操作但保留原值，取消後恢復。
- [x] 勾選不適用時允許保存工作中選擇，但若有情境尚未到不適用、到達其他結果或敘述缺漏，立即顯示具體原因。
- [x] 系統不得因勾選本作業不適用而自動改變決策樹答案、刪除資料或清除條件。
- [x] 正式完成不適用要求至少一個目前參與情境，且所有情境均到達不適用結果並具有完整結果敘述與有效路徑資料。
- [x] 作業只有一個情境時，情境結果須與一般條件結果或合法不適用選擇一致；多情境不要求個別結果全部相同。
- [x] 判定結果與作業狀態分別保存，不適用的已完成作業仍屬已完成。
- [x] 測試涵蓋 AND、OR、單情境不一致、多情境混合結果、不適用保留條件及跨對象隔離。

## Answer

**Status:** resolved（分支 `ticket-20`，已合併 `integration/inspection-workbench` 並保留 ticket 19 期間功能）

### 實作內容

- 資料模型（`backend/src/uavshield/inspection_work/models.py`）：`InspectionWorkData` 新增 `condition_values`（條件索引字串 → 核取值）與 `not_applicable`（獨立工作中選擇，永不自動清除）；`InspectionWorkResponse` 投影綁定規範測項的 `criteria`／`criteria_logic` 及即時 `working_result`；`InspectionWorkSaveRequest` 接受兩者並以完整快照取代。
- 新模組 `backend/src/uavshield/inspection_work/judgment.py`：
  - `compute_working_result`：NA 選擇優先，其餘依規範 AND/OR 對核取值計算（未勾選＝條件未成立）。
  - `validate_condition_values`：保存時拒絕超出綁定條件清單的索引（422 `errors.inspectionWork.conditionUnknown`）。
  - `scenario_path_outcome`：沿入口與已存答案走有效路徑，回傳到達的結果節點，未回答或缺線即未完成。
  - `validate_judgment_completion`（完成命令由票 22 呼叫）：NA 需至少一個目前參與情境、全部到達不適用結果、結果敘述非空；單一參與情境須與工作中結果或合法 NA 一致；多情境不要求逐項相同。
- 服務層（`service.py`）：`save_work` 保存條件與 NA 且不動決策樹答案與既有資料；`next_status` 將條件勾選或 NA 視為作業內容；`_work_response` 回傳判定投影與即時工作中結果。
- 前端：
  - `frontend/src/pages/inspectionJudgment.ts`：`computeWorkingResult`、`scenarioReachedResult`（重用票 07 有效路徑）、`judgmentMissing`（NA 逐情境具體原因、AND 未勾選計數、單情境不一致）。
  - `ProjectInspectionWorkTab.tsx`：工具區正下方「本作業判定」區；本作業不適用核取方塊固定在判定區最上方，勾選後條件唯讀但保留原值、取消恢復；條件與 NA 併入統一自動儲存快照；判定區即時顯示作業判定與缺漏原因。
  - `InspectionWorkCanvas.tsx`：最右側作業結果節點即時顯示「工作中結果：…」與缺漏（NA 原因以 title 提示），不放完成按鈕；非 NA 模式節點不重複列出條件（條件缺漏顯示於判定區）。
  - i18n 新增 `inspectionWork.judgment.*` 與 `errors.inspectionWork.*` 鍵；`inspectionCanvasLayout.ts` 最終節點高度 72→96；`styles.css` 追加最終節點樣式。
- OpenAPI：`pnpm api:types` 重新產生 `frontend/src/api/generated.ts`（未手改合併）。

### 驗證（均在合併 integration 之後確認）

- `uv run --project backend pytest backend/tests/test_inspection_work_judgment.py -q` → 11 passed（AND/OR 工作結果、未知條件索引 422、NA 保留條件與答案、跨對象隔離、完成判定規則、OpenAPI 欄位）。
- `uv run --project backend pytest backend -q` → 全數通過（含票 19 期間測試；`test_work_save_roundtrip` 預期值已補新欄位）。
- `uv run --project backend ruff check backend` 與 `ruff format --check backend` → 通過；`pyright --project backend` → 0 errors。
- `pnpm --filter uavshield-frontend exec vitest run src/pages/inspectionJudgment.test.ts src/pages/ProjectInspectionWorkJudgment.test.tsx` → 11 passed（工作結果計算、NA 保留與具體原因、面板位置、跨對象隔離、最終節點顯示）。
- 受影響檔案逐檔重跑：`ProjectInspectionWorkTab`、`ProjectInspectionWorkCanvas`、`ProjectInspectionWorkDecision`、`ProjectInspectionWorkMode`、`ProjectInspectionWorkTabNavigation`、`ProjectInspectionWorkMaterials`、`ProjectInspectionWorkScenarioLifecycle`、`ProjectInspectionWorkPeriod`、`ProjectWorkspacePeriod`、`inspectionCanvasLayout` → 通過（`ProjectInspectionWorkMode` 曾在六檔並行批次因逾時失敗一次，單獨與小批次重跑全數通過，屬已知負載 flake）。
- `pnpm --filter uavshield-frontend typecheck` 與 `pnpm --filter uavshield-frontend lint` → 通過；`pnpm api:types:check` → 無差異；觸及檔案以 `prettier --check --end-of-line crlf` 確認格式（本機 CRLF checkout，倉庫整體 `format:check` 在此環境本就不通過）。
- E2E：`frontend/e2e/` 未引用本票新增或修改的選擇器，依指示略過完整 `pnpm test:e2e`。
