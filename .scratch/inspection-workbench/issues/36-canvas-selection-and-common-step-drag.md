# 36 — 畫布驗收修正：選取回饋與共用步驟拖曳假象

**What to build:** 修正 2026-11-25 使用者以正式路由實地驗收票 35 時回報的兩項畫布問題，並把第三項（情境框不縮小）確認為既有規格行為、不在此票修改。

驗收回報原文重點：

1. 使用「選取」在情境框內拖動節點時，情境框會變大，放開後不會縮小。
2. 使用「選取」時，共用步驟節點必須「拖動選取」才選得到、點一下選不到；而且可以拖動位置，放開後馬上回到原位。
3. （後續需求）取消選取／拖移兩種工具，改成平常就是選取模式，Ctrl 才進入平移。

**驗收標準:**

- [ ] 點一下節點（含共用步驟）即進入選取狀態，且畫面有可見的選取回饋（待使用者於正式路由確認）
- [x] 共用步驟節點不再提供拖曳握把與拖曳能力，不再出現「拖得動卻彈回原位」
- [x] 拖曳位置只保存情境框與情境內節點，不再寫入版面不採用的共用步驟座標
- [x] 情境框只擴張不縮小的行為維持不變（既有規格與測試）
- [x] 相關 Vitest 逐檔通過、`tsc`／`eslint`／`prettier` 通過；Playwright 全量通過

**Blocked by:** None — can start immediately.

**Status:** resolved

## Answer

### 判定

1. **情境框不縮小：規格行為，不修。** `GLOSSARY.md`「新增節點、增加判斷分支或移動節點而使內容接近情境框右側或下側邊界時…情境框不得因內容減少而自動縮小，以免編輯時其他情境與畫布視角反覆跳動」；同段也要求所有情境框同寬。程式 `growFrameSize` 以 `Math.max` 實作，並已有測試「情境框只擴張不縮小（票 32）」鎖定。若改成可縮小屬規格變更，另案討論。
2. **點一下選不到：真 bug（沒有選取樣式）。** 實測點擊後節點確實取得 `.selected`，但 React Flow 只為內建節點型別提供 `.selected` 樣式，自訂節點型別（`commonStep`／`operation`／`decision`／`result`）沒有任何可見回饋，使用者因此認為沒有選取。
3. **共用步驟拖曳回原位：真 bug（幽靈操作）。** `onNodeDragStop` 會把共用步驟的新位置送出儲存（`scenarioId: null`），但 `buildCanvasLayout` 一律依索引排出線性列、忽略該座標，所以放手即彈回。外層流程由系統管理、共用步驟固定線性列，正確做法是不提供拖曳，也不保存該座標。

### 變更內容

- `frontend/src/pages/InspectionWorkCanvas.tsx`
  - 共用步驟節點改為 `draggable: false`，並移除 `DragGrip`（不再有可抓的握把）。
  - `handleNodesChange` 只記錄情境框與情境內節點的位置，其餘系統元素（起始點、共用步驟、新增入口、結果）不再進入拖曳位置狀態。
  - `handleNodeDragStop` 移除共用步驟的持久化分支，不再寫入不會被採用的座標。
- `frontend/src/styles.css`：新增 `.react-flow__node.selectable.selected .inspection-canvas-node` 規則，選取時以 2px 外框加外推 2px 表達（線寬＋間隙，符合 US76「不只依賴顏色」）。只加外框、不改 `border-color`，避免蓋掉錯誤節點的紅框與待選虛線。
- `frontend/src/styles.test.ts`：新增樣式合約測試，缺少選取規則時會失敗。
- `frontend/src/pages/ProjectInspectionWorkCanvas.test.tsx`：新增「點一下共用步驟節點即選取」與「共用步驟節點不提供拖曳握把」兩條測試。

### 驗證命令與結果

- 紅燈證明（先暫時還原修正）：
  - `vitest run src/styles.test.ts src/pages/ProjectInspectionWorkCanvas.test.tsx` → 2 failed（找不到選取選擇器；握把仍存在），其餘 33 passed。
- 修正後：
  - `vitest run src/styles.test.ts` → 14/14 passed。
  - `vitest run src/pages/ProjectInspectionWorkCanvas.test.tsx` → 21/21 passed。
  - `prettier --check`（改動檔案）、`tsc --noEmit`、`eslint .` → 全數通過。
- 真實瀏覽器實測（正式路由，1600×900）：
  - 點擊共用步驟節點後，內層節點 computed style 為 `outline: rgb(14, 117, 109) solid 2px`、`outline-offset: 2px`、邊框同色。
  - 嘗試以滑鼠拖曳共用步驟節點 120×80px，放開後 bounding box 位移為 0。
- Playwright：`e2e/project-workspace-layout.spec.ts`、`e2e/formal-inspection-tracer.spec.ts` 4/4 通過；全量 37/37 通過。

### 後續（另案）

- 情境框是否允許縮小：需修改 `GLOSSARY.md` 的擴張規則，另開規格討論。
- 互動模型改為「平常選取、Ctrl 平移」：與 spec 使用者故事 81「使用選取與拖移畫布兩種明確工具」及工具列七組固定順序衝突，需先以 grilling 定案再更新規格與開票。
- 規格文字補述：`spec.md` 使用者故事 77（節點專用把手拖曳）與 79（框選多個節點後一起移動）目前沒有排除共用步驟；依本票決定，共用步驟屬系統排列的線性列、不可拖曳，規格應補上這個例外。`spec.md` 目前是使用者未提交的修改，留待規格討論時一併處理。

### 雙軸複審回應（同日）

- **選取外框蓋掉錯誤／待選狀態（兩軸共同發現）**：原規則同時改 `border-color`，特異度 0,4,0 高於 `.inspection-canvas-node--error`（0,1,0），選取錯誤節點時紅框會消失。已移除 `border-color`，只留外框；樣式測試加驗 `outline: 2px solid var(--teal)`、`outline-offset: 2px` 且不得含 `border-color`。
- **共用步驟殘留 `dragHandle`（兩軸共同發現）**：節點已 `draggable: false` 且握把已移除，`dragHandle: DRAG_HANDLE_SELECTOR` 屬死設定，已刪除（情境內節點仍使用同一選擇器）。
- **註解用詞**：`handleNodesChange` 註解原寫 "start/result entries"，實際排除的是起始點、共用步驟、新增入口與最終結果，已改為如實描述。
- **人工驗收項**：第一條「畫面上有可見的選取回饋」屬實際操作確認，依 `docs/agents/issue-tracker.md` 不由代理人勾選，已改為未勾選並註明待使用者確認。
- **判定不改**：`movableIds` 與其他位置各自重建「情境內節點」清單屬小型重複，但抽共用會讓畫布狀態與版面模組互相依賴，維持現狀；測試檔第 1009 行的換行重排是 `prettier --write` 對已漂移檔案的正常化，保留以維持 `prettier --check` 通過。
- **情境框本身不可選取**：`scenarioFrame` 一直是 `selectable: false`（拖曳標題列只用來調整順序），本票未變更，也不屬於「節點選取回饋」範圍。
