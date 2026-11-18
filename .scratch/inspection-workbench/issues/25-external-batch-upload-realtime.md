# 25 — 完成外部批次上傳與電腦端即時更新

**What to build:** 讓其他設備在同一專案上傳頁切換目的測項與檢測對象，批次上傳大量照片或檔案並處理部分失敗；電腦端不需重整即可取得素材及適當提示。

**Blocked by:** 24 — 建立受限 QR Code 外部上傳入口

**Status:** resolved

- [x] 外部頁可選擇目前專案的測項與啟用檢測對象作為目的地，一次上傳完成後可切換目的地繼續使用同一工作階段。
- [x] 使用者不需選照片區或檔案室，後端依內容驗證結果分類。
- [x] 可一次選取多個或大型檔案，以受控佇列顯示逐檔進度與成功、失敗狀態。
- [x] 批次採部分成功，失敗項目顯示原因並可完整重試，不支援斷點續傳。
- [x] 外部上傳成功後，主要 loopback API 向電腦端提供必要事件，前端使正確素材查詢失效並載入新素材。
- [x] 檢測人員停留在目的素材區時，新素材即時出現並初始為未使用。
- [x] 未停留在目的素材區時，只顯示一次包含測項、檢測對象及收到數量的提示，不自動切換畫面。
- [x] 系統不建立或累積未讀數量標記；稍後進入素材區時按一般素材顯示。
- [x] 外部頁不因批次功能增加任何既有素材讀取、下載或管理能力。
- [x] 關閉專案時進行中的上傳依安全方式終止，未完成暫存清除且不能登記為成功。
- [x] 端到端測試驗證目的地切換、混合格式、部分成功、即時更新、一次提示及工作階段失效。

## Answer

**已實作（分支 `ticket-25`，基於 integration tip `fe964a4` 合併後）**

1. 主要 loopback API 的上傳事件流（電腦端唯一的外部上傳資訊來源）
   - `backend/src/uavshield/upload_ingress/events.py`：`UploadEventInbox` 增加程序記憶體事件緩衝與單調遞增序號，提供 `cursor()` 與 `since(project_path, after)`；未帶 `after` 只回目前 cursor 作為基準，不重播歷史事件。
   - `backend/src/uavshield/projects/router.py`：新增 `GET /api/projects/upload-events?path=&after=`，回 `ProjectUploadEventsResponse { cursor, events[] }`（`seq`、`test_item_id`、`test_item_name`、`target`、`material_id`、`kind`），契約模型在 `upload_ingress/models.py`，由 `main.py` 傳入 inbox。
   - `upload_ingress/service.py`：事件加入目的地測項名稱（`_test_item_name`），提示可直接顯示測項。
2. 關閉專案時中止進行中的上傳（安全終止）
   - `upload_ingress/sessions.py` 新增 `UploadSessionRegistry.is_active(session)`；`inspection_work/service.py` 的 `upload_material` 接受選擇性 `commit_gate`，在串流寫入完成後、分類與提交前執行；ingress 傳入 gate，工作階段被撤銷時拋 `InvalidUploadSessionError` → 路由回 401，`finally` 清除 `.pending` 暫存，不登記素材。
3. 電腦端即時更新與一次性提示（前端）
   - `frontend/src/components/UploadRealtime.tsx`：掛在專案工作區，以 `GET /api/projects/upload-events` 每 1.5 秒輪詢（只經主要 loopback API，ingress 不推播）。每個事件 `invalidateQueries(["inspection-materials", path, test_item_id, target])`；當使用者不在該「測項＋對象」素材區時，以單一 `role="status"` 提示顯示「測項・對象・數量」，提示互斥取代、8 秒自動消失且可手動關閉，不建立任何未讀標記。
   - `ProjectWorkspacePage.tsx` / `ProjectInspectionWorkTab.tsx`：`onSelectionChange` 改回傳 `(testItemId, target)`，用來判定是否停留在目的素材區。
   - `frontend/src/api/projects.ts`：`fetchProjectUploadEvents(path, after?)`。
