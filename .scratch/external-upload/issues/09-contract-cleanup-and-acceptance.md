# 09: 收斂舊上傳契約並完成全流程驗收

**What to build:** 所有產品入口都使用新的專案層可恢復上傳模型，舊整檔與元件生命週期路徑被安全移除；以真實前後端、多個瀏覽器工作階段與手機版面完成全流程驗證，並提供只能由使用者執行的 iPhone Safari 實機驗收清單。

**Blocked by:** 05: 強化大型檔案、磁碟失敗與背景處理; 06: 保留模式切換前的上傳目的地; 07: 建立桌面全域上傳中心; 08: 加入完成檢測的上傳保護.

**Status:** resolved

- [x] 確認本機、外部、素材列、上傳中心及完成檢測都不再呼叫舊整檔上傳契約或依賴頁面元件生命週期。
- [x] 移除不再使用的舊端點、事件、狀態與相容分支，不留下兩套可被產品入口選用的上傳行為。
- [x] 改寫或移除斷言重開專案必須換 token、切換工作必須中止本機上傳的舊測試，保留其他既有安全與素材回歸保護。
- [x] Playwright 使用已建置前端、真實主要 FastAPI、真實受限 ingress 與至少兩個 BrowserContext 驗證完整流程。
- [x] 完整流程涵蓋固定網址、使用者選擇網段、外部與本機同時上傳、跨測項持續、重新整理後重新選檔續傳，以及分開／一起檢測切換。
- [x] 完整流程涵蓋全域上傳中心、暫停／繼續、遠端取消、停用目的地、完成檢測警告、暫停接收、批次取消及原子完成。
- [x] 桌面瀏覽器以同機一般與無痕視窗完成一次可重複的驗收流程，證明 `127.0.0.1` 測試路徑可用。
- [x] Android Chrome 僅以 Playwright 裝置模擬驗證響應式版面與互動，報告中不得宣稱完成真實 Android 實機驗收。
- [x] 規格、領域用語、ADR、使用說明與實際行為一致，不再保留和新 token 生命週期或上傳目的地規則衝突的文字。
- [x] 執行完整後端、前端元件及 E2E 回歸套件，記錄命令、結果與任何未執行項目的原因。
- [x] 建立 iPhone Safari 實機驗收步驟，涵蓋相機、相簿多選、一般檔案、待機／喚醒、切換 App、重新整理、Wi-Fi 中斷及續傳。
- [ ] 使用者以實際 iPhone Safari 完成上述實機驗收；此項只能由實際操作裝置的人勾選，代理不得以自動化測試代勾。
- [x] 依工程測試規範保存本票 red-before-green、精準測試與完整回歸測試證據。

**Remaining manual item:** 第 12 項（實際 iPhone Safari 實機驗收）只能由持有實體裝置的操作者依 `.scratch/external-upload/iphone-safari-acceptance.md` 勾選。代理已建立清單且所有實機項目保持未勾選，不得以 Playwright 或 Android 模擬代勾。

## Comments

### 2026-12-10 收斂與驗收實作

**舊契約移除**

- 外部 ingress 移除 `POST /upload/api/materials` 與 `UploadIngressService.upload`；`MaterialUploadedEvent`、`UploadEventInbox`、`ProjectUploadEvent`、`ProjectUploadEventsResponse` 與 `GET /api/projects/upload-events` 一併刪除。上傳中心輪詢已完全取代事件佇列。
- 本機移除 `POST /api/inspection-work/materials/upload`、`InspectionWorkService.upload_material` 與前端 `uploadInspectionMaterial` XHR。貼上截圖改用同一組可恢復工作 API。
- 移除素材舊 `stage`／`write_stream`／`promote` 與 `.pending` 分支；分塊暫存只保留 `.upload-jobs`。
- 移除 `UploadRealtime` 元件與前端事件 API；外部批次改由全域上傳中心輪詢呈現。
- 完成檢測與新工作建立現在都經同一道完成閘門；已完成作業拒絕新工作，避免舊相容路徑繞過鎖定。

**Red-before-green 證據**

- 後端新增 `test_legacy_whole_file_and_event_contracts_are_removed` 後先執行
  `uv run --project backend pytest backend/tests/test_upload_ingress.py -q -k legacy_whole_file`：
  `AssertionError: assert '/upload/api/materials' not in {...}`，1 failed；證明舊契約仍存在。修正後同檔 29 passed。
