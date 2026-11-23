# UAVShield Prototype A 驗證結果 Handoff

## 交接目的

Prototype A 已依一次性對帳 handoff 更新，使用者於 2026-11-17 完成操作確認並回覆「目前沒問題」。本文件用於把已驗證的結果交回原本的產品／設計工作脈絡。

目前仍停在拋棄式 Prototype 階段。除非使用者另行明確要求，下一個 session 不得自行進入 `/to-spec`、`/to-tickets` 或 `/implement`。

## 前置來源

不要用本文件取代原始需求來源；先依下列文件理解完整脈絡：

1. 原始一次性對帳 handoff：
   `C:\Users\user\AppData\Local\Temp\uavshield-prototype-a-reconciliation-handoff-2026-11-17.md`
2. 專案規則：
   `C:\Users\user\Documents\UAVShield\AGENTS.md`
3. 已確認的產品與領域決策：
   `C:\Users\user\Documents\UAVShield\GLOSSARY.md`
4. 訪談狀態：
   `C:\Users\user\Documents\UAVShield\.scratch\report-template-structure-prototype\interview-state.md`
5. 前端工程規範：
   `C:\Users\user\Documents\UAVShield\docs\engineering\frontend.md`

本文件只記錄原始 handoff 執行後的增量結果、驗證證據及交接邊界。

## 已完成的 Prototype A 對帳

- A「章節導航工作台」仍是選定方案；B、C 與底部方案切換器保留，但未重新設計。
- 整合為單一檢測作業畫布，不另設「檢測／編輯」模式切換。
- 下方工具列依七組順序呈現：選取／拖移、復原／重做、縮放／顯示全部、自動排列、情境定位與管理、流程問題、完成檢測。
- 工具列支援排列目前情境與排列全部情境；窄畫面可水平捲動，桌面寬度不折行。
- 新增情境會建立可就地命名的空白情境框；按「新增第一個步驟」後才加入入口操作節點。
- 節點「＋」可直接新增操作、判斷、通過、未通過與不適用結果，不使用獨立結果設定。
- React Flow 已接上手動建立與重新接線；共用步驟可跨情境連到新情境第一個操作節點。
- 未連入流程的節點會列為流程問題；問題節點紅框、工具列顯示數量，右側可展開並定位。
- 流程問題存在時會阻擋完成；問題歸零後可完成檢測。
- 未啟用分支保持可見、淡化且仍可編輯。
- 情境支援移出本次檢測、永久刪除入口，以及已移除情境的查看與恢復。
- 移除共用步驟時，起始節點會直接連到每個情境的第一個操作節點，並顯示「新增共用步驟」；恢復後會重建共用連線。
- 右側固定顯示本作業使用工具、本作業判定與最上方的本作業不適用選項；選擇不適用會停用條件並即時計算為不適用。
- 最終作業結果節點僅顯示結果；完成檢測仍在工具列。
- 情境框支援同寬、內容擴張與下方情境下移的 Prototype 行為。
- 操作、判斷與結果節點頂端新增明確的「拖曳」把手；文字輸入區保留編輯用途。起始、最終結果與情境容器維持固定。

## 使用者特別回報且已解決的問題

### 共用步驟無法連到新情境

原始 Prototype 顯示連線端點，但未處理 React Flow `onConnect`，所以拖曳不會留下連線。現在使用者可在「選取」狀態下，從共用步驟右側端點拖到新情境第一個操作節點左側端點。

情境外框不是連線目標；必須先建立第一個操作步驟，再連到該步驟。

### 節點無法移動

原始節點表面幾乎完全由 `textarea`、按鈕及 `nodrag` 區域覆蓋，雖然 React Flow 已允許拖曳，使用者實際沒有可抓取的位置。現在操作、判斷與結果節點都有灰色「拖曳」把手；在工具列選「選取」後拖住把手即可移動。

## 實際瀏覽器驗證

入口：

`http://127.0.0.1:5173/projects/workspace?prototype=inspection&variant=A`

此入口只在 `import.meta.env.DEV` 下啟用，不讀寫正式專案資料。

已實際操作確認：

