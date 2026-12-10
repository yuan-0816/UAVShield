# 03: 完成外部行動裝置批次上傳

**What to build:** 外部上傳者可以在手機逐批選定檢測項目與目前允許的檢測對象作業，從相機、相簿或檔案選擇多個檔案，並在緊湊佇列中可靠地暫停、繼續、取消及自動重試，不會因切換下一批目的地而改變既有工作。

**Blocked by:** 02: 建立單檔可恢復上傳的垂直路徑.

**Status:** resolved

- [x] 外部頁顯示專案名稱，但不顯示本機路徑、token 或管理資訊。
- [x] 上傳者先選檢測項目；單一 UAV 或 GCS 時直接採用唯一作業，分開檢測時可選 UAV 或 GCS，一起檢測時只能採用 UAV＋GCS。
- [x] 每批檔案入列時固定目的地；上傳者切換選擇後只影響下一批。
- [x] 手機可從相機、相簿多選與一般檔案選擇器加入檔案。
- [x] 多檔佇列由系統自動控制並行度，使用者不需要設定技術參數。
- [x] 暫時性區塊錯誤自動重試最多五次；離線、手機待機及頁面仍存活時的暫停不消耗失敗次數，恢復後自動續傳。
- [x] 上傳者可暫停或繼續單檔與全部工作；暫停保留已確認進度，單檔失敗不阻止其他檔案繼續。
- [x] 取消操作要求確認並清除未提交內容；檢測人員遠端取消時，外部頁顯示明確原因且不直接自動重試。
- [x] 每列緊湊顯示原始檔名、固定目的地、狀態、百分比與進度條；長檔名單行省略且可查看完整內容。
- [x] 暫停、繼續及取消使用每列右上角圖示，不另占一列；手機觸控命中範圍約為 44px，並具有可存取名稱。
- [x] 重新整理後可看見整批未完成工作，重新選取對應原檔後各自從伺服器進度繼續。
- [x] Playwright 手機裝置模擬涵蓋響應式版面、批次目的地、長檔名、圖示操作、多檔重試與重新選檔續傳，但測試結果不得標示為真實手機實機驗收。
- [x] 依工程測試規範保存本票 red-before-green、精準測試與相關回歸測試證據。

## Comments

- 2026-12-09 red（後端目的地契約）：`uv run --project backend pytest "backend/tests/test_upload_ingress.py::test_destinations_list_only_in_scope_test_items_and_active_targets" "backend/tests/test_upload_ingress.py::test_ingress_offers_no_listing_or_download_of_existing_data" -q` → 1 failed，`set(body) == {"destinations"}` 缺少 `project_name`；另一個既有禁列出資料測試因票 02 新增工作端點而紅燈（允許清單未同步）。
- 2026-12-09 red（後端取消原因）：`uv run --project backend pytest "backend/tests/test_upload_jobs.py::test_cancel_can_carry_a_reason_for_the_external_page" "backend/tests/test_upload_jobs.py::test_cancel_discards_chunks_and_blocks_further_progress" -q` → 1 failed，取消回應沒有 `cancel_reason`（`KeyError: 'cancel_reason'`）。
- 2026-12-09 red（前端批次介面）：`pnpm --filter uavshield-frontend exec vitest run src/pages/ExternalUploadPage.test.tsx` → 9 failed、1 passed；失敗包含找不到「檢測項目」、單一作業仍顯示檢測對象選單，以及未完成工作沒有「重新整理後保留 50%」提示，證明測試確實鎖定新行為。
- 2026-12-09 green（後端精準）：`uv run --project backend pytest backend/tests/test_upload_ingress.py backend/tests/test_upload_jobs.py -q` → 42 passed。涵蓋目的地回應只帶專案名稱、不帶路徑或 token、既有目的地投影、取消原因與無原因相容、工作權限邊界。
- 2026-12-09 green（後端回歸）：`uv run --project backend pytest backend -q` → 全部通過（exit 0）。
- 2026-12-09 green（前端精準）：`pnpm --filter uavshield-frontend exec vitest run src/pages/ExternalUploadPage.test.tsx` → 10 passed。涵蓋專案名稱、單一作業自動採用、分開與一起檢測目的地、每批快照、三種來源的 accept/capture/multiple、長檔名 title、44px 圖示、暫停續傳、取消確認、遠端取消原因、暫時性重試五次上限、多檔互不阻塞與重新選檔續傳。
- 2026-12-09 green（前端相關回歸）：`pnpm --filter uavshield-frontend exec vitest run src/components/ExternalUploadQr.test.tsx src/components/UploadRealtime.test.tsx src/pages/ProjectWorkspaceUploadClose.test.tsx` → 3 files、10 tests passed。
- 2026-12-09 e2e：`$env:PLAYWRIGHT_PORT=8126; pnpm --filter uavshield-frontend exec playwright test e2e/external-batch-upload.spec.ts e2e/upload-ingress.spec.ts` → 3 passed。Playwright webServer 的 `e2e/ensure-dist.mjs` 在啟動前確認 `dist` 比 `src` 新，過舊時自動重建。external-batch-upload 以 `devices["Pixel 7"]` 的 Chromium 裝置模擬驗證 412px 版面無水平溢位、相機/相簿/一般檔案、目的地快照、長檔名 title、44px 圖示、暫停/繼續、取消確認、多檔重試、重新載入後重新選檔續傳與關閉專案失效。此結果僅為裝置模擬，不是真實手機實機驗收。
- 2026-12-09 靜態檢查：`pnpm --filter uavshield-frontend typecheck` 通過；受影響檔案 ESLint 與 Prettier check 通過；`uv run --project backend pyright --project backend` 0 errors；`ruff check backend` 與 `ruff format --check backend` 通過。
- 實作：`UploadDestinationsResponse` 增加 additive 的 `project_name`；`UploadJobResponse` 增加 `cancel_reason`，取消端點接受可省略的 `{reason}` 內容，舊呼叫不帶內容仍相容；既有 `/upload/api/materials` 與票 02 的工作協定未移除。
- 未執行：iPhone Safari 實機的相機、相簿、待機喚醒、切換 App、Wi-Fi 中斷與續傳驗收。本票不宣稱真實手機可靠性已通過，該項仍屬最終實機驗收。