- 前端先把 `ProjectInspectionWorkFigures.test.tsx` 的貼上測試改為期待 `/api/inspection-work/material-uploads` 工作流程，未改產品程式前執行
  `npx vitest run --no-file-parallelism src/pages/ProjectInspectionWorkFigures.test.tsx -t "貼上截圖"`：
  `AssertionError: expected false to be true`（找不到 `/figure-usage`），1 failed；證明仍走舊 XHR。修正後該檔 17 passed。
- 改寫既有「重開專案換 token／切換工作中止 XHR」斷言：`test_repeated_open_of_the_same_project_keeps_the_session_token`、`test_changing_the_displayed_address_does_not_change_the_token`、`project-inspection-work-local-upload.spec.ts` 與本機佇列元件測試保留固定 token 與跨作業續傳保護。

**精準測試**

- `uv run --project backend pytest backend/tests/test_upload_ingress.py -q`：29 passed。
- `uv run --project backend pytest backend/tests/test_inspection_work_materials.py backend/tests/test_inspection_work_file_room_sync.py backend/tests/test_inspection_work_scenario_lifecycle.py backend/tests/test_upload_mode_switch.py backend/tests/test_local_material_uploads.py backend/tests/test_upload_jobs.py backend/tests/test_upload_resilience.py backend/tests/test_completion_upload_guard.py -q`：全數 passed。
- `npx vitest run --no-file-parallelism src/pages/ProjectInspectionWorkFigures.test.tsx src/pages/ExternalUploadPage.test.tsx src/pages/ProjectUploadCenter.test.tsx src/pages/ProjectUploadCenterLocal.test.tsx src/pages/ProjectInspectionWorkLocalUploads.test.tsx src/pages/ProjectInspectionWorkMaterials.test.tsx src/pages/ProjectWorkspacePage.test.tsx src/components/ExternalUploadQr.test.tsx`：8 files、104 tests passed。

**完整回歸**

- `uv run --project backend pytest backend -q`：698 collected，全數 passed。
- `pnpm --filter uavshield-frontend test:ci`：74 files、856 tests passed（`vitest run --no-file-parallelism`，約 31 分鐘）。
- `npx playwright test`（`PLAYWRIGHT_PORT=8151`，已建置 dist、真實主要 FastAPI、真實受限 ingress）：82 tests，78 passed、4 failed。4 個失敗為既有共享資料順序相依：`project-atomic-save` 的 seedCatalog PUT 非 2xx、`project-creation` 找不到剛建立的規範選項、`project-inspection-work-fields` 建立專案缺必填欄位、`standard-metadata-binding` 文號文字命中兩列。將這 4 個 spec 單獨重跑（同一 port、重新 reset data）：13 tests passed，證明失敗來自全套共享 `e2e-shared-data` 的既有清理與資料累積，不是本票新流程。本票新增的 `external-upload-full-flow.spec.ts` 單獨執行 2 passed。
- `pnpm lint`：backend ruff check／format 與 frontend eslint／prettier 全數通過。
- `pnpm typecheck`：pyright 0 errors、tsc 0 errors。
- `pnpm api:types:check`：重新產生 `frontend/src/api/generated.ts` 後，於提交後執行確認無差異。

**E2E 全流程覆蓋**

`frontend/e2e/external-upload-full-flow.spec.ts` 使用一般與無痕兩個 BrowserContext，固定 `127.0.0.1` 上傳網址，涵蓋網段選擇、固定 token、外部與本機同時上傳、跨測項持續、上傳中心暫停／繼續、重新整理後重新選檔續傳、分開／一起切換後完成到原目的地、停用目的地標示、遠端取消、完成檢測警告、暫停接收、批次取消與完成鎖定。Android Chrome 僅用 Playwright `Pixel 7` 裝置模擬驗證版面與選檔入口；測試名稱與本票均明確標示這不是真實 Android 實機驗收。

**未完成項目**

- 實際 iPhone Safari 實機驗收未執行，保持未勾選；步驟見 `.scratch/external-upload/iphone-safari-acceptance.md`。

### 2026-12-10 code review follow-up

**紅燈與修正**

1. `upload_ingress/jobs.py` 的 PAUSED 仍可寫入
   - 紅燈：`test_a_paused_job_refuses_chunks_until_it_is_resumed` 在暫停後送區塊得到
     `{"status":"ready","confirmed_offset":10}`，`assert 200 == 409`。
   - 修正：新增 `WRITABLE_STATUSES`（pending／uploading／ready／failed），PAUSED 不再接受新位元組。
   - 綠燈：同測試 409 `upload_job_state`、offset 維持 5；`resume` 後可續傳到 ready。
