# 04 — 建立 revision 保護與統一自動儲存

**What to build:** 讓檢測作業的文字、離散值與結構變更依一致規則自動保存，清楚顯示保存狀態，並以 revision 防止慢回應或同時發生的素材事件覆蓋較新資料。

**Blocked by:** 01 — 打通單一檢測對象作業的正式讀寫

**Status:** resolved

- [x] 文字在失焦或按 Tab 後保存；離散值與完成後的結構操作立即排程保存。
- [x] 連續輸入或拖曳期間只更新前端狀態，操作完成後才保存一次最終值。
- [x] 畫面顯示未儲存、儲存中、已儲存及儲存失敗四種狀態。
- [x] 同一作業的保存請求按順序處理，較舊回應不能把較新本機內容標示為已保存或覆蓋。
- [x] 保存契約帶有預期 revision；後端拒絕過期 revision 並回傳可理解的衝突資訊。
- [x] 保存失敗時保留全部本機內容，顯示原因與重新儲存操作；後續編輯可繼續累積於未保存狀態。
- [x] 存在未儲存、儲存中或失敗內容時，切換測項、離開專案及重新載入會警告。
- [x] 單純開啟、空白初始化、結構複製或上傳未使用素材維持未開始；第一次成功保存實際檢測內容後轉為進行中。
- [x] 已進行中的作業不因刪除目前內容自動退回未開始。
- [x] 前端測試涵蓋快速連續保存、慢回應、失敗重試與離開阻擋；後端測試涵蓋 revision 衝突與原子寫入失敗。

## Answer

**建立了什麼**

- 統一自動儲存協調器 `frontend/src/autosave.ts` 的 `useAutosave`：以每個作業一個狀態機序列化保存請求（同一時刻最多一個請求在飛），飛行中排程的較舊快照合併成單一最新快照；以 editVersion 比對，慢回應只有在期間沒有更新本機編輯時才把狀態標為已儲存，否則接續送出下一個快照。保存失敗時把已送出快照放回待存佇列、保留本機內容並記錄錯誤，`retry()` 可重送，失敗後的後續編輯會合併並在失焦時自動重新排程。
- `frontend/src/pages/ProjectInspectionWorkTab.tsx`：`WorkEditor` 接上協調器。文字在 `onBlur`（含 Tab）排程保存，`onChange` 只更新本機狀態；四種保存狀態以 `Tag` 顯示（未儲存／儲存中／已儲存／儲存失敗），失敗時在同一範圍顯示 `Alert`（原因）與「重新儲存」按鈕。保存契約由協調器注入 `expected_revision`（初始取自讀取回應，每次成功保存後以回應 revision 更新）。保存成功後 `setQueryData` 更新作業快取並 invalidate 工作區投影，測項狀態即時從未開始轉為進行中。
- 離開阻擋：`WorkEditor` 以 `useUnsavedChanges(blocked)`（blocked = 未儲存、儲存中或失敗）接上既有 data router blocker 與 `beforeunload`；本頁籤內切換測項／檢測對象時，若 blocked 則先顯示與 `unsavedGuard` 同字串的確認 Modal（繼續編輯／放棄變更並離開）。
- 後端 `backend/src/uavshield/inspection_work/service.py`：`next_status` 實作狀態規則（`not_started` 首次保存非空白內容轉 `in_progress`；清除內容不退回；`completed` 不變）；`project_lock` 以每個專案一把 `threading.Lock` 序列化 workspace／read_work／save_work 的讀改寫，並發保存按順序處理，落後 revision 由既有 409 `inspection_work_revision_conflict`（含 expected／actual 參數與繁中訊息）拒絕。
- i18n：`frontend/src/i18n/zh-TW.ts` 只新增 `inspectionWork.retrySave`（重新儲存）一個鍵；切換警告複用既有 `unsavedGuard.*`。

**範圍註記**

- 正式作業畫面目前只有備註一個可編輯欄位；「離散值變更、結構操作、拖曳結束立即排程」的觸發點由協調器 `schedule()` 承接，待對應票（05 之後的結構與素材票）接上，規則本身已在本票驗證（失焦即排程、飛行中合併單次保存）。「結構複製」「上傳未使用素材」命令尚不存在（票 21／14），其維持未開始的要求由保存層規則保證：只有保存非空白內容才轉 `in_progress`。
- `pnpm lint:frontend` 的 `format:check` 在本工作樹對全部 88 個既有檔案皆報行尾差異（工作樹 CRLF、prettier 預設 LF），屬既有環境條件；本票改動的四個檔案以 `prettier --check --end-of-line crlf` 個別驗證通過。

**驗證命令與結果**

- `uv run --project backend pytest backend/tests/test_inspection_work.py` → 10 passed（含狀態轉換、並發序列化 + revision 衝突、原子寫入失敗、OpenAPI schema）。
- `uv run --project backend pytest backend` → 321 passed。
- `pnpm --filter uavshield-frontend exec vitest run src/pages/ProjectInspectionWorkTab.test.tsx src/components/NavigationGuard.test.tsx src/App.test.tsx` → 22 passed（10 個本票新增／既有：快速連續保存與慢回應、失敗重試、失敗後累積、切換測項警告、未儲存／儲存中／失敗三態離開與重新載入阻擋、保存成功後放行、狀態投影更新）。
- `pnpm typecheck` → pyright 0 errors、tsc 無錯誤。
- `pnpm lint:backend` → ruff check 與 format 全數通過；`pnpm --filter uavshield-frontend lint`（eslint）通過；本票檔案 `prettier --check --end-of-line crlf` 通過。
- `pnpm api:types:check` → 重新產生 `generated.ts` 後無 diff。
- `git merge integration/inspection-workbench` → Already up to date（整合分支仍在 740ccfd，已是本分支祖先）。
