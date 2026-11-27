# 12: Delete 刪除單一選取的節點或連線

**What to build:** 選取單一節點（操作、結果、判斷、共用步驟）或單一連線後，按 Delete 即刪除該項目。文字輸入欄取得焦點時，Delete 只作用於文字，不刪除畫布項目。點擊節點的非輸入表面後，焦點必須離開文字輸入欄，讓後續 Delete 生效。

**Blocked by:** None

**Status:** resolved

- [ ] 單一選取節點時按 Delete 刪除該節點；四種節點類型行為一致。
- [ ] 單一選取連線時按 Delete 刪除該連線。
- [ ] 文字輸入欄（含判斷問題、選項、結果敘述、共用步驟內容）取得焦點時，Delete 只編輯文字，畫布項目不變。
- [ ] 點擊節點的非輸入表面（邊框、留白、動作列間隙）後，焦點離開輸入欄，Delete 可刪除該節點。
- [ ] 多選時 Delete 仍不執行批次刪除，維持既有單一刪除邊界。
- [ ] 刪除仍以單一復原命令記錄，Ctrl+Z 可還原。
- [ ] 元件測試涵蓋四種節點、連線、輸入欄焦點與點擊非輸入表面後的情境，並先看到紅燈。
- [ ] 正式瀏覽器流程以實際鍵盤事件驗證文字編輯與畫布刪除的焦點邊界。

## Exclusions

- 不新增批次刪除或確認對話框。
- 不改動復原歷史只存在本次頁面工作階段的邊界。
- 不改動後端刪除 API 或資料契約。

## Comments

2026-11-27：由使用者回報「選取節點按 Delete 沒反應」建立。實作前先確認實際攔截來源，不以猜測修正。

## Result

2026-11-27：已找到並修正兩個實際攔截來源；狀態維持 claimed，未標記 resolved。

### 實際原因（先在 Chromium 量測，不靠推測）

1. **隱藏的對話框被當成開啟中。** 原本的 Delete 守衛是
   `document.body.querySelector(".ant-modal") !== null`。Ant Design 關閉 Modal 後
   會把 `.ant-modal-wrap`（含其中的 `.ant-modal`）留在 DOM，只把 wrap 設為
   `display: none`。只要使用者開過節點「插入欄位 → 新增測項共用欄位」再取消，
   之後所有 Delete 都被視為「對話框開啟中」而永久忽略。Chromium 實測：
   - 節點「插入欄位」對話框取消後：`.ant-modal-wrap` 的 computed display 為
     `none`，`.ant-modal` 仍存在。
   - 選取空白操作節點後按 Delete：選取環可見、焦點在節點外框，但 20 秒內没有
     任何 DELETE 請求。
2. **刪除後殘留的選取 id 讓下一次變成「多選」。** 刪除命令完成後，
   `selectedIds` 沒有移除已消失的節點或連線 id；再點另一個節點時集合大小為 2，
   `deleteSingleSelection` 依「多選不批次刪除」直接返回，畫面上卻只有一個選取環。
   元件測試紅燈：先刪連線，再選節點按 Delete，DELETE 請求數為 0。
3. **焦點不是這次的原因。** 以真實 mousedown 點擊四種節點（操作、結果、判斷、
   共用步驟）的動作列間隙後，`document.activeElement` 都從 textarea／input 變成
   `.react-flow__node` 外框，文字輸入欄的焦點守衛沒有擋住 Delete。此行為以元件與
   瀏覽器測試固定下來，未改動 `isTextEntryElement`。

### 修正

- `InspectionWorkCanvas.tsx`：新增 `hasOpenModal()`，只有「wrap 可見且其中對話框
  不在 `ant-zoom-leave` 離場狀態」才算開啟中；Delete 改用它判斷。
- `InspectionWorkCanvas.tsx`：structure 變更時清掉已不存在的選取 id，避免刪除後
  殘留 id 讓下一次單選被當成多選。
- 未改動後端刪除 API、復原歷史邊界、確認對話框規則與批次刪除限制。

### 紅燈（修正前實際輸出）

元件測試（暫時還原 `InspectionWorkCanvas.tsx` 修正後執行）：

```
npx vitest run src/pages/ProjectInspectionWorkCanvas.test.tsx -t "已關閉但仍在 DOM 的對話框"
FAIL ... > 已關閉但仍在 DOM 的對話框不會讓 Delete 失效
AssertionError: expected [] to have a length of 1 but got +0
```

```
npx vitest run src/pages/ProjectInspectionWorkCanvas.test.tsx -t "刪除連線後再選取節點"
FAIL ... > 刪除連線後再選取節點，Delete 仍只刪除該節點
AssertionError: expected [] to have a length of 1 but got +0
```

