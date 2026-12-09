# 08: 加入完成檢測的上傳保護

**What to build:** 檢測人員按下完成檢測時，如果該檢測對象作業仍有未完成上傳，工具列會顯示警告並導向上傳中心；檢測人員可以暫停接收、等待或批次取消，再由後端原子確認後完成，不會被無用外部檔案永久卡住。

**Blocked by:** 07: 建立桌面全域上傳中心.

**Status:** resolved

- [x] 完成檢測按鈕保持可點；目前作業存在阻擋工作時，在同一工具列區域顯示明確警告並可前往上傳中心。
- [x] 等待、傳輸、因待機或斷線而暫停、待重新選檔及最終驗證中的工作會阻擋其固定目的地作業完成。
- [x] 只剩縮圖或 HEIC 顯示副本處理時不阻擋完成。
- [x] 已成功但檢測未使用的素材不阻擋完成。
- [x] 只檢查固定目的地等於目前檢測對象作業的工作；停用作業的舊工作不阻擋目前啟用作業。
- [x] 檢測人員可暫停目前作業接收新的外部上傳，避免等待期間再加入工作。
- [x] 放棄完成流程時可恢復接收新的外部上傳。
- [x] 檢測人員可選擇等待既有工作、取消選取項目或批次取消該作業全部未完成工作；取消前必須再次確認。
- [x] 後端完成檢測時在原子邊界內重查未完成工作，避免畫面檢查與提交之間的新上傳或完成競態。
- [x] 若原子重查發現阻擋工作，完成操作不改變作業完成狀態，並回傳可供工具列與上傳中心顯示的資訊。
- [x] 上傳警告與失敗不增加檢測作業問題數量。
- [x] HTTP 整合測試涵蓋完成與建立、完成與最終提交、暫停接收與取消之間的競態。
- [x] Playwright 端對端測試證明檢測人員能從警告前往上傳中心，處理未完成工作後成功完成檢測。
- [x] 依工程測試規範保存本票 red-before-green、精準測試與相關回歸測試證據。

## Comments

### 設計摘要

- `UploadJobRegistry` 新增 `BLOCKING_STATUSES`（pending、uploading、ready、verifying、paused）與 `blocking_jobs(project_path, test_item_id, target)`，只比對固定目的地完全相同的未完成工作；completed／cancelled／failed 與縮圖、HEIC 衍生狀態都不列入。
- `create()` 與 `completion_guard()` 共用同一把 `_gate`。完成流程在 `project_lock` 內先取得 gate、重查阻擋工作，再驗證並寫入 project.json；新工作只能在完成落地後建立，或先存在而被重查看見。`_gate` 同時保護每個目的地的「暫停接收」旗標，避免暫停與建立交錯。
- `InspectionWorkService` 以建構參數注入 `completion_guard`（預設 `nullcontext`），避免 inspection_work 直接依賴上傳子系統；`main.py` 以 `upload_jobs.completion_guard` 組裝。`BlockingUploadLike` 僅以 Protocol 描述所需欄位。
- 發現阻擋工作時丟 `InspectionWorkUploadsPendingError`，router 轉 409 `inspection_work_uploads_pending`，`InspectionUploadsBlocked.jobs` 提供 upload id、原始檔名、狀態與來源；`params` 另含 `count` 與 `upload_ids`。作業狀態與 revision 不變。
- 上傳中心新增 `POST /api/projects/upload-jobs/receiving/pause|resume`，並在列表回應增加 `paused_destinations`；外部 ingress 建立工作時若目的地已暫停，回 409 `upload_destination_paused`。本機佇列不受影響。
- 工具列在完成群組內新增「未完成上傳 N」按鈕；完成按鈕維持可點。409 後自動展開 Popover，列出檔名與狀態，提供「查看上傳中心」、「暫停接收／恢復接收」、「取消未完成」。取消先開 Modal 再次確認，再逐筆呼叫上傳中心既有 cancel API。
- 工具列與上傳中心共用 React Query 的 `["project-upload-jobs", path]` 快取；工具列只讀不另開輪詢。前往中心時清除該次 409 的暫存清單，之後以上傳中心輪詢結果為準。關閉警告、切換作業或成功完成時恢復接收。
- 上傳阻擋使用獨立 state，不寫入 `completionProblems`；上傳警告與失敗不改變作業問題數量。

