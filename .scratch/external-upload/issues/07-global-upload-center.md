# 07: 建立桌面全域上傳中心

**What to build:** 檢測人員可以從專案頁首開啟不隨測項切換消失的上傳中心，查看本機與各外部裝置的原始檔名、固定目的地、狀態與進度，並安全地暫停、繼續、取消或清除完成紀錄。

**Blocked by:** 03: 完成外部行動裝置批次上傳; 04: 讓本機上傳跨測項持續執行; 06: 保留模式切換前的上傳目的地.

**Status:** resolved

- [x] 專案頁首提供全域上傳中心，切換測項與檢測對象作業時保持存在並持續更新。
- [x] 上傳中心彙整本機與目前工作階段所有外部裝置的工作，不只顯示目前作業。
- [x] 來源標示為本機或工作階段內的暫時裝置編號，不建立帳號、姓名或永久裝置身分。
- [x] 每列顯示原始檔名、來源、固定上傳目的地、進度與狀態，並清楚標示目前停用的目的地。
- [x] 可分辨等待、傳輸、暫停、待重新選檔、驗證、已上傳、處理中、成功、失敗及取消狀態。
- [x] 長檔名單行省略且可查看完整內容，不擠壓目的地、狀態或控制圖示。
- [x] 暫停、繼續與取消使用每列右上角圖示，不另占一列，且具有可存取名稱。
- [x] 檢測人員可取消單檔或選取的未完成工作；操作需要確認，只清除未提交內容，不刪除已登錄素材。
- [x] 外部工作被檢測人員取消後，對應外部頁即時顯示由檢測人員取消的原因。
- [x] 成功、失敗與取消紀錄保留到工作階段結束，檢測人員可只清除已完成紀錄。
- [x] 目前作業素材列與全域中心讀取相同專案狀態，兩處進度與結果一致。
- [x] Playwright 使用主工作區與至少一個外部 BrowserContext，驗證跨測項顯示、即時進度、遠端取消、長檔名與紀錄清除。
- [x] 依工程測試規範保存本票 red-before-green、精準測試與相關回歸測試證據。

## Comments

### 設計摘要

- 後端新增 `uavshield/upload_center/`：`GET /api/projects/upload-jobs`、`POST /api/projects/upload-jobs/{id}/pause|resume|cancel`、`POST /api/projects/upload-jobs/clear-finished`，全部以 `path` 授權並正規化專案路徑；既有 local／external ingress 端點未改動。
- 列表直接投影既有的單一 `UploadJobRegistry`，回傳測項名稱、目標、`target_active`、`source`、`cancel_reason`、`confirmed_offset`、`material_id` 與 `derived_status`。為此 `UploadJob` 新增 `material_id`／`material_kind`，完成時由 `mark_completed(job, material_id, kind)` 記錄；中心以 `InspectionWorkService.material_derived_status` 讀取已提交照片的衍生狀態，讓列可以從「處理中」變成「成功」。
- `UploadJobRegistry.clear_finished` 只移除 completed／cancelled／failed，並清掉可能留下的暫存檔；未完成工作不受影響。
- ingress 建立工作新增選用 `device_id` 表單欄位，經 `[A-Za-z0-9._-]{1,64}` 驗證後存成 `job.source`；格式不合或等於 `local` 時退回工作階段 id。外部頁以 `sessionStorage` 產生 `device-<random>`，僅存活於本次頁面工作階段。
- 前端 `ProjectUploadCenter` 掛在專案頁（`ProjectWorkspacePage`）的頁首，`MaterialUploadsProvider` 由測項工作台移到專案頁，讓中心與素材列讀同一個 store。列資料由純函式 `composeUploadCenterRows` 合併後端列表與本機 store：同一 upload id 只出一列並以 store 的即時進度為準；本機 store 遺失（重新整理）而後端仍有 pending／uploading／paused 的本機工作顯示「待重新選檔」。
- 裝置編號依首次出現順序在畫面計算，不保存任何身分。列右上角使用 34px 圖示按鈕（aria-label／title 帶檔名），取消一律先開確認 Modal；可勾選多個未完成工作批次取消，完成與處理中不可取消。
- 外部頁取消原因 `inspector_cancelled` 轉為「由檢測人員取消」，並把佇列輪詢由 5 秒改為 2 秒；不提供重試。頁首上傳中心按鈕放在 `.app-header-upload` 之外，窄寬度只隱藏文字標籤，入口仍可用。

### Red-before-green

1. 後端（新端點尚不存在）：

```
uv run --project backend pytest backend/tests/test_project_upload_center.py -q
```

6 failed；第一個失敗為 `AssertionError: {"code":"not_found",...}`、`assert 404 == 200`（`/api/projects/upload-jobs` 未註冊）。

2. 後端停用旗標的獨立紅燈（暫時把 `_row` 的 `target_active` 固定為 `True` 後執行）：

```
uv run --project backend pytest backend/tests/test_project_upload_center.py::test_disabled_destination_is_flagged_but_the_job_stays_visible -q
```

`assert job["target_active"] is False` → `assert True is False`；已還原實作。

3. 前端（暫時 `git stash push -u` 還原 `ProjectUploadCenter.tsx`、`uploadCenter.ts`、`api/uploadCenter.ts`、`ExternalUploadPage.tsx`、`api/uploadIngress.ts`）：