- 新增空白情境時流程問題為 3；命名並建立第一步後變為 2。
- 手動將共用步驟連到新情境第一步後變為 1。
- 直接新增通過結果後變為 0，完成檢測成功。
- 流程問題清單可展開，點擊項目可定位相關節點。
- 本作業不適用會停用規範條件，摘要顯示不適用。
- 移除共用步驟後，起始節點直接連到三個情境；恢復共用步驟後，連線回到共用步驟再分流。
- 排列目前情境與排列全部皆可執行，且不會新增流程問題。
- 操作節點、判斷節點及結果節點皆已透過把手實際拖動，DOM 座標確實改變。
- 核心流程驗證時瀏覽器未觀察到 console warning 或 error。

## 靜態驗證結果

以下命令已通過：

```powershell
pnpm --dir frontend typecheck
pnpm --dir frontend exec eslint src/pages/InspectionWorkbenchPrototype.tsx src/i18n/zh-TW.ts
pnpm --dir frontend build
git diff --check
```

`vite build` 僅回報既有的大型 chunk 警告，未造成建置失敗。依 Prototype 限制，未執行完整測試套件。

## 相關檔案

- `C:\Users\user\Documents\UAVShield\frontend\src\pages\InspectionWorkbenchPrototype.tsx`
- `C:\Users\user\Documents\UAVShield\frontend\src\pages\InspectionWorkbenchPrototype.css`
- `C:\Users\user\Documents\UAVShield\frontend\src\i18n\zh-TW.ts`
- `C:\Users\user\Documents\UAVShield\frontend\src\pages\ProjectWorkspacePage.tsx`
- `C:\Users\user\Documents\UAVShield\frontend\package.json`
- `C:\Users\user\Documents\UAVShield\pnpm-lock.yaml`

Prototype 目前仍在未提交的工作樹中；`InspectionWorkbenchPrototype.tsx` 與 CSS 尚未被 Git 追蹤。工作樹另有 `GLOSSARY.md`、報告範本、自我宣告範本及 `.scratch` 等使用者既有變更，與本次 Prototype 不全然相關。不得執行 reset、clean，亦不得覆寫或刪除這些變更。

## 已知 Prototype 限制

- 所有狀態僅存在前端記憶體，重新載入即重置；沒有後端、資料模型或持久化整合。
- 復原與重做按鈕已出現在工具列，但尚未建立歷史堆疊，仍屬版面示意。
- 情境永久刪除、素材關聯及報告輸出只表達互動方向，沒有正式資料層語意。
- 未建立正式自動化回歸測試；本輪以型別、Lint、Build 與實際瀏覽器操作驗證。
- 此 Prototype 不代表可直接合併的正式產品實作。

## 下一個 session 的邊界

若目標只是保存這次驗證結果，讀完本文件後即可停止，不需繼續修改。

若使用者明確要求開始正式開發，這項工作預期是多 session 建置，建議先回到原產品脈絡，依序執行：

1. `/to-spec`
2. `/to-tickets`
3. 每張 ticket 分別開新 context 執行 `/implement`

不要把目前 Prototype 程式直接視為正式架構；正式流程應以 `GLOSSARY.md`、規格與 ticket 為準。

## 建議 skills

- `/ask-matt`：若下一個 session 仍不確定應停留、交接或進入正式流程，用它重新判斷路線。
- `/to-spec`：只有在使用者明確授權正式規格階段後使用；將已驗證的 Prototype 決策收斂成可建置規格。
- `/to-tickets`：規格完成後，切分具 blocking edges 的 tracer-bullet tickets。
- `/implement`：逐票正式實作；由它內部驅動 `/tdd`，完成後執行 `/code-review`。
- `/diagnosing-bugs`：若後續又發現難以直接定位的互動缺陷，先建立能對準症狀的瀏覽器回饋迴路。
- `/prototype`：只有新增尚未解答、必須透過可操作畫面判斷的設計問題時，才再次進入 Prototype 支線。

## 溝通與安全限制

- 使用繁體中文。
- 不在前端、程式碼或回覆中使用表情符號。
- 尊重工作樹中不相關的既有變更。
- 未取得使用者明確指示前，不建立 spec、tickets，不執行正式實作或提交。
