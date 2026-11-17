# 01 — 打通單一檢測對象作業的正式讀寫

**What to build:** 讓檢測人員開啟正式專案後，能依專案綁定規範與目前檢測範圍看到章節、測項及合法檢測對象，載入並保存一份最小檢測對象作業；重新開啟專案後仍能讀回相同資料。這張票建立後續功能共用的正式檢測作業領域邊界，不沿用 Prototype 的記憶體架構。

**Blocked by:** None — can start immediately.

**Status:** resolved

- [x] 專案建立或第一次載入檢測作業時，依規範適用對象準備合法的 UAV、GCS 或 UAV＋GCS 作業資料，不建立規範未允許的對象。
- [x] 後端提供工作區摘要與單一檢測對象作業的正式讀取及保存契約，前端型別由 OpenAPI 產生。
- [x] 檢測作業資料寫入專案設定並採原子寫入；寫入失敗不留下部分更新或損壞 JSON。
- [x] 前端提供正式檢測作業入口，可依章節及測項載入一份作業並修改一個最小可見欄位，以證明完整讀寫路徑成立。
- [x] 重新開啟同一專案後，可讀回先前保存的作業內容與穩定識別碼。
- [x] 專案資料中的測項、作業及後續子實體 ID 由後端產生或取自規範穩定 ID，不依顯示名稱辨認。
- [x] 現有因開發測試而鎖定的測試規範可做一次性資料重設，但產品介面與 API 不新增通用解除鎖定能力。
- [x] 後端整合測試使用暫存專案資料夾驗證建立、保存、重開與原子失敗；前端測試驗證正式 API 邊界與使用者可見結果。
- [x] 正式模組不匯入 Prototype 元件、假資料或狀態模型。

## Answer

**實作內容**

- 後端新增深層「檢測作業」領域模組 `backend/src/uavshield/inspection_work/`：`models.py`（工作區摘要與單一作業契約、`project.json` 的 `inspection_work` 資料模型）、`service.py`（合法作業準備、穩定 ID 產生、revision 驗證、原子寫入與錯誤定義）、`router.py`（只做 HTTP 輸入輸出與錯誤轉譯），並在 `backend/src/uavshield/main.py` 掛載。
- API 契約：`GET /api/inspection-work/workspace`（依目前範圍回傳章節／測項導覽、適用對象、目前方式與各作業精簡狀態）、`GET /api/inspection-work/work` 與 `PUT /api/inspection-work/work`（保存攜帶 `expected_revision`）。前端型別由 `pnpm api:types` 產生至 `frontend/src/api/generated.ts`。
- 作業準備：第一次載入工作區或作業時，依規範適用對象與專案範圍建立合法作業（單一對象只建該份；雙對象預設 `separate` 方式建立 UAV、GCS），不建立規範未允許的對象、不刪除既有資料；`work_id` 由後端產生，章節／測項 ID 取自規範穩定 ID。
- 持久化：`backend/src/uavshield/projects/models.py` 的 `ProjectDocument` 新增 `inspection_work` 區段（既有專案檔案缺此鍵時以空預設值相容，不需遷移），寫入沿用 `storage.write_json` 原子替換；寫入失敗回傳 500，`project.json` 位元組不變且不留暫存檔。為供領域模組重用，`projects/service.py` 的路徑解析與文件載入改為公開函式 `resolve_project_path`、`load_project_document`（行為不變）。
- 前端正式入口：`frontend/src/pages/ProjectInspectionWorkTab.tsx` 掛為專案工作區第三個頁籤「檢測作業」（`frontend/src/pages/ProjectWorkspacePage.tsx`），依章節分組列出測項與目前啟用作業狀態，點擊測項列載入單一作業，於「作業備註」欄位修改並在失焦時保存，顯示未儲存／儲存中／已儲存／儲存失敗與衝突原因；API 邊界在 `frontend/src/api/inspectionWork.ts`，所有文字經 `frontend/src/i18n/zh-TW.ts` 的 `inspectionWork` 與 `errors.inspectionWork`。
- 未新增任何規範解除鎖定介面或 API；本工作樹沒有 `backend/shared-data`（gitignored），E2E 資料夾每次由 `frontend/e2e/reset-data.mjs` 重設，故本次不需執行一次性資料重設。
- 正式模組未匯入 `prototypes/` 的任何元件、假資料或狀態模型。

**驗證命令與結果**

- `uv run --project backend pytest backend` → 318 passed。
- `uv run --project backend pytest backend/tests/test_inspection_work.py` → 7 passed（涵蓋範圍內作業準備與合法性、保存後重開讀回相同 `work_id`／note／revision、過期 revision 回 409、未知測項與非法對象回 404、超長備註回 422、寫入失敗保留原檔、OpenAPI 端點存在）。
- `pnpm --filter uavshield-frontend exec vitest run src/pages/ProjectInspectionWorkTab.test.tsx src/pages/ProjectWorkspacePage.test.tsx src/pages/ProjectWorkspaceLiveCatalog.test.tsx` → 3 檔 21 passed（依 `docs/engineering/testing.md` 逐檔執行受影響測試）。
- `pnpm typecheck` → 通過（pyright 0 errors、tsc 無錯誤）。
- `pnpm lint` → 後端 `ruff check` 與 `ruff format --check`（64 files）、前端 `eslint` 全過；`prettier --check .` 於本機因既有 CRLF 基線回報 85 檔（含完全未修改的 `index.html`、`.prettierrc.json` 等），本次新增檔案 `inspectionWork.ts`、`ProjectInspectionWorkTab.tsx`、`ProjectInspectionWorkTab.test.tsx` 個別檢查通過，`zh-TW.ts` 與 `ProjectWorkspacePage.tsx` 以 prettier 重算後與現況差異僅剩行尾，非本次新增行。
- `pnpm api:types:check` → exit 0（產生型別與已提交 `generated.ts` 一致）。
- `pnpm test:e2e` → `pnpm build`（含 tsc）成功，Playwright 30 passed。
- `pnpm --filter uavshield-frontend test`（整包）→ 24 failed，全為既有 5 秒逾時 flake（含 RocDatePicker、StandardsPage 等未接觸檔案），依 `docs/engineering/testing.md` 以逐檔結果作為驗收。
- `git merge integration/inspection-workbench` → Already up to date（整合分支仍為 8d95850）。
