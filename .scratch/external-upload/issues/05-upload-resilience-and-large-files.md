# 05: 強化大型檔案、磁碟失敗與背景處理

**What to build:** 本機與外部上傳都能在照片與大型一般檔案的正式限制下可靠運作；原始檔安全提交，磁碟寫入失敗可以處理及恢復，縮圖與 HEIC 顯示副本則在背景完成而不長時間鎖住專案或阻擋檢測。

**Blocked by:** 03: 完成外部行動裝置批次上傳; 04: 讓本機上傳跨測項持續執行.

**Status:** resolved

- [x] 支援的照片單檔上限為 40 MiB，一般檔案單檔上限為 2 GiB，超限工作在開始大量傳送前得到清楚且一致的錯誤。
- [x] 實際內容決定照片或檔案室分類；副檔名偽裝成圖片但內容無效時拒絕提交。
- [x] 原始照片位元組不被壓縮、改寫或以顯示副本取代。
- [x] 區塊寫入不持有整個專案鎖；只有原始檔與 metadata 最終登錄時短暫取得原子提交邊界。
- [x] 縮圖與 HEIC 顯示副本在原始檔提交後背景產生，分別顯示處理中與可使用，失敗不回滾已提交原始檔。
- [x] 系統不事前保留完整檔案大小的磁碟空間。
- [x] 實際寫入失敗時移除該次未確認的暫存內容，保留伺服器已確認進度，並暫停同一來源尚未開始的工作。
- [x] 釋放磁碟空間後可手動繼續並沿用已確認 offset，不必重傳已接受區塊。
- [x] 未完成工作閒置 24 小時後清理；關閉或切換專案時立即撤銷並清理未提交內容。
- [x] 整合測試涵蓋大小邊界、偽裝內容、原始位元組一致性、磁碟耗盡、清理期限、短鎖範圍與衍生處理失敗。
- [x] 本機與外部兩種來源至少各有一條端對端路徑證明提交狀態與背景處理狀態正確分離。
- [x] 依工程測試規範保存本票 red-before-green、精準測試與相關回歸測試證據。

## Comments

