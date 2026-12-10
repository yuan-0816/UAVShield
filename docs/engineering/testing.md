# 測試與驗證

修改後端驗證、E2E、OOXML 測試夾具，或執行本機測試驗收時，使用本文件。

## 本機環境

- 本機 shell 是 Windows PowerShell。
- 搜尋檔案與內容時優先使用專用搜尋工具；shell 內沒有 `rg` 時改用 `Select-String`，不要假設 `rg` 一定可用。
- `pnpm install` 的 `prepare` 會把 `core.hooksPath` 指向 `.githooks`。提交時若有暫存的前端檔案，pre-commit 會先跑 Prettier 檢查；失敗時執行 `pnpm --filter uavshield-frontend format`。不要把 `--no-verify` 當成一般解法；只有 hook 本身故障時才可跳過，並在提交訊息或票面記錄原因。CI 仍會執行完整 `pnpm lint`。

## 後端與 E2E

- 新增後端必填驗證時，同步補齊 E2E 種子資料，確保啟用類流程提供完整資料，而不會直接回傳 422。
- 測試會改寫檔案的後端操作，例如範本同步或確認標準時，先將共用夾具複製為工作複本，再對工作複本操作。
- E2E 的前端由 `--static-dir dist` 提供，`frontend/src` 比 `dist` 新時會看到舊畫面。`frontend/e2e/ensure-dist.mjs` 會在啟動前比對修改時間並自動重建，跑 `npx playwright test` 同樣會經過這道檢查；遇到與目前程式碼不符的測試結果時，先確認建置是否為最新。

- 平行 worktree 跑 E2E 時，每個 worktree 以 `PLAYWRIGHT_PORT` 指定不同埠（例如 `$env:PLAYWRIGHT_PORT = 8124`），避免共用預設 8123 造成伺服器互撞。webServer 啟動上限為 120 秒，首次執行需建立 uv 虛擬環境，會比後續執行久。
- 建立與清理 worktree 使用 `scripts/worktree.ps1`：`create <name> [-Base <branch>]` 一律在主 repo 旁的 `<repo>.worktrees/<name>` 建立 worktree、分支 `work/<name>`，即使從其他 worktree 執行也相同；安裝使用 `pnpm install --frozen-lockfile --ignore-scripts` 與 `uv sync`，跳過會修改共用 `.git/config` 的 `prepare`，hooks 由主 repo 設定一次。這會跳過所有套件的 lifecycle scripts；目前依賴不需要，但若新增需要 `postinstall` 的套件，worktree 要另外補跑該步驟。新增前端或後端依賴時只要更新鎖定檔，不需要改腳本。`remove <name>` 會強制移除 worktree（含 `node_modules`）並留下分支供確認；`list` 顯示目前 worktree。

## 斷言品質

- 每個新增的斷言都要先看過紅燈：在修正前（或暫時 `git stash` 還原修正後）執行，確認它確實因這個缺陷失敗，並把指令與失敗輸出記在票面。票面指該票券檔案的 `## Comments`；暫存 handoff 只能輔助，不能取代票面證據。通過但從未失敗過的斷言，無法證明任何事。
- 幾何斷言不要用 `getComputedStyle` 的隱含值（`none`、`auto`、空字串）當數量；容器是 `align-items: center` 時同一列元素的 `top` 不同，判斷列數用元素中心點。
- 樣式合約測試要斷言具體值（顏色、線寬、位移），不要只斷言屬性存在；規則若同時改到既有狀態（例如錯誤框線），一併斷言沒有覆蓋它。

## OOXML 夾具

- OOXML 測試夾具以真實 Microsoft Word 輸出的 XML 為準。
- 必須手工建立夾具時，註明它與 Word 實際輸出的差異。例如真正的空白旗標 `w:showingPlcHdr` 位於 `w:sdtPr`，而不是 `w:sdtContent`。

## Vitest 驗收

- 本機完整執行 Vitest 會因負載產生逾時浮動；目前以逐檔執行受影響測試作為驗收依據。CI 使用 `pnpm --filter uavshield-frontend test:ci`（`vitest run --no-file-parallelism`）逐檔序列執行，避開同一種負載浮動。
- 全量 `test:ci` 失敗時，先分辨 `Test timed out` 與 assertion failure；逾時先視為負載可能，不是直接判定功能壞。單獨重跑失敗檔：`pnpm --filter uavshield-frontend exec vitest run src/pages/X.test.tsx`。
- 同一檔案連續兩次單檔通過，且沒有相關程式改動，才可記錄為「全量負載逾時，單檔重跑通過」；有改程式時仍要跑受影響回歸或完整套件。單檔仍失敗才當作真缺陷處理。每次都要記錄指令與輸出。
- 後端同理：先單獨重跑失敗檔 `uv run --project backend pytest backend/tests/test_x.py -q` 定位；修正後仍要跑完整後端 `uv run --project backend pytest backend -q`，確認沒有順序或共享狀態造成的回歸。
- 不要把逾時記成通過；驗收結果應列出實際執行的測試範圍與結果。
- 詳細重現、證據與重新開啟條件記錄於 `.scratch/test-infra-flake/issues/01-vitest-full-suite-timeout.md`，不在本文件重複維護。

## 完成條件

測試資料應滿足目前後端契約，共用夾具應保持不變，OOXML 行為應有 Word 輸出或差異註記作為依據，驗證紀錄應準確反映實際執行範圍。
