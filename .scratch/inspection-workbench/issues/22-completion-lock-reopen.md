# 22 — 完成作業驗證、鎖定與重新開啟

**What to build:** 讓檢測人員明確完成目前檢測對象作業，後端以已保存資料一次檢查全部必要條件、保存正式判定並鎖定；需要修正時可重新開啟並保留資料。

**Blocked by:** 08 — 建立流程驗證與問題定位；10 — 完成情境排序、移出、恢復與永久刪除；11 — 建立專案欄位與結構化欄位引用；13 — 完成專案工具清單與作業工具選擇；17 — 建立報告圖組、素材使用與圖號引用；19 — 建立專案預設期間與作業期間覆寫；20 — 完成作業判定與本作業不適用

**Status:** resolved

- [x] 完成檢測固定在下方工具列最右側，只作用於目前檢測對象作業。
- [x] 按下完成時先使目前文字欄位失焦、送出最新內容並等待全部自動儲存成功；任何保存失敗都阻擋完成。
- [x] 後端從已保存資料重新驗證，不信任前端問題數量或工作中判定。
- [x] 驗證至少涵蓋：一個以上參與情境、名稱完整唯一、流程合法、有效路徑操作文字、判斷答案、結果可到達、結果敘述及有效欄位值。
- [x] 驗證同時涵蓋工具已確認、有效作業期間、有照片圖組的圖說、沒有未解決圖號引用，以及判定與情境一致性。
- [x] 沒有共用步驟是合法狀態；有參與的共用步驟則不得含空白操作或缺值引用。
- [x] 未啟用分支與已移除情境不參與完成缺漏；不強制每個操作節點至少一張照片或個別完成核取。
- [x] 驗證失敗一次回傳全部結構化問題，前端依問題類型顯示於畫布、工具、判定、期間或圖組脈絡。
- [x] 驗證成功後保存正式通過、未通過或不適用判定，將目前作業狀態改為已完成並鎖定全部作業內容。
- [x] 完成 UAV 不改變 GCS；共同作業只保存一份共同狀態及判定。
- [x] 重新開啟檢測保留全部既有資料，解除目前作業鎖定並立即改為進行中，直到再次成功完成。
- [x] 重新開啟或完成後，重新載入專案仍維持相同狀態、判定與唯讀行為。
- [x] 資料驅動測試逐項覆蓋全部完成缺漏及多問題同時回傳。

## Answer

**Status:** resolved（分支 `ticket-22`，已合併 `integration/inspection-workbench` 並保留票 21 的流程結構複製）

### 實作內容

- **完成命令** `POST /api/inspection-work/complete`（`inspection_work/router.py`、`service.complete_work`）：以 `expected_revision` 保護，從已保存資料重新驗證，不接受前端的問題清單或工作中判定。通過後保存 `formal_result`（依規範 AND/OR 計算或本作業不適用）與 `completed_at`、`status` 改為 `completed`，只鎖定該檢測對象作業；失敗一次回傳 422 `InspectionCompletionBlocked`（`code=inspection_work_incomplete` 與完整 `problems` 陣列）。重複完成回 409 `inspection_work_completed`，過期 revision 回 409 `inspection_work_revision_conflict`，停用作業回 409 `inspection_work_inactive`。
- **驗證核心** 新模組 `backend/src/uavshield/inspection_work/completion.py` 的 `collect_completion_problems(...)`：結構問題重用 `flow_validation.collect_flow_problems`（節點類內容問題只計有效路徑，未啟用分支保留畫布標記但不阻擋完成）；情境數、名稱完整與唯一；`active_path_walk` 檢查有效路徑到達合法結果（NA 模式交由判定規則，避免重複回報）；目前結果敘述非空白；共用步驟與有效路徑節點的欄位引用都有值；工具狀態已確認；有效期間（`effective_period` + `validate_period`，缺漏與無效分開回報）；圖說與未解決圖號（重用 `figure_completion_issues` 並解析回節點／圖組識別碼）；判定一致性（重用 `validate_judgment_completion`，NA 無情境時與 `scenario_missing` 去重）。每題含 `problem_type`、`message_key`、`params`、`scenario_id`、`element_kind`（scenario／node／connection／figure_group／field／work）與 `element_ids`。
- **鎖定**：`_apply_structure_change` 加入 `require_editable`（情境、節點、連線、判斷答案、圖組與情境欄位命令一律 409 `inspection_work_completed`）；`save_work` 在已完成作業上拒絕結構、工具、判定與欄位值變更（期間沿用 409 `inspection_work_period_locked`，備註仍可編輯）；狀態只由完成與重新開啟兩個明確命令轉換，`next_status` 不會自動回退。
- **重新開啟** `POST /api/inspection-work/reopen`：僅已完成作業可執行（否則 409 `inspection_work_not_completed`），保留全部既有資料、清除 `formal_result` 與 `completed_at`、`status` 立即改為 `in_progress` 並 revision+1；重新載入後狀態、判定與可編輯行為一致。
- **前端完成流程**（`ProjectInspectionWorkTab.tsx`）：`completeInspection` 依序使目前文字控制項失焦 → 擋下儲存失敗 → `autosave.waitUntilSaved()` → 呼叫完成命令；`CompletionBlockedError.problems` 依 `inspectionCompletion.ts` 的 `completionContext` 分派：畫布與圖組缺口顯示於新元件 `InspectionCompletionProblemList`（總數、情境脈絡、點擊定位），工具、判定、期間缺口顯示於各自右側區段，流程類缺口經 `guardCompletionByFlowProblems` 自動展開既有流程清單；成功後顯示成功訊息並鎖定，工具與判定輸入在 `locked` 時停用，判定區顯示正式判定。
- **工具列**（`InspectionCanvasToolbar.tsx`）：完成檢測仍是最右側主要按鈕，`completionBlocked` 只在儲存失敗、不可保存草稿或請求進行中停用（失焦與等待儲存由命令本身處理）；已完成作業在同一位置改顯示「重新開啟檢測」。`locateTargets` 擴充 field／figure_group／work 三種定位，畫布對無目標的定位請求直接略過。
- **i18n 與型別**：新增 `errors.inspectionWork.incomplete|notCompleted|completion*`、`inspectionWork.complete.*`（含 `reopen`）、`inspectionWork.judgment.formalLabel`，移除佔位的 `complete.pending`；`pnpm api:types` 重新產生 `CompletionProblem`、`InspectionCompletionBlocked`、`InspectionStatusCommandRequest`、`formal_result`、`completed_at`。
- **範圍界線**：素材區（上傳、刪除、回收、複製等）維持原行為，規格對外部上傳的拒絕條件未包含已完成作業；測項共用欄位「定義」的跨作業重新命名規則屬欄位管理範圍，前端仍以現有 `commandsBlocked` 停用。

