# 12 — 建立全域工具、測項工具設定與專案快照

**What to build:** 讓維護者集中管理檢測工具與版本，將工具關聯到規範測項，並讓新專案依建立當下範圍取得穩定工具快照。

**Blocked by:** 01 — 打通單一檢測對象作業的正式讀寫

**Status:** resolved

- [ ] 首頁提供獨立檢測工具管理入口，不放入專案資訊設定。
- [ ] 每個全域工具具有後端產生且不可修改的來源 ID、名稱、啟停狀態及版本歷史。
- [ ] 工具名稱在啟用與停用資料共同檢查唯一；版本更新新增歷史，不覆寫舊版本。
- [ ] 停用工具不供新關聯與新專案選用，但既有規範提示與專案快照仍保留。
- [ ] 仍被任何規範測項引用的工具不能永久刪除，並列出引用位置。
- [ ] 規範測項編輯畫面提供適用檢測工具多選，關聯只保存來源工具 ID，不綁死版本。
- [ ] 從測項移除工具只解除關聯，不刪除全域工具或既有專案資料。
- [ ] 建立專案時，依綁定規範、所選章節及測項工具關聯，保存來源 ID、當下名稱與最新版本快照。
- [ ] 新增專案章節時只為新納入測項建立當下快照；既有測項快照不更新。
- [ ] 移除章節時保留快照及選擇狀態，重新加入後恢復原快照。
- [ ] 工具清單依整理後名稱不分英文字母大小寫升冪排序，不提供手動排序。
- [ ] 測試驗證全域版本更新不改寫既有專案，且重新開啟專案仍使用原快照。

## Answer

### 實作內容

- 新增全域「檢測工具」領域模組 `backend/src/uavshield/inspection_tools/`：
  - `models.py`：`InspectionTool`（後端產生、不可修改的 `tool_id`、名稱、啟停、版本歷史陣列）、`ToolReference`、專案快照 `ProjectTool`（來源 ID、專案內穩定 ID、名稱、版本、可用測項關聯）。
  - `repository.py`：`data_dir/inspection-tools/tools.json` 原子讀寫；名稱經整理（空白正規化）後在啟用與停用資料中共同唯一；版本更新以追加方式保留歷史，與最新版本相同時拒絕；清單依整理後名稱不分英文字母大小寫升冪排序，無手動排序。
  - `service.py`：刪除前掃描全部規範測項，仍有引用時拒絕並列出引用位置；`validate_draft_links` 在草稿儲存時拒絕未知來源 ID 與「新增」的停用工具關聯（既有關聯保留）；`snapshot_for_scope` 依所選章節與測項關聯計算專案快照，已存在的快照不改名稱版本、停用工具不進新快照。
  - `router.py`：`GET /api/tools`、`POST /api/tools`（201）、`PUT /api/tools/{tool_id}`（名稱必填、版本可選並追加歷史）、`POST /api/tools/{tool_id}/activate|deactivate`、`DELETE /api/tools/{tool_id}`（204；被引用時 409 並附引用 issues）。
- 規範測項只保存來源工具 ID：
  - `standards/models.py` `TestItem.tool_source_ids`；`standards/draft.py` 去重；`standards/repository.py` 提供 `set_draft_validator` 注入點，`standards/router.py` 將 `DraftFieldError` 轉譯為 422 並帶欄位路徑。
  - `main.py` 組裝 `InspectionToolsService` 並注入草稿驗證器；被引用的工具永久刪除被阻擋，因此引用 ID 恆可解析。
- 專案快照：
  - `projects/models.py`：`ProjectDocument.tools`（含來源 ID 與專案工具 ID 的唯一性驗證，損壞資料視為 `ProjectCorruptError`）與 `ProjectOpenResponse.tools`。
  - `projects/service.py`：`ProjectService` 注入工具服務；建立專案時以所選章節計算快照寫入 `project.json`；`save_project` 章節範圍變更時只為新納入測項補快照，既有快照與其 `test_item_ids` 不更新、不刪除，重新加入章節不依全域最新版本重建；快照計算失敗轉為 `ProjectWriteError`，仍由同一原子寫入提交。