2. 本機批次取消未同步 store
   - 紅燈：以原 `materialUploads.ts` 執行新測試時，`cancelUploadJobs`／`markCancelled` 不存在，測試檔編譯失敗。
   - 修正：`cancelUploadJobs` 統一送出後端取消，成功後以 `store.markCancelled` 停止該檔的區塊迴圈；`ProjectInspectionWorkTab.confirmCancelUploads` 改走此流程。
   - 綠燈：`materialUploads.test.ts` 批次取消後 phase 為 cancelled，放行中的區塊不再完成。
3. 本機工作缺少重新選檔入口
   - 紅燈：後端 `POST .../material-uploads/{id}/reselect` 回 404；前端中心列找不到「重新選取 續傳.bin 的原檔」。
   - 修正：本機 API 新增 reselect 端點並重用 `verify_reselected`；中心列提供 file input，`store.reselect` 驗證後由 `confirmed_offset` 續傳。
   - 綠燈：後端錯誤指紋／大小回 409 `upload_file_mismatch`，正確原檔回 200 並續傳；前端 `chunkOffsets` 為 `[2, 4]`、未重新建立工作。
4. 照片 `derived_status` 不刷新
   - 紅燈：新增測試在只有 processing 的靜態列表下等待，找不到「處理中」消失的狀態（1 failed）。
   - 修正：素材查詢含 processing 衍生狀態時，以 1.5 秒輪詢失效查詢，直到全部完成。
   - 綠燈：第二次列表回 ready 後「處理中」消失。
5. 取消確認 Modal 的錯誤顯示位置
   - 紅燈：取消命令失敗後，Modal 內找不到「這筆上傳工作目前的狀態不允許這個操作」。
   - 修正：取消流程改為 rethrow，`cancelFailure` 在 Modal 內以 Alert 呈現；一般載入／清除錯誤仍留在中心列表。
   - 綠燈：錯誤只在 dialog 內出現，Popover 內沒有同一段文字。
6. 無 Provider 時建立第二份 store
   - 紅燈：兩個面板的計數為「甲:1／乙:0」，證明各自持有佇列。
   - 修正：fallback store 依專案路徑快取為單一實例；Provider 仍是專案頁的正常路徑。測試 setup 以動態載入清除 fallback，避免跨測試殘留。
   - 綠燈：加入一筆後兩個面板都顯示 `1`，且只有一次建立請求。
7. 本機佇列缺少重試上限與離線暫停
   - 紅燈：以原 `materialUploads.ts` 執行新測試，缺少 `MATERIAL_UPLOAD_RETRY_LIMIT` 等匯出而失敗。
   - 修正：與外部頁一致的 5 次上限、`250ms × attempt` backoff；離線或頁面隱藏時等待，不消耗次數；磁碟寫入失敗視為不可重試。
   - 綠燈：暫時性 503 在同一 offset 嘗試 6 次後只讓該檔失敗；離線時沒有建立請求，恢復 online 後從 0 開始完成。
8. 專案重開後孤兒 `.part`
   - 紅燈：`test_open_removes_orphaned_staging_when_no_job_is_alive` 開啟後 orphan 仍存在。
   - 修正：開啟專案成功後呼叫 `UploadJobRegistry.discard_orphaned_staging`；同專案仍有未完成工作時不清除。
   - 綠燈：孤兒被移除；live job 的 `.part` 與內容保留。
9. ADR-0035 舊位址與 token 描述
   - 修正：綁定位址段落改為回環＋所有啟用中私人 IPv4、排除公開與 link-local、單一位址失敗不影響其他位址，並標明由 ADR-0038 延伸；不再描述「退回 127.0.0.1 的單一位址」。
10. `UNFINISHED_STATUSES`／`FINISHED_STATUSES` 語意
    - 修正：改為 `EXPIRABLE_STATUSES`、`CLEARABLE_STATUSES`，另以 `RESELECTABLE_STATUSES`／`WRITABLE_STATUSES` 表達可重新驗證與可寫入；blocking、clear、expiry 集合內容不變。
    - 綠燈：`test_upload_jobs.py`、`test_upload_resilience.py`、`test_completion_upload_guard.py` 全數通過。
