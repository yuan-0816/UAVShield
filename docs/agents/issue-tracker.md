# 議題追蹤器：本機 Markdown

本專案的議題與規格以 Markdown 檔案存放於 `.scratch/`。

## 慣例

- 每項功能使用一個目錄：`.scratch/<feature-slug>/`
- 規格檔案為 `.scratch/<feature-slug>/spec.md`
- 每張實作票券各自使用一個檔案，存放於 `.scratch/<feature-slug>/issues/<NN>-<slug>.md`
- 票券從 `01` 開始編號，不得將所有票券合併成單一檔案
- 議題的分類狀態記錄在檔案開頭附近的 `Status:` 欄位；角色字串詳見 `triage-labels.md`，進行中僅能使用該文件定義的標籤；完成時按下方 Wayfinding 解決慣例標為 `resolved`；完成度以核取方塊呈現，不以狀態字表達
- 標示手動確認的項目，僅能由實際執行該操作的人勾選；代理人不得以程式路徑推論或測試通過代為勾選
- 留言及討論紀錄附加於檔案底部的 `## Comments` 區段

## 當技能要求「發佈至議題追蹤器」

在 `.scratch/<feature-slug>/` 下建立新檔案；若目錄不存在，則一併建立。

## 當技能要求「取得相關票券」

讀取指定路徑的檔案。使用者通常會直接提供檔案路徑或議題編號。

## Wayfinding 操作

供 `/wayfinder` 使用。每個工作項目包含一份地圖，以及每張票券各自獨立的子檔案。

- 地圖：`.scratch/<effort>/map.md`，包含 Notes、Decisions-so-far 與 Fog
- 子票券：`.scratch/<effort>/issues/NN-<slug>.md`，從 `01` 開始編號，問題寫在內文中
- `Type:` 記錄票券類型：`research`、`prototype`、`grilling` 或 `task`
- `Status:` 記錄 `claimed` 或 `resolved`
- 阻擋關係：在檔案開頭附近使用 `Blocked by: NN, NN`
- 當列出的每張票券皆為 `resolved`，該票券即解除阻擋
- 工作前緣：掃描 `.scratch/<effort>/issues/`，找出開放、未阻擋且未被認領的票券；編號最小者優先
- 認領：開始工作前先將 `Status:` 設為 `claimed` 並儲存
- 解決：在 `## Answer` 下附加答案、將 `Status:` 設為 `resolved`，再於 `map.md` 的 Decisions-so-far 中加入摘要與連結