- 2026-12-09 red（大小上限）：`uv run --project backend pytest backend/tests/test_upload_resilience.py -q` 得 2 failed。41 MiB 照片工作（外部與本機）目前仍回 201 並建立工作，斷言 `assert 201 == 422`；`material_too_large` 的 `params.kind/limit_bytes` 也尚不存在。
- 2026-12-09 red（磁碟失敗、期限、清理）：同檔 `-k "disk_write or retention or activity or closing or switching"` 得 5 failed。寫入失敗後工作不是 `failed`、暫存未截回確認 offset、同來源工作未暫停；縮短 TTL 後工作仍留在清單；活動未延長期限；關閉或切換專案後本機工作仍以 200 回應（登記表未清除）。
- 2026-12-09 red（背景衍生）：同檔 `-k "derivatives or display_copy or derivative_failure"` 得 3 failed，皆為 `AttributeError: module 'uavshield.image_pipeline' has no attribute 'prefetch_derivatives'`；回應尚無 `derived_status`。
- 2026-12-09 red（既有綠燈的守門斷言，以突變確認）：這些行為在動工前已成立，依測試規範以刻意破壞取得紅燈，事後全部還原。專案鎖：暫時讓 `write_chunk` 取得專案鎖，`test_chunk_writes_do_not_wait_for_the_project_lock` 因 `chunk write waited for the project lock` 失敗。不預留空間：暫時在建立工作時 truncate 到 `size_bytes`，同一測試因 `2147483648 == 0` 失敗。內容分類：暫時改用宣告名稱分類，`test_completion_reclassifies_by_content_and_rejects_a_disguised_image` 先因 `200 == 422`（偽裝圖片被接受）、再因 `'file' == 'photo'`（真 JPEG 被當一般檔）失敗。原始位元組：暫時在 promote 後追加 1 byte，同測試因 sha256 不符失敗。前端標籤：`git stash push -- frontend/src/pages/ProjectInspectionWorkMaterials.tsx` 後跑該新測試，因找不到「處理中」失敗，`git stash pop` 還原。
- 2026-12-09 green（精準）：`uv run --project backend pytest backend/tests/test_upload_resilience.py -q` 得 13 passed。涵蓋 40 MiB/2 GiB 邊界與超限 422、建立時暫存為 0 byte、內容分類雙向（偽裝拒絕、真照片進照片區）、原始位元組 sha256 一致、完成時依實際分類重套上限、區塊寫入不等待專案鎖且完成會等待鎖、磁碟 `OSError` 後截回確認 offset 與暫停同來源、釋放後自 offset 續傳、閒置期限與活動延長、關閉與切換專案清理，以及外部照片、本機 HEIC、衍生失敗三條背景處理路徑。
- 2026-12-09 green（回歸，後端全套）：`uv run --project backend pytest -q` 得 684 passed，耗時 580.76s。
- 2026-12-09 green（前端精準）：`pnpm --filter uavshield-frontend vitest run src/pages/ProjectInspectionWorkMaterials.test.tsx src/pages/ProjectInspectionWorkTab.test.tsx` 得 60 passed；`pnpm --filter uavshield-frontend typecheck` 通過；`eslint` 與 Prettier 對變更檔通過；`pnpm --filter uavshield-frontend api:types` 重新產生 `generated.ts`，只新增 `derived_status`。
- 2026-12-09 green（E2E）：`$env:PLAYWRIGHT_PORT=8137; npx playwright test e2e/external-batch-upload.spec.ts` 得 1 passed（外部裝置逐批上傳、固定目的地、重新整理後續傳）；`$env:PLAYWRIGHT_PORT=8138; npx playwright test e2e/project-inspection-work-local-upload.spec.ts` 得 1 passed（本機跨作業背景上傳）；`$env:PLAYWRIGHT_PORT=8139; npx playwright test e2e/project-inspection-work-material-row.spec.ts` 得 2 passed（照片列與檢視器未受衍生狀態標籤影響）。
- 2026-12-09 靜態檢查：`ruff check src tests`、`ruff format --check src tests` 通過；`pyright -p backend` 0 errors。
- 設計：單檔上限集中在 `material_storage.classification`（`MAX_PHOTO_BYTES` 40 MiB、`MAX_FILE_BYTES` 2 GiB、`size_limit(kind)`），建立工作時以檔名與宣告 content type 得到 `declared_material_kind` 先行檢查，完成時再以 `classify_upload(head)` 的實際分類重套上限；`MaterialTooLargeError(limit_bytes, kind)` 由兩個 router 一致轉為 422 並帶 `params`。`UploadJob` 新增 `source`（外部為 session id、本機為 `local`），寫入 `OSError` 時截回最後確認 offset、標記 `failed`、僅暫停同來源 `pending` 工作；`failed` 保留在可續傳集合，client 直接從確認 offset 續送即可。`expires_at` 隨確認活動延長為 24 小時；過期工作轉 `expired`（保留單次 410 語意、不再出現在清單），關閉或切換專案時 `cancel_project` 會自登記表移除並刪除暫存。
- 設計：`image_pipeline.prefetch_derivatives` 在提交後以既有背景池產生縮圖與 HEIC 顯示副本，並記錄產生失敗；`derivative_state` 回 `processing/ready/failed`，素材回應新增 `derived_status`（僅照片），原始檔與 metadata 已在先前原子提交，失敗不回滾。素材列在處理中顯示「處理中」、失敗顯示「預覽產生失敗」；上傳完成狀態與衍生狀態分離。
- 未執行：完整 Vitest 全套（依 `docs/engineering/testing.md` 本機逐檔驗收政策）、完整 Playwright 全套（只跑受影響的三條規格）、真實 iPhone/Android 實機驗收（規格列為後續實機項目）。
