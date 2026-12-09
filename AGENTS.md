## 使用規範
使用繁體中文與使用者溝通
禁止在前端、程式碼、使用者的回覆當中使用表情符號

## 代理分工

- OpenCode 負責產品程式碼與測試實作。需要建立或清理開發 worktree 時，必須使用 `scripts/worktree.ps1`；操作細節見 `docs/engineering/testing.md`。
- Codex 僅負責分析、檢查、規劃，以及使用者明確要求的文件修改；不執行產品程式碼或測試實作，也不建立或清理開發 worktree。
- 其他代理若未被使用者明確指定為實作代理，依 Codex 的工作範圍處理。

## 工程知識

工程慣例的索引與 retro 結果分類方式位於 `docs/engineering/README.md`。
依目前工作的觸發條件讀取對應文件：

- 規劃實作、調整架構、選擇依賴或移除舊程式路徑時，讀取 `docs/engineering/product-development.md`。
- 修改 UI、i18n、Ant Design 元件或前端測試時，讀取 `docs/engineering/frontend.md`。
- 修改檢測作業頁、右側面板、檢測作業問題、素材列或面板寬度時，讀取 `docs/engineering/inspection-workspace.md`。
- 修改後端驗證、E2E、OOXML 測試夾具，或執行本機測試驗收時，讀取 `docs/engineering/testing.md`。
- 完成 retro 並整理結果時，讀取 `docs/engineering/README.md` 的「Retro 結果整理」。

只讀取目前工作涉及的文件。工作跨越多個範圍時，再組合讀取對應文件。

## 遙控無人機資安檢測規範
供 AI 查閱的精簡規範位於 `docs/standard/`，請先讀取 `docs/standard/目錄.md`，再依需求分別讀取第 6 章、第 8.1 章或第 8.2 章。精簡規範已略過第 7 章，僅保留測試目的、測試方法、判定標準及適用對象。

## Agent skills

### Issue tracker

議題使用本機 Markdown，存放於 `.scratch/`。詳見 `docs/agents/issue-tracker.md`。

### Triage labels

使用五個預設的議題分類標籤。詳見 `docs/agents/triage-labels.md`。

### Domain docs

採用 single-context 領域文件配置。詳見 `docs/agents/domain.md`。
