# 19 — 建立專案預設期間與作業期間覆寫

**What to build:** 讓檢測人員在專案資訊設定整體預設檢測期間，並於個別 UAV、GCS 或 UAV＋GCS 作業依實際情況覆寫，供完成驗證與後續報告資料使用。

**Blocked by:** 03 — 支援分開檢測與 UAV＋GCS 共同檢測；04 — 建立 revision 保護與統一自動儲存

**Status:** resolved

- [x] 專案資訊可保存一組預設檢測開始與結束日期時間，不把建立專案時間當作檢測期間。
- [x] 開始與結束使用日期時間選擇器，不提供自由文字輸入。
- [x] 每個欄位提供取得現在時間，採 Asia/Taipei 當下日期與小時並捨去分鐘、秒數。
- [x] 有效期間要求開始與結束同時存在，結束不得早於開始；同一小時及跨日均合法。
- [x] 每份檢測對象作業可選擇沿用專案預設或保存自己的開始與結束覆寫。
- [x] UAV 與 GCS 分開檢測時各自覆寫；共同檢測只保存一組共同期間。
- [x] 專案預設期間變更只影響仍沿用預設的作業，不覆蓋已有個別覆寫。
- [x] 作業完成驗證使用有效覆寫或目前專案預設；兩者皆缺值時形成缺漏，不自動代填。
- [x] 已完成作業的期間保持鎖定，須先重新開啟才能修改覆寫或受到預設值調整影響。
- [x] 重新開啟專案後，時區、整點精度、沿用狀態及覆寫值保持一致。

## Answer

**實作內容**

- 專案預設期間存於 `project.json` 的 `inspection_period`（`backend/src/uavshield/projects/models.py` 的 `ProjectDocument`），由專案資訊區段的既有「儲存專案」流程保存（`ProjectSaveRequest.inspection_period`、`ProjectOpenResponse.inspection_period`）；建立專案時不填入，不會把建立時間當作檢測期間。
- 期間正規化與驗證集中在 `backend/src/uavshield/projects/validation.py` 的 `validate_period()`：開始與結束必須同時存在或同時缺席，以既有 `normalize_datetime_hour` 統一轉為 Asia/Taipei 整點（捨去分鐘與秒、不進位），結束不得早於開始，只有日期沒有小時的輸入判為無效；同小時與跨日都合法。
- 每份檢測對象作業的 `InspectionWorkData.period` 保存自己的覆寫（`null` 表示沿用專案預設），`InspectionWorkService.save_work` 以 `model_fields_set` 區分「未提供（不變更）」與「明確 `null`（恢復沿用）」，驗證規則與預設期間相同。
- 期間解析放在 `backend/src/uavshield/inspection_work/period.py`：`effective_period()` 優先採用作業覆寫、否則採用專案預設，覆寫兩端皆空時回報缺漏；`InspectionWorkResponse` 回傳 `period` 與 `effective_period`，供畫面顯示與後續完成驗證（票 22）使用，兩者皆缺值時維持缺漏且不自動代填。
- 已完成作業鎖定：`save_work` 對已完成作業的期間變更回傳 409 `inspection_work_period_locked`；專案預設期間變更時 `freeze_completed_works()` 把仍沿用預設的已完成作業凍結為變更前的有效期間（舊預設值或明確空期間），只有未完成且沿用預設的作業會跟著新預設走，已有個別覆寫的作業一律不動。
- 前端 `frontend/src/period.ts` 提供整點進出轉換與共用驗證：`periodToPicker`／`pickerToPeriod` 以 Asia/Taipei 牆鐘時間與選擇器互轉、`taipeiNowHour` 取得台北目前整點（捨去分鐘秒數且不進位）、`periodEquals`、`defaultPeriodIssue`、`customPeriodIssue`。
- `frontend/src/components/PeriodFields.tsx` 是共用的兩個日期時間選擇器，各欄附「取得台北目前整點」按鈕且選擇器只提供整點；專案預設期間由 `frontend/src/pages/ProjectInspectionPeriod.tsx` 掛在專案資訊區段、隨「儲存專案」送出 `inspection_period`，送出前以 `defaultPeriodIssue` 擋下只填一邊或結束早於開始。
- 作業期間位於 `ProjectInspectionWorkTab` 的 WorkEditor：核取方塊切換自訂期間，沿用時顯示生效期間，自訂時顯示選擇器與「恢復使用專案預設期間」；期間草稿無效時停留本機並顯示行內錯誤、不送出，有效時併入同一份 autosave 快照（`WorkSnapshot.period`），已完成作業停用期間編輯且保存不帶 `period` 鍵。
- 所有使用者文字走 `frontend/src/i18n/zh-TW.ts` 的 `inspectionPeriod.*` 與 `errors.inspectionPeriod.*`；API 型別由 `pnpm api:types` 產生。

