# 02 — 建立專案總覽與檢測作業導覽

**What to build:** 讓檢測人員開啟專案後先進入專案總覽，並由正式主導覽進入專案資訊、檢測工具或檢測作業；檢測作業依章節顯示測項及目前啟用作業的狀態。

**Blocked by:** 01 — 打通單一檢測對象作業的正式讀寫

**Status:** resolved

- [x] 開啟專案後預設進入專案總覽，不直接開啟任何測項。
- [x] 專案總覽提供專案資訊與檢測作業入口；尚未完成的功能不顯示空白入口。
- [x] 專案主導覽包含總覽、專案資訊、檢測工具與檢測作業，並維持既有專案識別資訊。
- [x] 進入檢測作業時，專案主導覽預設收合為窄欄；離開檢測作業後恢復展開，且使用者仍可手動控制。
- [x] 檢測作業中的測項導覽依規範及專案範圍的章節順序分組，各章節可獨立展開或收合。
- [x] 首次進入測項時只預設展開其所在章節；使用者後續展開狀態不因切換測項被不必要重設。
- [x] 每個測項列顯示目前啟用檢測方式下各檢測對象的未開始、進行中或已完成狀態。
- [x] 狀態文字只供顯示；點擊整個測項列才進入測項，不由狀態文字直接跳到特定對象。
- [x] 導覽測試涵蓋單一 UAV、單一 GCS、分開檢測與共同檢測的狀態呈現及預設選擇規則。

## Answer

### 實作內容

- 專案工作區改為「專案主導覽 + 區段內容」版面，預設區段為專案總覽；表單狀態仍在 `ProjectForm`，區段切換只切換顯示內容，不會遺失未儲存編輯。
- `frontend/src/components/ProjectMainNav.tsx`（新檔）：四個導覽入口（總覽、專案資訊、檢測工具、檢測作業）＋收合切換按鈕。收合時改顯示兩字短標籤（總覽／資訊／工具／作業）並保留 `aria-label` 完整名稱；切換按鈕以 `aria-expanded` 表達狀態，目前區段以 `aria-current="page"` 標示。
- `frontend/src/pages/ProjectWorkspaceOverview.tsx`（新檔）：專案總覽區段，只有「前往專案資訊」與「前往檢測作業」兩個入口；尚未完成的檢測工具不在此顯示入口（導覽列仍有檢測工具項，點擊後顯示 i18n 的「尚未完成」提示）。
- `frontend/src/pages/ProjectWorkspacePage.tsx`：預設 `section = "overview"`；進入檢測作業時 `navCollapsed = true`，離開時恢復展開，期間使用者可隨時手動收合或展開（`handleSectionChange` 負責預設值，手動切換直接覆寫）。既有專案識別資訊 `dl`（專案識別碼／路徑／綁定規範）維持在版面頂端，各區段皆可見；原頂層 Tabs 改為專案資訊區段內的「專案資訊／檢測範圍」頁籤（`activeKey` 提升狀態，切換區段不重設頁籤）。
- `frontend/src/pages/ProjectInspectionWorkTab.tsx`：章節標題改為可收合切換按鈕（`aria-expanded`），預設全部收合；選擇測項時只把所在章節加入展開集合，切換測項不會收合其他已展開章節。測項列仍為單一整列按鈕，狀態文字（`目標 狀態`）為列內純文字，點擊狀態文字等同點擊整列；只顯示 `is_active` 作業的狀態，停用作業不顯示。預設選擇規則沿用 `defaultTarget`（單一對象直接開啟該對象、分開檢測預設 UAV、共同檢測預設 UAV＋GCS）。
- i18n：`frontend/src/i18n/zh-TW.ts` 的 `projectWorkspace.mainNav.*`、`projectWorkspace.overview.*`、`projectWorkspace.toolsPending`；版面樣式於 `frontend/src/styles.css` 的 `project-*` 區塊。

### 測試

- 新增 `frontend/src/pages/ProjectWorkspaceNavigation.test.tsx`（5 個測試）：預設總覽且不載入任何測項、主導覽四入口與專案識別資訊、總覽入口切換、檢測工具尚未完成提示、進入檢測作業收合／離開恢復展開／手動控制。
- 新增 `frontend/src/pages/ProjectInspectionWorkTabNavigation.test.tsx`（6 個測試）：章節預設收合且獨立展開收合、首次進入只展開所在章節且切換不重設、單一 UAV／單一 GCS／分開檢測／共同檢測四種狀態呈現與預設選擇規則（含點擊狀態文字仍以 UAV 為預設、停用作業狀態不顯示）。
- 更新受影響既有測試：`ProjectWorkspacePage.test.tsx`、`ProjectWorkspaceLiveCatalog.test.tsx`、`ProjectWorkspacePhotos.test.tsx` 改為先經主導覽進入專案資訊；`ProjectInspectionWorkTab.test.tsx` 與整合進來的 ticket 04 測試改為先展開章節再點擊測項列。

### 合併

- 已將 `integration/inspection-workbench`（tip 595cb55，含 ticket 04）合併進 `ticket-02`，衝突僅 `frontend/src/pages/ProjectInspectionWorkTab.tsx`：保留 ticket 02 的章節收合導覽與 ticket 04 的未儲存阻擋（`requestSelection`／`pendingSelection` Modal）兩側行為，測項列點擊同時展開章節並走 `requestSelection`；`ProjectInspectionWorkTab.test.tsx` 的 ticket 04 測試補上展開章節步驟。

### 驗證命令與結果

- `pnpm typecheck` → pyright `0 errors, 0 warnings`；前端 `tsc --noEmit` 無錯誤。
- `pnpm --filter uavshield-frontend lint`（eslint）→ exit 0。
- `pnpm lint:backend`（ruff check + format --check）→ `All checks passed!`。
- `pnpm api:types:check` → exit 0，`frontend/src/api/generated.ts` 無差異。
- 逐檔執行 Vitest（均全數通過）：
  - `pnpm --filter uavshield-frontend exec vitest run src/pages/ProjectWorkspaceNavigation.test.tsx` → 5 passed
  - `pnpm --filter uavshield-frontend exec vitest run src/pages/ProjectInspectionWorkTabNavigation.test.tsx` → 6 passed
  - `pnpm --filter uavshield-frontend exec vitest run src/pages/ProjectInspectionWorkTab.test.tsx` → 10 passed
  - `pnpm --filter uavshield-frontend exec vitest run src/pages/ProjectWorkspacePage.test.tsx` → 12 passed
  - `pnpm --filter uavshield-frontend exec vitest run src/pages/ProjectWorkspaceLiveCatalog.test.tsx` → 6 passed
  - `pnpm --filter uavshield-frontend exec vitest run src/pages/ProjectWorkspacePhotos.test.tsx` → 7 passed
  - `pnpm --filter uavshield-frontend exec vitest run src/pages/ProjectCreatePage.test.tsx` → 8 passed
  - `pnpm --filter uavshield-frontend exec vitest run src/pages/ProjectOpenPage.test.tsx` → 3 passed
- `uv run --project backend pytest backend/tests/test_inspection_work.py` → 10 passed。
- 說明：`prettier --check`（`format:check`）在基線 740ccfd 即有 88 個檔案失敗（Windows `core.autocrlf=true` 導致的行尾差異，屬既有環境狀況）；本票修改的檔案以 `prettier --check --end-of-line auto` 驗證全部符合程式碼風格。
