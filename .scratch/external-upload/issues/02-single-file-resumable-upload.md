# 02: 建立單檔可恢復上傳的垂直路徑

**What to build:** 外部上傳者可以建立一筆固定目的地的單檔工作，以可恢復區塊傳送檔案；中斷後重新進入同一網址並重新選取相同原檔，即可從伺服器確認的進度繼續，最後形成正確分類的素材。

**Blocked by:** 01: 穩定外部上傳工作階段與多網路入口.

**Status:** resolved

- [x] 建立工作時回傳 upload ID、固定上傳目的地、區塊大小、已確認 offset 與期限，且目的地必須屬於目前專案。
- [x] 外部入口只允許有效工作階段 token 建立、查詢、寫入、完成或取消自己的未完成工作。
- [x] 區塊依已確認 offset 推進；相同區塊重送具冪等性，錯誤 offset 或衝突內容得到明確回應且不破壞既有進度。
- [x] 中斷後可查詢伺服器已確認 offset，不必重送已接受區塊。
- [x] 重新整理或重開同一網址後可看見未完成工作，並提示重新選取原檔。
- [x] 重新選檔時使用工作識別、檔案大小與內容指紋核對；檔名相同但內容不同不得誤接續。
- [x] 完成時原始檔與素材 metadata 原子提交，依內容進入照片或檔案室，不留下半完成素材。
- [x] 已完成的相同檔案再次上傳會建立新素材，不自動去重或覆蓋。
- [x] 新的可恢復路徑與舊整檔路徑暫時並存，尚未遷移的呼叫者仍可正常運作。
- [x] FastAPI HTTP 整合測試涵蓋建立、查詢、冪等區塊、錯誤 offset、重新選檔、完成、取消、權限邊界與原子提交。
- [x] Playwright 端對端測試證明一個外部檔案可以中斷、重新整理、重新選取並完成到固定目的地。
- [x] 依工程測試規範保存本票 red-before-green、精準測試與相關回歸測試證據。

## Comments

- 2026-12-09 red：`uv run --project backend pytest backend/tests/test_upload_jobs.py -q -x` 首次執行在冪等重送與 offset 分類失敗（`upload_job_state`、`upload_chunk_conflict` 與預期不符），證明斷言確實在檢查狀態機而不是只走 happy path。
- 2026-12-09 green：`uv run --project backend pytest backend/tests/test_upload_jobs.py -q` → 10 passed。涵蓋建立契約、停用／不存在目的地、冪等區塊、錯誤 offset、衝突內容、重新選檔大小與指紋、完成、重複完成、同檔新素材、取消、關閉專案清理、跨專案工作隔離、所有端點 401、metadata 失敗回滾。
- 2026-12-09 green：`pnpm --filter uavshield-frontend vitest run src/pages/ExternalUploadPage.test.tsx` → 5 passed（建立工作、區塊完成、憑證失效、批次單檔失敗、重新整理後重新選檔續傳）。
- 2026-12-09 e2e：`pnpm --filter uavshield-frontend build` 後 `$env:PLAYWRIGHT_PORT=8124; npx playwright test e2e/upload-ingress.spec.ts` → 2 passed。第二條測試以真實 ingress 建立工作、只送前 5 bytes、重新載入頁面、重新選取原檔，從 offset 5 續傳並以原始位元組完成素材。
- 2026-12-09 型別與靜態檢查：`pnpm --filter uavshield-frontend typecheck` 通過；`uv run --project backend pyright --project backend` 0 errors；`uv run --project backend ruff check backend` 與 `ruff format --check backend` 通過。
- 實作：`upload_ingress/jobs.py` 保存專案層工作與暫存檔；`PUT /upload/api/uploads/{id}/chunks?offset=` 以工作鎖追加，重疊區塊先比對已確認位元組；`InspectionWorkService.commit_staged_upload` 只搬移一次檔案並在專案鎖內完成分類與 metadata 原子登錄；舊 `/upload/api/materials` 保持可用。