**驗證命令與結果**

- `uv run --project backend pytest backend/tests/test_inspection_period.py` → 10 passed（預設期間整點保存與重開專案、只填一邊／結束倒掛／只有日期被拒且不代填、同小時與跨日合法、沿用與覆寫與恢復預設、缺值維持缺漏、期間鍵省略時保留既有覆寫、已完成作業期間鎖定與凍結、分開與共同檢測各自期間、OpenAPI 欄位）。
- `uv run --project backend pytest backend` → 458 passed（含整合 `integration/inspection-workbench` 後的全部測試）。
- `uv run --project backend ruff check backend` → All checks passed；`uv run --project backend ruff format --check backend` → 97 files already formatted。
- `pnpm typecheck` → 通過（pyright 0 errors、tsc 無錯誤）。
- `pnpm --filter uavshield-frontend lint`（eslint）→ 通過。
- `pnpm api:types:check` → exit 0。
- 受影響測試依 `docs/engineering/testing.md` 逐檔執行，全數通過：`ProjectInspectionWorkTab` 14、`ProjectInspectionWorkMode` 6、`ProjectInspectionWorkTabNavigation` 6、`ProjectWorkspacePage` 12、`ProjectWorkspaceNavigation` 5、`ProjectWorkspaceLiveCatalog` 6、`ProjectWorkspacePhotos` 7、`ProjectWorkspaceDeclaration` 7、新增 `ProjectWorkspacePeriod` 4、新增 `ProjectInspectionWorkPeriod` 4；整合側相關檔案 `ProjectInspectionWorkCanvas` 15、`ProjectInspectionWorkScenarioLifecycle` 7、`ProjectInspectionWorkMaterials` 16、`ProjectToolsTab` 7、`ExternalUploadPage` 3、`ProjectWorkspaceUploadClose` 1、`ExternalUploadQr` 2。
- 本票新增與修改的檔案皆通過 `prettier --check`；整批 `pnpm --filter uavshield-frontend format:check` 仍因本機 `core.autocrlf=true` 使未接觸檔案的工作副本為 CRLF 而失敗，與票 01／03 記錄的既有基線差異相同，非本票變更造成。
- `pnpm test:e2e` 依指示略過：整合分支已有 Playwright 基線失敗，於獨立分支修正中。
- `git merge integration/inspection-workbench` → 已合併，8 個衝突檔皆保留兩側意圖：`next_status` 合併期間與結構／工具三種開始作業的內容來源，`save_work` 合併期間驗證與工具／結構快照，`WorkEditor` 合併期間草稿與結構快照（`scheduleSnapshot` 攜帶 `period`、已完成作業保存不帶 `period` 鍵），`_work_response` 同時回傳期間與畫布欄位，i18n 同時保留 `inspectionPeriod` 與 `projectTools`／`externalUpload`，`test_inspection_work.py` 的整筆作業斷言同時保留 `period` 與畫布／工具欄位，最後重新產生 `frontend/src/api/generated.ts`。
