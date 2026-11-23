# UAVShield Prototype A 一次性對帳 Handoff

## 下一個 session 的目標

以目前已選定的 A「章節導航工作台」為基礎，一次性更新拋棄式整合 Prototype，使它反映最新完成的第二版檢測作業需求，之後交由使用者實際操作與確認。

這不是正式功能實作。不要建立 spec、tickets，不要執行 `/implement`，也不要修改正式資料模型或後端流程。

## 目前階段

- 第二版檢測作業的需求問答已完成，沒有尚未回答的 decision frontier。
- A 方案已被選為整體版面方向，但現有 Prototype 尚未同步本輪後半段的介面決策。
- 使用者不希望需求問答期間逐題修改 Prototype；下一個 session 應先讀完來源，再一次完成對帳，最後集中提供操作驗證。
- 報告範本、報告產生、共用步驟範本、情境範本管理、範本套用及寫回仍不屬於第二版 Prototype 驗收範圍。

## 必讀來源

依序讀取，內容以這些檔案為準，不要從現有 Prototype 反推需求：

1. `C:\Users\user\Documents\UAVShield\AGENTS.md`
2. `C:\Users\user\Documents\UAVShield\GLOSSARY.md`
3. `C:\Users\user\Documents\UAVShield\.scratch\report-template-structure-prototype\interview-state.md`
4. `C:\Users\user\Documents\UAVShield\docs\engineering\frontend.md`
5. 現有 Prototype：
   - `C:\Users\user\Documents\UAVShield\frontend\src\pages\InspectionWorkbenchPrototype.tsx`
   - `C:\Users\user\Documents\UAVShield\frontend\src\pages\InspectionWorkbenchPrototype.css`
   - `C:\Users\user\Documents\UAVShield\frontend\src\i18n\zh-TW.ts`
   - `C:\Users\user\Documents\UAVShield\frontend\src\pages\ProjectWorkspacePage.tsx`

Prototype 入口為：

`/projects/workspace?prototype=inspection&variant=A`

不要假設先前開啟的開發伺服器或瀏覽器分頁仍可使用。

## 需要對帳的主要差異

完整規則已在 `GLOSSARY.md` 與訪談狀態中；以下只列出現有 Prototype 最可能尚未反映的區域，供檢查清單使用：

- 不再區分「檢測模式／流程編輯模式」，也不提供模式切換或節點位置鎖定。
- 下方工具列須納入已確認的七組順序，以及「排列目前情境／排列全部」。
- 自動排列的完整作用範圍、分支順序、孤立節點、復原及儲存規則以 `GLOSSARY.md` 為準。
- 流程問題須即時標記、在工具列顯示數量，並可於右側素材區上方展開定位清單。
- 新增情境時直接建立名稱可就地編輯、沒有節點的空白情境框；點擊「新增第一個步驟」後才建立入口操作節點。
- 第二版沒有獨立「結果設定」。從節點「＋」直接建立通過、未通過或不適用結果節點。
- 未啟用分支仍可編輯流程與本案證據，但不參與完成驗證、判定或報告輸出。
- 情境標題列更多選單包含移出本次檢測與永久刪除；工具列提供已移除情境的查看與恢復入口。
- 永久刪除情境只移除情境資料及素材使用關聯，不移動或刪除素材區原始檔。
- 沒有共用步驟時，起始點直接連到情境並顯示「＋新增共用步驟」。
- 右側固定顯示本作業使用工具及本作業判定；判定區包含規範條件與最上方的本作業不適用選項。
- 最右側作業結果節點只顯示工作中結果與缺漏；完成檢測仍位於下方工具列。
- 情境框自動擴張、下方情境自動下移及同寬規則已確認，但先前加入 Prototype 的相關程式已依使用者要求還原；本次一次性對帳時再依完整規則處理。

## 工作限制

- 使用繁體中文，不使用表情符號。
- 只修改拋棄式 Prototype 所需檔案；不要把 Prototype 程式當作正式實作。
- 不讀寫正式專案資料，不新增後端持久化。
- 保留 Prototype 的三個結構方案與底部方案切換器；A 是本次調整及驗收對象，B、C 不需跟著重新設計。
- 優先使用現有 React Flow、Ant Design 與專案既有模組，不自行重造通用畫布能力。
- 尊重工作樹中既有且不相關的使用者變更，不要清理或覆寫它們。
- 不要執行完整測試套件；完成 Prototype 編輯後可執行前端型別檢查及必要的視覺驗證。
- 完成前須以實際瀏覽器檢查 A 方案的主要互動與畫面，不能只看程式碼。
- 不要在 Prototype 驗證後自行進入 `/to-spec`；先等待使用者明確確認。

## 建議 skills

1. `/prototype`：本次工作的主要流程；以拋棄式程式一次回答整體 UI 是否成立。
2. `frontend-design`：處理 A 方案的資訊密度、工具列分組、右側面板及節點可讀性。
3. `/domain-modeling`：只有在 Prototype 對帳時再次遇到名詞衝突才使用；既有名詞仍以 `GLOSSARY.md` 為準。

## 完成條件

- A 方案一次性反映上述最新決策。
- 前端型別檢查通過。
- 實際瀏覽器完成主要畫面與互動的視覺驗證。
- 向使用者說明 Prototype 已同步哪些區域，以及仍屬示意而未連接正式資料的部分。
- 停在 Prototype 使用者確認，等待下一步；不得直接進入規格或實作。