### Red-before-green

- 後端：`uv run pytest tests/test_completion_upload_guard.py -q` 在實作前 6 個新測試失敗（`AttributeError: app.state.upload_jobs`、receiving 端點 404、完成未回 409 等）。實作後 `7 passed`。
- 前端：將本次實作檔暫存（`git stash push`）並移開兩個新模組後，`npx vitest run src/pages/ProjectInspectionWorkCanvasToolbar.test.tsx -t "未完成上傳"` 與 `npx vitest run src/pages/ProjectUploadCenter.test.tsx -t "工具列的要求"` 均因缺少 `./uploadCenterBus` 而失敗（`Tests no tests`，transform 失敗）。還原後兩個測試皆通過。
- 停用目的地不阻擋的測試在 guard 尚未存在時本來就會通過，屬回歸保護而非紅燈斷言；其餘六個新測試皆先紅後綠。

### 精準測試（通過）

- `uv run pytest tests/test_completion_upload_guard.py -q`：7 passed。涵蓋完成被未完成上傳拒絕且不改狀態、警告不計入 flow problems、verifying 與 completed 照片的差異、停用目的地不阻擋、暫停接收拒絕新外部工作、暫停後取消與恢復、以及以 gate 驗證完成與建立工作序列化。
- `uv run pytest tests/test_completion_upload_guard.py tests/test_upload_jobs.py tests/test_upload_ingress.py tests/test_local_material_uploads.py tests/test_project_upload_center.py tests/test_inspection_work_completion.py tests/test_upload_mode_switch.py tests/test_upload_resilience.py -q`：116 passed。
- `npx vitest run src/pages/ProjectInspectionWorkCanvasToolbar.test.tsx src/pages/ProjectUploadCenter.test.tsx src/pages/ProjectUploadCenterLocal.test.tsx src/pages/ProjectInspectionWorkTab.test.tsx src/pages/ProjectInspectionWorkCompletion.test.tsx`：5 files、62 passed。
- `$env:PLAYWRIGHT_PORT=8145; npx playwright test e2e/project-inspection-work-upload-guard.spec.ts`：1 passed。主工作區與外部 BrowserContext 讓 1.5 MiB 檔停在第二個區塊；完成檢測顯示警告，前往上傳中心取消後，同一個按鈕完成成功。
- `$env:PLAYWRIGHT_PORT=8145; npx playwright test e2e/project-upload-center.spec.ts`：1 passed（票 07 回歸）。

### 回歸與靜態檢查

- `uv run pytest -q`：exit 0，701 passed（全後端）。
- `uv run ruff check src/uavshield tests/test_completion_upload_guard.py`、`uv run ruff format --check ...`、`uv run pyright`：通過（0 errors）。
- `pnpm --filter uavshield-frontend typecheck`：通過。
- `npx eslint`（本次變更的前端檔案與新 E2E）：通過。
- `npx prettier --write`（本次變更檔案）：通過。
- `pnpm --filter uavshield-frontend api:types`：已重新產生 `generated.ts`，含 `BlockingUpload`、`InspectionUploadsBlocked`、`paused_destinations` 與 receiving 回應。

### 未執行項目

- 未執行前端完整 Vitest 全量套件（依 `docs/engineering/testing.md` 以受影響檔案逐檔驗收）。
- 未執行 iPhone Safari 實機驗收與 Android 實機；本票只以 Playwright 桌面與 BrowserContext 驗證。
- 未新增或移除 worktree。
