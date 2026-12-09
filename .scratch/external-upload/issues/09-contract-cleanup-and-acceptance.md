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