正式瀏覽器流程（修正前建置）：

```
npx playwright test e2e/formal-inspection-tracer.spec.ts -g "選取節點與連線後按 Delete"
TimeoutError: page.waitForResponse: Timeout 20000ms exceeded while waiting for event "response"
  1424 | const nodeDeleted = page.waitForResponse(...)
```

### 綠燈（修正後逐檔執行）

- `npx vitest run src/pages/ProjectInspectionWorkCanvas.test.tsx`：46 passed。
  新增 12 個案例涵蓋四種節點、連線、文字焦點、點擊非輸入表面後刪除、隱藏對話框、
  確認對話框開啟時不重複刪除、多選不批次刪除、刪除後再選取、單一復原命令。
- `npx vitest run src/pages/ProjectInspectionWorkCanvasToolbar.test.tsx`：14 passed。
- `npx vitest run src/pages/ProjectInspectionWorkTab.test.tsx`：16 passed。
- `npx tsc --noEmit`（frontend）：通過。
- `pnpm build`：通過（含 typecheck）。
- `npx playwright test e2e/formal-inspection-tracer.spec.ts`：6 passed，含新增的
  「選取節點與連線後按 Delete 刪除，文字焦點期間只編輯文字」；流程先開過再取消
  欄位建立對話框，再依序驗證節點刪除、Ctrl+Z 還原、文字焦點只編輯文字、連線刪除、
  共用步驟刪除與多選不批次刪除。以上結果為合併 `inspection-canvas-adaptive-interactions`
  後重跑。

### 限制

- 文字節點仍沿用既有刪除確認對話框；空白節點直接刪除。本次不新增或移除確認規則。
- Delete 是既有畫布命令，與其他刪除按鈕相同受已儲存階段的命令邊界限制：
  自動儲存進行中不執行刪除。瀏覽器流程在文字離焦後等待「已儲存」再繼續。
  2026-11-27 覆核補充：此限制不是 Delete 專屬例外，而是沿用既有命令邊界。
- 元件測試無法讓 jsdom 跑完 Ant Design 離場動畫，因此「已關閉但仍在 DOM」的案例
  以 Chromium 實測到的 `display: none` 對話框 DOM 重建；真實路徑由 e2e 覆蓋。
- 未處理票 13 的已連線結果節點後端契約，也未改動後端刪除 API。

## Review fixes (2026-11-27)

### B. Delete 守衛回歸

- 覆核發現 `liveSelectedIds` 會把「節點＋不可刪除的新增入口」多選過濾成單一節點，按下 Delete 誤刪節點。
- 改為以原始 `selectedIds.size === 1` 判斷，且該 id 必須存在於目前畫布集合（包含 UI 專屬的新增入口）。結構變更時才清理已消失的 id，新增入口保留在選取集合。
- 紅燈：`cd frontend; npx vitest run src/pages/ProjectInspectionWorkCanvas.test.tsx -t "節點與不可刪除的新增入口多選時"` → `AssertionError: expected [ { ... } ] to have a length of +0 but got 1`。
- 綠燈：同指令 → 1 passed；`npx vitest run src/pages/ProjectInspectionWorkCanvas.test.tsx` → 47 passed。

### C. 焦點測試品質

- 元件測試不再呼叫 `frame.focus()` 模擬焦點移動；改以真實 `user.click` 點擊節點的非輸入標籤表面，先斷言 textarea 失焦，再按 Delete 刪除。
- Playwright 流程不再呼叫 `operationText.blur()`，改點擊節點動作列的非輸入間隙讓文字離焦。
- 紅燈（移除強制 focus 且尚未改用 `user.click`）：同元件測試 → `AssertionError: expected <textarea> not to be <textarea>`。
- 綠燈：同元件測試 → 1 passed；`cd frontend; npx playwright test e2e/formal-inspection-tracer.spec.ts e2e/project-workspace-layout.spec.ts` → 8 passed。

### H. 命令邊界 wording

- spec 第 93 行與本票限制改為明示 Delete 是既有畫布命令，和其他刪除按鈕一樣受已儲存階段命令邊界限制；e2e 等待「已儲存」不是 Delete 專屬例外。

### 覆核後驗證

- `cd frontend; npx tsc --noEmit` → 無錯誤。
- `pnpm build` → 通過（僅既有 chunk 大小警告）。
- `cd frontend; npx vitest run src/pages/ProjectInspectionWorkCanvas.test.tsx` → 47 passed。
- `cd frontend; npx playwright test e2e/formal-inspection-tracer.spec.ts e2e/project-workspace-layout.spec.ts` → 8 passed。