- 前端：
  - 首頁獨立入口：`frontend/src/workspaces.ts` 追加 `/inspection-tools`、`frontend/src/routes.tsx` 追加路由。
  - `frontend/src/pages/InspectionToolsPage.tsx`：清單（後端排序）、新增表單、更新版本 Modal、啟用／停用、刪除（Popconfirm）；欄位錯誤以 `data-field-path` 就地顯示，刪除被引用時列出引用位置。
  - `frontend/src/pages/StandardEditorPanels.tsx` 測項面板新增「適用檢測工具」多選：只列啟用工具與既有關聯（停用者標示「（已停用）」且仍可取消勾選），關聯只送出來源工具 ID。
  - `frontend/src/pages/StandardEditorPage.tsx` 載入工具目錄（`staleTime` 60 秒）並以 `setTestItemToolIds` 保存 `tool_source_ids`。
  - i18n `frontend/src/i18n/zh-TW.ts`：`workspaces.inspectionTools`、`inspectionTools.*`、`errors.inspectionTools.*`、`standards.editor.tools*`；API 用戶端 `frontend/src/api/tools.ts`；`pnpm api:types` 更新 `frontend/src/api/generated.ts`。
  - 章節移除時「選擇狀態」的保留由既有的 `inspection_work` 作業資料承載（移除章節只影響範圍，不刪除作業資料），本票未改動該資料路徑。

### 驗證命令與結果

- `uv run --project backend pytest backend` → `334 passed in 73.50s`（含新增 `backend/tests/test_inspection_tools.py` 13 個案例：來源 ID 不可變、排序、空白名稱版本拒絕、版本歷史追加與 409、名稱啟停共同唯一、啟停切換、刪除引用阻擋與引用清單、未知／新增停用關聯 422、移除關聯保留全域工具、建立專案快照、全域版本更新不改寫既有專案且重開用原快照、新增章節只建新快照、移除後重新加入恢復原快照、停用工具不進新專案但既有專案保留）。
- `pnpm lint:backend`（ruff check + format）→ `All checks passed!`、`70 files already formatted`。
- `uv run --project backend pyright --project backend` → `0 errors, 0 warnings, 0 informations`。
- `pnpm typecheck` → pyright 0 errors，前端 `tsc --noEmit` 通過。
- `pnpm --filter uavshield-frontend lint`（eslint）→ 通過。
- `pnpm api:types:check` → exit 0。
- 前端逐檔驗收（依 `docs/engineering/testing.md`）：19 個測試檔全部通過，含新增 `frontend/src/pages/InspectionToolsPage.test.tsx`（6 個案例）與 `frontend/src/pages/StandardEditorTools.test.tsx`（3 個案例）；`App.test.tsx` 首頁入口預期改為五項；`StandardEditorPage.test.tsx` 以預填 `inspection-tools` 查詢快取避免其請求干擾既有呼叫序列。完整跑法因共用機器負載出現已知的 5 秒逾時浮動（`.scratch/test-infra-flake`），故以逐檔結果為驗收依據。
- `git merge integration/inspection-workbench`（740ccfd → 595cb55，併入 ticket 04）→ 無衝突自動合併（`frontend/src/i18n/zh-TW.ts` 自動合併）；合併後重跑後端全檔、`pnpm typecheck`、兩側 lint、`pnpm api:types:check` 與受影響前端測試（App、StandardEditorPage、ProjectWorkspacePage、ProjectInspectionWorkTab、新增兩檔）全數通過。
- 未執行 Playwright E2E：本票無需瀏覽器幾何或檔案互動的新行為，E2E 由整合驗收票（26）統一執行。