4. 外部頁批次上傳（部分成功佇列）
   - `frontend/src/pages/ExternalUploadPage.tsx`：多檔選取、受控佇列（並行 2）、逐檔等待／上傳中進度／成功／失敗原因、單檔重試與「重試全部失敗項目」、批次摘要「成功 X 個、失敗 Y 個」；每個佇列項目保存目的地快照，切換測項／對象後以同一工作階段繼續上傳，前一批結果保留。
   - `frontend/src/api/uploadIngress.ts`：改以 XHR 上傳（大型檔可報進度），工作階段 token 走 `X-Upload-Token` 標頭。
   - i18n：`zh-TW.ts` 新增 `externalUpload.*`（佇列、進度、失敗、重試、摘要）與 `uploadRealtime.*`（提示、關閉）字串，無硬編碼顯示文字。
5. 測試
   - `backend/tests/test_upload_ingress.py`：新增事件流游標／專案範圍／基準不重播、關閉專案中止進行中上傳（401、無暫存殘留、素材清單為空）、OpenAPI 契約（`/api/projects/upload-events` 參數與 schema）斷言。
   - `frontend/src/components/UploadRealtime.test.tsx`：不在目的素材區顯示一次提示並使正確查詢失效、停留時不提示只失效、提示可關閉且不同目的地各自成列。
   - `frontend/src/pages/ExternalUploadPage.test.tsx`：單檔成功、批次部分成功（進度、失敗原因、重試）、切換目的地同工作階段續傳。
   - `frontend/e2e/external-batch-upload.spec.ts`：雙 client tracer，涵蓋 QR 工作階段、混合格式批次部分成功與重試、提示只出現一次且含測項＋對象＋數量、切換目的地、停留素材區即時出現「未使用」新素材且無提示、關閉專案後連結失效。

**驗證（實際執行與結果）**

- `uv run --project backend pytest backend` → 461 passed（合併後整合分支全綠）；`backend/tests/test_upload_ingress.py` 逐檔 24 passed。
- `pnpm typecheck` → pyright 0 errors、`tsc --noEmit` 無錯誤。
- `pnpm lint:backend`（ruff check + format --check）→ 通過；`pnpm --filter uavshield-frontend lint`（eslint）→ 通過。
- `pnpm api:types:check` → 通過（產生的 `generated.ts` 與實際 OpenAPI 一致，含新端點）。
- Vitest 逐檔（合併後）：`UploadRealtime`＋`ExternalUploadPage`＋`ProjectWorkspacePage`＋`ProjectWorkspaceUploadClose` 21 passed；`ProjectInspectionWorkTab`＋`ProjectInspectionWorkDecision`＋`ProjectInspectionWorkScenarioLifecycle`＋`ProjectInspectionWorkTabNavigation` 33 passed；`ProjectWorkspaceNavigation`＋`ProjectInspectionWorkMaterials`＋`ProjectInspectionWorkMode`＋`ProjectInspectionWorkCanvas` 42 passed。
- 整包 `vitest run` 在本機仍分散式 5 秒逾時（已知環境浮動，`.scratch/test-infra-flake/issues/01`，乾淨樹同樣失敗）；依 `docs/engineering/testing.md` 以逐檔為驗收，且失敗檔逐檔單跑全綠。
- Playwright：`playwright test e2e/external-batch-upload.spec.ts e2e/upload-ingress.spec.ts` → 2 passed（13.2s／6.4s）。
- 格式：`prettier --check --end-of-line crlf <本次變更檔案>` 全部通過；整包 `format:check` 於本機因 `core.autocrlf=true` 簽出 CRLF 而對所有既有檔案發出警告（環境既有狀況，與本票變更無關，索引內內容為 LF）。
