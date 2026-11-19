# 23 — 完成 UAV、GCS 與章節進度總覽

**What to build:** 讓專案總覽依目前檢測範圍、啟用方式及每份作業的三態狀態，正確顯示 UAV、GCS 與章節層級的完成及進行中數量。

**Blocked by:** 02 — 建立專案總覽與檢測作業導覽；03 — 支援分開檢測與 UAV＋GCS 共同檢測；22 — 完成作業驗證、鎖定與重新開啟

**Status:** resolved

- [x] 專案總覽顯示 UAV、GCS 各一張進度卡，每張包含已完成數／適用總數、由相同數量換算的進度條及進行中數。
- [x] 總覽依專案目前檢測範圍顯示章節進度清單，同樣包含完成數／總數、進度條及進行中數。
- [x] 未開始與進行中不增加完成數；進行中只增加次要進行中數。
- [x] 分開方式的 UAV 與 GCS 狀態分別計算，完成一側不增加另一側完成數。
- [x] 共同作業同時貢獻 UAV 與 GCS 對象進度，但在章節測項完成數只計一次。
- [x] 已完成且判定為不適用的作業與通過或未通過一樣計入完成。
- [x] 停用保留作業、取消範圍章節及規範不適用對象不進入目前分子或分母。
- [x] 切換檢測方式、調整範圍、完成或重新開啟作業後，進度由原始狀態重新計算，不沿用舊百分比。
- [x] 進度卡與章節清單只供顯示，不可點擊導覽或篩選檢測作業。
- [x] 後端只提供原始計數與投影，不把百分比作為專案永久真相來源。
- [x] 測試覆蓋單一對象、分開雙對象、共同作業、範圍調整、方式切換、不適用完成及重新開啟。

## Answer

**實作內容**

- 後端在工作區讀取介面新增即時進度投影，只回傳原始計數，沒有任何百分比欄位：
  - `backend/src/uavshield/inspection_work/models.py`：新增 `InspectionTargetProgress`（target／completed／total／in_progress）、`InspectionChapterProgress`（chapter_id／name／completed／total／in_progress）、`InspectionProgressOverview`（targets／chapters 皆必填），並把 `progress` 加為 `InspectionWorkspaceResponse` 的必填欄位。
  - `backend/src/uavshield/inspection_work/service.py`：新增模組級函式 `build_progress(document, standard)`，在 `_workspace_response` 呼叫。規則依 spec 第「檢測方式、狀態與進度」節：只遍歷目前範圍章節；每份測項以 `active_targets(item, mode)` 決定啟用作業（分開＝UAV＋GCS、共同＝UAV_GCS、單一對象＝規範 targets），停用作業、範圍外章節、不適用對象一律不進分子分母；`UAV_GCS` 共同作業同時加到 UAV 與 GCS 的分子與分母；章節以測項計數，測項狀態由目前啟用作業衍生（全部 completed 才算完成，任一 in_progress 即為進行中，共同作業在章節只計一次）；判定結果（pass/fail/not_applicable）不參與計算，狀態為 completed 即計入完成。
  - `frontend/src/api/generated.ts`：以 `pnpm api:types` 重新產生（未手改）。
- 前端總覽顯示進度且只供顯示：
  - `frontend/src/pages/ProjectWorkspaceOverview.tsx`：新增 `projectPath` prop，以共用 query key `["inspection-workspace", projectPath]` 呼叫既有 `fetchInspectionWorkspace`（完成、重新開啟、儲存、切換方式都會 invalidate 同一 key，進度隨即重算）。渲染「檢測對象進度」兩張卡與「章節進度」清單，每列顯示完成數／總數、以相同數量換算寬度的 `role="progressbar"`（aria-valuenow＝completed、aria-valuemax＝total、aria-valuetext＝完成數文字）與次要「進行中 X」；進行中不進入 aria-valuenow 也不進入寬度。整段沒有按鈕或連結、沒有 onClick，點擊不會導覽或改變篩選；載入與失敗狀態保留原本入口按鈕，錯誤以 `role="alert"` 顯示。
  - `frontend/src/i18n/zh-TW.ts`：`projectWorkspace.overview` 追加 `targetsHeading`、`chaptersHeading`、`completedOf`、`inProgress`、`progressLabel`、`loadFailed`（繁體中文，無寫死字串、無表情符號）。
  - `frontend/src/pages/ProjectWorkspacePage.tsx`：傳入 `projectPath={project.path}`。
  - `frontend/src/styles.css`：append 式新增 `.project-overview-progress/-card/-bar/-bar-fill/-in-progress` 樣式。