11. `UploadJob.project_id` 只寫不讀
    - 修正：移除欄位與 `create` 參數；外部 ingress 不再傳入 session project id。
    - 綠燈：pyright 0 errors、全套後端測試通過。
12. `inspection-workspace.md` 模組責任
    - 修正：補上 `MaterialUploadsContext/Provider`、`uploadCenterBus`、`InspectionUploadWarningContent`、`ProjectUploadCenter`、`uploadProgress` 的責任與「待重新選檔」入口、衍生狀態輪詢不變量。
13. 重複 helper
    - 修正：`upload_job_response` 集中於 `upload_ingress/models.py`；`require_project_path` 集中於 `projects/service.py`；前端 `uploadPercent` 供本機佇列、中心與外部頁共用。
    - 綠燈：受影響後端與前端測試全數通過，無循環依賴。
14. dev upload 頁殼硬編碼中文標題
    - 修正：頁殼標題改為中性的 `UAVShield Upload`；實際可見標題仍由前端既有 i18n 提供，後端未新增 i18n 機制。

**精準測試**

- `uv run --project backend pytest backend/tests/test_local_material_uploads.py backend/tests/test_upload_jobs.py backend/tests/test_upload_staging_cleanup.py -q`：22 passed。
- `uv run --project backend pytest backend -q`：全數 passed（含新增 4 項）。
- `npx vitest run --no-file-parallelism src/pages/materialUploads.test.ts src/pages/MaterialUploadsContext.test.tsx src/pages/ProjectUploadCenter.test.tsx src/pages/ProjectUploadCenterLocal.test.tsx src/pages/ProjectInspectionWorkMaterials.test.tsx src/pages/ProjectInspectionWorkLocalUploads.test.tsx src/pages/ProjectInspectionWorkCanvasToolbar.test.tsx src/pages/ExternalUploadPage.test.tsx`：8 files、100 passed。
- `$env:PLAYWRIGHT_PORT=8161; npx playwright test e2e/external-upload-full-flow.spec.ts e2e/project-upload-center.spec.ts`：3 passed（涵蓋固定網址、暫停／繼續、重新整理後重新選檔續傳、遠端取消與中心紀錄）。

**靜態檢查**

- `pnpm lint`：backend ruff check／format、frontend eslint／prettier 全數通過。
- `pnpm typecheck`：pyright 0 errors、tsc 0 errors。
- `pnpm api:types`：新增本機 reselect 端點後重新產生 `generated.ts`；`api:types:check` 於提交後無差異。

**未執行與環境註記**

- 一次完整後端測試出現 `test_content_caching.py::test_replacing_the_original_changes_the_version_and_revalidates_the_thumbnail` 的縮圖位元比較失敗；單獨重跑該測試通過，且本次未修改圖片管線，判定為既有的順序／環境浮動。其後完整後端測試全數通過。
- `test_threaded_listener_keeps_working_addresses_when_one_bind_fails` 曾因 Windows 隨機埠被系統排除（WinError 10013）失敗；重跑完整套件時通過，與本次修改無關。
- 未重跑 iPhone Safari 實機驗收。

## 2026-12-10 驗收後回饋修正

- 重新偵測網路：`POST /api/projects/upload-session/refresh` 重新列舉介面並重綁 listener，token 不變；QR 對話框新增「重新偵測網路」。測試：`test_refresh_rebinds_addresses_without_rotating_the_token`、`ExternalUploadQr.test.tsx`。
- 已停用素材先改為預設收合，之後依使用者回饋完全移除素材列的停用素材清單與入口；後端查詢／複製能力保留但沒有 UI。
- 外部上傳頁每 3 秒重讀目的地；檢測方式變更時顯示提示並更新下一批可選作業，已入列工作不受影響。
- 上傳中心首次看到 `completed` 且有 `material_id` 的工作時，主動失效素材查詢，完成後不必切換測項即可看到新素材。
- 上傳中心列表加上最大高度、`content-visibility`，進度條改為輕量 div，降低大量列時的滾動負擔。
- 外部上傳佇列改為「進行中／需要處理／已完成」頁簽，一次只顯示一個分類，並限制列表高度。
- 測試：`ExternalUploadQr.test.tsx` 7 passed、`ExternalUploadPage.test.tsx` 12 passed、`ProjectInspectionWorkMaterials.test.tsx` 與 `ProjectUploadCenter.test.tsx` 54 passed；後端 refresh 與上傳相關測試 17 passed；typecheck、ruff、pyright 通過。