```
npx vitest run --no-file-parallelism src/pages/ProjectUploadCenter.test.tsx
```

`Failed to resolve import "./ProjectUploadCenter"`，`Tests no tests`。

```
npx vitest run --no-file-parallelism src/pages/ExternalUploadPage.test.tsx
```

`12 tests | 1 failed`，`Unable to find an element with the text: 由檢測人員取消`。測試後已 `git stash pop` 還原。

### 精準測試（通過）

- `uv run --project backend pytest backend/tests/test_project_upload_center.py -q`：6 passed。涵蓋本機＋兩個外部裝置彙整、來源與測項名稱、pause／resume／cancel（含 `inspector_cancelled`）、clear-finished 只清完成紀錄、停用目的地仍可完成、完成照片回報衍生狀態、跨專案隔離（列表、命令、清除）。
- `uv run --project backend pytest backend/tests/test_project_upload_center.py backend/tests/test_local_material_uploads.py backend/tests/test_upload_jobs.py backend/tests/test_upload_ingress.py backend/tests/test_upload_resilience.py backend/tests/test_upload_mode_switch.py -q`：72 passed。
- `npx vitest run --no-file-parallelism src/pages/ProjectUploadCenter.test.tsx`：6 passed（來源標示與裝置編號、長檔名 title、停用目的地、狀態語意與進度、暫停／繼續／取消圖示可存取名稱與確認、遠端取消原因、多選取消、清除完成紀錄、切換測項後仍存在並持續更新）。
- `npx vitest run --no-file-parallelism src/pages/ProjectUploadCenterLocal.test.tsx`：1 passed（中心與素材列共用專案佇列，暫停後仍為同一列）。
- `npx vitest run --no-file-parallelism src/pages/ExternalUploadPage.test.tsx`：12 passed（新增 `由檢測人員取消` 與 `device_id` 表單欄位）。
- `npx vitest run --no-file-parallelism src/pages/ProjectUploadCenter.test.tsx src/pages/ProjectUploadCenterLocal.test.tsx src/pages/ProjectInspectionWorkTab.test.tsx src/pages/ProjectInspectionWorkLocalUploads.test.tsx`：4 files／27 passed。
- `npx vitest run --no-file-parallelism src/pages/ProjectInspectionWorkMaterials.test.tsx src/pages/ProjectWorkspacePage.test.tsx src/pages/ProjectWorkspaceLiveCatalog.test.tsx`：3 files／63 passed。
- `npx vitest run --no-file-parallelism src/pages/ProjectWorkspaceNavigation.test.tsx src/pages/ProjectWorkspaceUploadClose.test.tsx src/pages/ProjectInspectionWorkCompletion.test.tsx`：3 files／21 passed。

### 端對端（通過）

- `pnpm --filter uavshield-frontend build` 成功。
- `$env:PLAYWRIGHT_PORT=8141; npx playwright test e2e/project-upload-center.spec.ts`：1 passed（23.2s）。主工作區與外部 BrowserContext：外部 1.5 MiB 檔案在第一個區塊後被攔住，中心顯示「裝置 1」「6.1.1 機體盤查 · UAV」與「傳輸中 N%」；切換到 6.1.2 後入口與工作仍在；放行後顯示成功；長檔名以 aria-label／title 保留全名；清除完成紀錄後列表清空；第二個檔案由中心取消並確認，外部頁顯示「由檢測人員取消」且沒有重試，已提交素材仍為 1 筆，最後再次清除取消紀錄。
- 回歸：`$env:PLAYWRIGHT_PORT=8141; npx playwright test e2e/external-batch-upload.spec.ts e2e/project-inspection-work-mode-upload.spec.ts e2e/project-workspace-layout.spec.ts`：5 passed。

### 靜態檢查與全套回歸

- `uv run --project backend pytest backend --tb=no -q`：EXIT=0，694 項全數通過。
- `uv run --project backend ruff check backend`、`ruff format --check backend`、`pyright --project backend`：通過（0 errors）。
- `pnpm --filter uavshield-frontend typecheck`、`lint`、`format:check`：通過。
- `pnpm api:types`：`generated.ts` 連續兩次輸出雜湊一致；`api:types:check` 於提交後即為無差異。

### 未執行項目

- 未執行完整前端 Vitest 全量（依 `docs/engineering/testing.md`，本機全量有既有逾時浮動，改以受影響檔案逐檔驗收）。
- 未執行其他 Playwright 全套；只跑本票情境與受影響的回歸檔。
- 未做 iPhone Safari 實機驗收。

### 風險

- 中心關閉時每 5 秒、開啟時每 1.5 秒輪詢一次列表；每次列表會讀取一次工作區投影，完成照片另讀衍生狀態。資料量為單一專案的工作數，暫無分頁需求。
- 由中心暫停外部工作時，外部頁面目前不會同步顯示「已暫停」（其輪詢只同步取消）；該頁後續區塊會收到 `upload_job_state` 並標示失敗。取消已有明確原因與不重試行為，符合本票範圍；跨頁暫停的即時回饋留待後續票券。
- 本機工作若在頁面重新整理後仍在後端，中心以「待重新選檔」呈現；實際續傳需使用者重新選取原檔，沿用票 02 契約。