- 配合調整：`frontend/src/pages/ProjectWorkspaceNavigation.test.tsx` 原本斷言總覽不 fetch workspace；改為斷言總覽只載入工作區進度投影（`/api/inspection-work/workspace` 有呼叫）且不載入任何測項作業內容（`/api/inspection-work/work?` 無呼叫），符合「工作區讀取介面一次提供專案總覽投影」的規格。

**測試**

- `backend/tests/test_inspection_work_progress.py`（8 個測試，全部透過公開 `GET /api/inspection-work/workspace` 與命令端點驗證，表格化案例涵蓋 scope `["6","8.1"]`、`["6","8.1","8.2"]`、`["8.1"]`）：
  - `test_baseline_counts_cover_uav_only_gcs_only_and_split_items`：UAV-only（6.1.1）、GCS-only（8.1.1）、分開雙對象（6.1.2）在三種範圍下的 (completed, total, in_progress) 與章節清單。
  - `test_in_progress_counts_never_increase_completed`、`test_split_counts_are_per_target_and_chapter_waits_for_both`。
  - `test_joint_work_counts_for_both_targets_but_once_per_chapter`：切換 joint 後停用的分開作業即使 completed 也不計入。
  - `test_completed_not_applicable_counts_like_pass_and_fail`（pass／fail／not_applicable 三案例）、`test_reopen_removes_the_work_from_completed_counts`（以 `POST /api/inspection-work/reopen` 驗證）。
  - `test_progress_recomputes_for_scope_changes_and_stores_no_percentage`：範圍縮小後分母立即重算，磁碟上既有作業保留但不外洩，並以 `assert_no_percentage` 確認 project.json 沒有存任何百分比／進度欄位。
  - `test_workspace_schema_exposes_the_progress_projection`：OpenAPI schema 回歸（必填與欄位集合）。
- `frontend/src/pages/ProjectWorkspaceOverview.test.tsx`（4 個測試）：卡片完成數／總數／進行中與進度條 aria 值（進行中不膨脹分子）、章節清單、點擊卡片與章節列不呼叫 `onNavigate` 且區塊內無按鈕／連結、載入失敗保留入口。

**驗證命令與結果**

- `pnpm install`：完成。
- `uv run --project backend pytest backend/tests/test_inspection_work_progress.py backend/tests/test_inspection_work.py backend/tests/test_inspection_work_mode.py backend/tests/test_inspection_work_completion.py -q`：62 passed。
- `uv run --project backend pytest backend -q`（全部後端）：566 passed。
- `pnpm --filter uavshield-frontend exec vitest run src/pages/ProjectWorkspaceOverview.test.tsx src/pages/ProjectWorkspaceNavigation.test.tsx src/pages/ProjectWorkspacePage.test.tsx`：21 passed（逐檔執行）。
- `pnpm --filter uavshield-frontend exec vitest run src/pages/ProjectInspectionWorkTab.test.tsx src/pages/ProjectWorkspacePage.test.tsx src/pages/ProjectWorkspaceOverview.test.tsx`：30 passed。
- `pnpm --filter uavshield-frontend exec vitest run src/pages/ProjectCreatePage.test.tsx src/pages/ProjectOpenPage.test.tsx src/pages/ProjectWorkspaceLiveCatalog.test.tsx src/pages/ProjectWorkspaceNavigation.test.tsx src/pages/ProjectWorkspacePeriod.test.tsx src/pages/ProjectWorkspacePhotos.test.tsx src/pages/ProjectWorkspaceUploadClose.test.tsx`：其中 ProjectWorkspaceNavigation 於批次中失敗（本票已修正其斷言，單獨重跑 5 passed）；ProjectCreatePage 於批次中觸發已知 5 秒逾時浮動（`.scratch/test-infra-flake`），單獨重跑 8 passed；其餘 5 檔於批次中全數通過。
- `pnpm typecheck`：pyright 0 errors、tsc --noEmit 通過。
- `pnpm lint:backend`：ruff check 與 format --check 通過。`pnpm --filter uavshield-frontend lint`（eslint）通過；`format:check`（prettier --check）在 Windows 工作樹全倉庫因 CRLF 行尾於基線即失敗，本票觸及檔案以 `prettier --check --end-of-line crlf` 個別確認通過。
- `pnpm api:types:check`：產生結果與 `frontend/src/api/generated.ts` 一致。
- `pnpm build` 後 `pnpm --filter uavshield-frontend exec playwright test e2e/project-creation.spec.ts e2e/project-open-save.spec.ts`：5 passed（未執行完整 e2e，依既有驗收慣例）。
- `git merge integration/inspection-workbench`：Already up to date（整合分支 tip 仍為 411a7aa），無衝突。
