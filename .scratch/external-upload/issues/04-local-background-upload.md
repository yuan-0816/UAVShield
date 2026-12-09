# 04: 讓本機上傳跨測項持續執行

**What to build:** 檢測人員從主工作區加入本機檔案後，即使切換測項或檢測對象作業，上傳仍由專案層持續執行到入列時固定的目的地；回到該作業時，素材列顯示同一筆工作的即時進度。

**Blocked by:** 02: 建立單檔可恢復上傳的垂直路徑.

**Status:** resolved

- [x] 本機檔案入列時建立專案層上傳工作並固定檢測項目與檢測對象作業。
- [x] 切換測項、檢測對象作業或卸載工作編輯器不會取消請求、移除工作或遺失進度。
- [x] 回到原作業後可以看見仍在進行、已完成或失敗的同一筆工作，不建立重複素材。
- [x] 目前作業的素材列顯示共享專案狀態的局部投影，不再擁有上傳生命週期。
- [x] 本機工作使用與外部工作一致的等待、傳輸、暫停、驗證、完成、失敗及取消語意。
- [x] 本機上傳可暫停、繼續與取消，已確認區塊不因 UI 切換而丟失。
- [x] 同一時間切換到另一作業並加入新檔案時，兩批工作各自保留正確目的地並可並行完成。
- [x] 遷移期間尚未移除舊整檔契約，但產品本機入口不再依賴元件生命週期的整檔 XHR。
- [x] 元件與 Playwright 測試改寫舊有切換工作即中止本機上傳的斷言，證明切換前後進度與目的地保持一致。
- [x] 依工程測試規範保存本票 red-before-green、精準測試與相關回歸測試證據。

## Comments

- 2026-12-09 red（後端）：`uv run --project backend pytest backend/tests/test_local_material_uploads.py -q -x` 在建立工作時得到 404 `not_found`，證明 loopback 尚無專案層上傳端點。
- 2026-12-09 red（前端）：先 `git stash push -- frontend/src/pages/ProjectInspectionWorkMaterials.tsx frontend/src/pages/ProjectInspectionWorkTab.tsx`（保留新測試與新 store），再 `npx vitest run --no-file-parallelism src/pages/ProjectInspectionWorkLocalUploads.test.tsx`，結果 `Test Files 1 failed (1)`、`Tests 4 failed (4)`；第一個失敗為 `expected 1, received 0` 的 `server.createBodies`，證明舊版素材列只走整檔 XHR、沒有可觀察的專案工作。測試後已 `git stash pop` 還原。
- 2026-12-09 green（後端精準）：`uv run --project backend pytest backend/tests/test_local_material_uploads.py -q` → 7 passed。涵蓋建立／列表／查詢、目的地驗證（未知測項 404、停用對象 409）、專案路徑驗證 422、區塊冪等續傳與 offset 衝突、未完成不可完成、完成只落一筆素材、暫停／繼續保留已確認區塊、取消清除暫存並封鎖後續、工作以專案路徑隔離。
- 2026-12-09 green（後端回歸）：`uv run --project backend pytest backend/tests/test_upload_jobs.py backend/tests/test_upload_ingress.py` → 41 passed。另修正票 02 遺留的 `test_upload_ingress.py` 路由白名單，補上既有 `/upload/api/uploads*` 端點（該斷言在整合分支原本即紅燈）。
- 2026-12-09 green（後端全套）：`uv run --project backend pytest backend -q --tb=no` → 670 collected 全數通過。
- 2026-12-09 green（前端精準）：`npx vitest run --no-file-parallelism src/pages/ProjectInspectionWorkLocalUploads.test.tsx` → 4 passed。涵蓋切換作業不中止並以固定目的地完成、失敗跨切換保留可重試、暫停／繼續／取消與已確認區塊、兩批不同目的地並行完成。
- 2026-12-09 green（素材列回歸）：`npx vitest run --no-file-parallelism src/pages/ProjectInspectionWorkMaterials.test.tsx` → 43 passed；`pnpm --filter uavshield-frontend vitest run --no-file-parallelism src/pages/ProjectInspectionWorkTab.test.tsx` → 16 passed。舊有「離開素材區即中斷上傳」斷言已移除，改由新檔證明切換後仍持續。
- 2026-12-09 e2e：`pnpm --filter uavshield-frontend build` 由 webServer 自動執行；`$env:PLAYWRIGHT_PORT=8127; npx playwright test e2e/project-inspection-work-local-upload.spec.ts` → 1 passed。以 2.5 MiB 檔案搭配延遲區塊請求，在傳輸中切到 6.1.2 再回 6.1.1，工作仍以 6.1.1／UAV 完成，6.1.2 素材為 0。
- 2026-12-09 e2e 回歸：`npx playwright test e2e/project-inspection-work-material-row.spec.ts` → 2 passed；`-g "素材面板拉寬後工具列不被遮住"` → 1 passed；`e2e/formal-inspection-tracer.spec.ts -g "正式垂直 tracer"` → 1 passed。三個既有上傳入口改為等待素材顯示，不再等待整檔 `/materials/upload` 回應。
- 2026-12-09 靜態檢查：`pnpm --filter uavshield-frontend typecheck` 通過；`uv run --project backend pyright --project backend` 0 errors；`ruff check`／`ruff format --check` 通過；`eslint .` 無警告；Prettier 已格式化。
- 設計：新增 loopback `POST/GET /api/inspection-work/material-uploads`、`GET/PUT .../{id}`、`POST .../{id}/pause|resume|complete|cancel`，以 `path` 授權並解析為正規化專案路徑；建立時以 `InspectionWorkService.require_active_work` 驗證目前啟用目的地；完成重用 `commit_staged_upload`。`UploadJobRegistry` 只新增 `pause`／`resume`，向後相容。
- 前端：`materialUploads.ts` 持有專案層佇列；`MaterialUploadsProvider` 掛在 `ProjectInspectionWorkTab`，素材列只以 `useSyncExternalStore` 投影目前作業的 `testItemId + target`。完成時只失效該目的地的素材查詢。
- 風險與未完成：模式切換後才完成到已停用目的地仍由票 06 處理，本票維持與外部工作相同的 `inspection_work_inactive` 行為；本機工作仍存在後端記憶體與前端 store，重新整理頁面需重新選檔的續傳屬後續票券；loopback 端點不帶 token，安全性依賴僅綁定回環位址。
- 2026-12-09 merge：合併 `work/external-upload`（票 03）時僅 `upload_ingress/jobs.py` 衝突，保留本票的 `pause`／`resume` 與票 03 的 `cancel(job, reason)` 簽章。合併後重新產生 `generated.ts`，並重跑：後端全套 671 項通過、`ruff`／`pyright` 通過、前端 typecheck／lint／Prettier 通過、兩支受影響 Vitest（4 + 43）通過、E2E `project-inspection-work-local-upload.spec.ts` 與 `project-inspection-work-material-row.spec.ts` 共 3 項通過（`PLAYWRIGHT_PORT=8127`）。