### 測試範圍

- 後端 `backend/tests/test_inspection_work_completion.py`（37 tests）：22 個資料驅動缺口案例（空白工作、無情境、空白／重複情境名稱、空情境、未接結果、判斷未回答、死路分支、空結果敘述、空白共用步驟、共用／情境欄位缺值、工具未確認、期間缺漏與無效、空圖說、未解決圖號、單情境不一致、NA 五例）逐案斷言「完整問題集合」；多問題同時回傳一次 7 題並斷言定位識別碼；成功完成保存判定與時間並鎖定（結構／答案／內容存檔 409、備註仍可存、workspace 顯示已完成）；完成後重新載入仍唯讀；重新開啟保留資料、拒絕重複開啟、可再次完成；NA 正式判定與重新載入為進行中；revision 過期、重複完成、未完成即重新開啟的 409；未啟用分支與移出情境不阻擋；無共用步驟合法而空白共用步驟阻擋；UAV 完成不影響 GCS；共同作業單一狀態；OpenAPI schema 回歸。
- 前端 `ProjectInspectionWorkCompletion.test.tsx`（4）：完成前先送出備註並以新 revision 呼叫命令；儲存失敗阻擋完成且不呼叫命令；六類缺漏依畫布／工具／判定／期間脈絡顯示且流程清單不展開；完成後工具、判定與畫布命令唯讀並可重新開啟。
- 既有檔改寫：`ProjectInspectionWorkCanvasToolbar.test.tsx`（12）把佔位提示改為真實命令行為（有流程問題回傳並展開清單、無問題時鎖定並可重新開啟）；`backend/tests/test_inspection_work.py` 的存檔期望補上 `formal_result` 與 `completed_at` 新欄位。

### 驗證命令與結果

- `uv run --project backend pytest backend -q` → 全數通過（含本票 37 與票 21 複製測試）。
- `uv run --project backend ruff check backend` → All checks passed；`ruff format --check backend` → 107 files already formatted；`pyright --project backend` → 0 errors。
- `pnpm typecheck` → pyright 0 errors、tsc 無錯誤；`pnpm --filter uavshield-frontend lint` → 通過。
- `pnpm api:types:check` → exit 0（`generated.ts` 由 `pnpm api:types` 重新產生，未手工合併）。
- 受影響前端測試依 `docs/engineering/testing.md` 逐檔／分批執行全數通過：`ProjectInspectionWorkCompletion` 4、`ProjectInspectionWorkCanvasToolbar` 12、`ProjectInspectionWorkTab`、`ProjectInspectionWorkCopy`（票 21）、`inspectionFlowProblems`、`ProjectInspectionWorkFlowProblems`、`ProjectInspectionWorkJudgment`、`ProjectInspectionWorkPeriod`、`ProjectInspectionWorkCanvas`、`ProjectInspectionWorkFields`、`ProjectInspectionWorkMaterials`、`ProjectInspectionWorkFigures`、`ProjectInspectionWorkDecision`、`ProjectInspectionWorkScenarioLifecycle`、`ProjectInspectionWorkMode`、`ProjectInspectionWorkTabNavigation` 及其餘全部前端測試檔（47 檔分批覆蓋）。整批 `vitest run` 一次因已知 5 秒逾時 flake 失敗（`.scratch/test-infra-flake/issues/01`），逐檔重跑全數通過。
- `pnpm test:e2e` 依指示略過：`frontend/e2e/` 未引用完成檢測或重新開啟的選擇器。
- `git merge integration/inspection-workbench` → 已合併（含票 21），衝突保留兩側：`router.py`／`service.py` 的 import、`zh-TW.ts` 的 i18n 鍵，`generated.ts` 以 `pnpm api:types` 重新產生，合併後重跑全部後端與受影響前端測試。
