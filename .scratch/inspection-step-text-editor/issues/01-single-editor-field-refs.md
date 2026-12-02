# 01: 單一編輯器與欄位引用

**What to build:** 操作、結果與共用步驟節點的步驟文字改成單一編輯框，畫面看到的句子就是報告要輸出的句子。欄位引用在句中直接顯示目前的值，尚未填值時顯示欄位名稱並加上底色；點擊欄位後以小型 popover 修改值，句子立即更新。既有的文字內容與欄位引用必須完整載入並原樣存回。

**Blocked by:** None (can start immediately)

**Touches:** 節點文字編輯、token 字串與編輯器文件的轉換、i18n、元件測試、瀏覽器流程

**Status:** resolved

- [x] 操作、結果與共用步驟節點都不再出現多個文字輸入框與堆疊的欄位 chip，只剩一個編輯框。
- [x] 欄位引用在句中顯示目前的值；同一欄位出現多次時一起更新。
- [x] 欄位尚未填值時顯示欄位名稱，並以底色與虛線標示。
- [x] 點擊欄位引用開啟 popover，內含單一輸入框與欄位名稱提示；修改後句子立即更新並保存。
- [x] 舊專案的既有步驟文字載入後仍可完整編輯，存檔字串與載入前一致（未知或已失效的欄位 ID 不被丟棄）。
- [x] 段落與換行在載入與存檔之間無損保留。
- [x] 在編輯器內複製含欄位引用的文字再貼回，引用仍然有效；貼上的外部 HTML 降為純文字。
- [x] 編輯器內的復原與重做可用，且不影響畫布層的復原命令。
- [x] 既有圖號引用仍可顯示，先用現行樣式呈現，供票 02 升級。
- [x] 所有新增的提示與無障礙名稱由 i18n 提供；欄位原子有可讀名稱。
- [x] 先寫失敗測試並在票券記錄指令與輸出，再實作。

## Exclusions

- 不改圖號引用的顯示與合併規則（票 02）。
- 不改插入欄位與圖號的入口（票 03）。
- 不改節點寬度與高度行為（票 04）。
- 不改判定節點的問題與選項輸入。
- 不改後端文字格式、驗證或完成檢查。

## Red-first evidence

工作目錄 `frontend`。

1. 純轉換模組（`src/pages/inspectionStepText.test.ts`）先寫、先失敗：

```
> npx vitest run src/pages/inspectionStepText.test.ts

FAIL  src/pages/inspectionStepText.test.ts [ src/pages/inspectionStepText.test.ts ]
Error: Failed to resolve import "./inspectionStepText" from "src/pages/inspectionStepText.test.ts". Does the file exist?
 Test Files  1 failed (1)
      Tests  no tests
```

2. 編輯器元件（`src/pages/StepTextEditor.test.tsx`）先寫、先失敗：

```
> npx vitest run src/pages/StepTextEditor.test.tsx

FAIL  src/pages/StepTextEditor.test.tsx [ src/pages/StepTextEditor.test.tsx ]
Error: Failed to resolve import "./StepTextEditor" from "src/pages/StepTextEditor.test.tsx". Does the file exist?
 Test Files  1 failed (1)
      Tests  no tests
```

3. 換掉舊 textarea／chip 介面後，既有畫布測試依新介面重寫前先失敗：

```
> npx vitest run src/pages/ProjectInspectionWorkCanvas.test.tsx

 FAIL  src/pages/ProjectInspectionWorkCanvas.test.tsx > 檢測作業畫布操作與結果節點 > 操作節點直接編輯多行文字並可保存空白內容
TestingLibraryElementError: Unable to find an element with the placeholder text of: 尚未填寫操作內容
...
AssertionError: expected 0 to be greater than 0
 Test Files  1 failed (1)
      Tests  16 failed | 36 passed (52)
```

4. 瀏覽器流程第一次跑（新欄位流程已加入，舊的 `toBeDisabled` 斷言尚未更新）：

```
> $env:PLAYWRIGHT_PORT="8131"; npx playwright test e2e/formal-inspection-tracer.spec.ts

  x  1 [chromium] e2e\formal-inspection-tracer.spec.ts:455:1 正式垂直 tracer：...
    Error: expect(locator).toBeDisabled() failed
    Locator: locator('.inspection-canvas-node--step').getByLabel('操作內容')
    Expected: disabled
    Received: enabled
  1 failed
  7 passed
```

## Result

### 變更

依賴（只在 `frontend`）：

- `@tiptap/react@3.35.1`、`@tiptap/core@3.35.1`、`@tiptap/pm@3.35.1`，以及三個基底擴充
  `@tiptap/extension-document@3.35.1`、`@tiptap/extension-paragraph@3.35.1`、
  `@tiptap/extension-text@3.35.1`。沒有 starter kit。

新增模組：

- `src/pages/inspectionStepText.ts`：token 字串 <-> 編輯器文件的無損轉換。
  `stepTextToDoc` 以換行切段落、把 `f:`／`g:` token 轉成原子；`docToStepText` 反向
  組回完全相同的字串。未知 ID 原樣保留。
- `src/pages/inspectionStepTextNodes.ts`：`fieldRef`、`figureRef` 兩個 inline atom 節點
  （只存 ID、不可拆分、可選取）。
- `src/pages/inspectionStepTextViews.tsx`：欄位／圖號 node view 與提供作業內容的 React
  context。欄位原子顯示目前值；空值顯示欄位名稱並加底色與虛線；點擊開 Ant Design
  Popover（單一輸入框＋欄位名稱＋移除引用），輸入即時更新同一欄位的所有引用，失焦才
  走既有 `onFieldValueCommit` 儲存。圖號原子沿用現行 `inspection-figure-token` 樣式
  與「圖 N／尚未編號／圖號引用未解決」文字。
- `src/pages/StepTextEditor.tsx`：單一編輯器。段落＋文字＋兩個原子＋編輯器內
  undo/redo（`prosemirror-history` 與 `Mod-z`／`Shift-Mod-z`／`Mod-y` 快捷鍵）。打字
  留在編輯器內直到失焦才提交（沿用既有「一次輸入只存一次」行為）；插入、移除、貼上
  等離散命令立即提交並儲存。貼上時內部複製（含 `data-pm-slice`）保留原子；外部 HTML
  一律取純文字，純文字中的既有 token 仍解析為引用。游標在原子前後按 Backspace／Delete
  會整塊刪除原子。節點高度隨內容增長，不設內部捲動。

調整：

- `src/pages/InspectionWorkCanvas.tsx`：操作、結果、共用步驟節點改用 `StepTextEditor`；
  刪除舊的多 textarea／欄位 chip／圖號 chip 介面與其專用程式。`isTextEntryElement`
  把句子編輯器（含被聚焦的欄位原子按鈕）視為文字輸入區，畫布快速鍵維持不作用。
- `src/pages/inspectionFieldTokens.ts`：移除只服務舊介面的區段編輯函式
  （`insertFieldSegment`、`insertFigureSegment`、`removeFieldSegment`、
  `replaceTextSegment`）與其測試；token 解析、序列化與 ID 查詢保留。
- `src/i18n/zh-TW.ts`：新增欄位原子可讀名稱（含空值）、popover 提示、欄位值輸入提示、
  移除引用按鈕、圖號引用可讀名稱。
- `src/styles.css`：新增單一編輯器、欄位原子（一般／空值）、popover 樣式；移除舊
  textarea 與欄位 chip 樣式；圖號 chip 樣式保留。
- `src/test/setup.ts`：補 jsdom 缺少的 `Range`／`Node` 版面量測、`Selection.modify`、
  `scrollIntoView`、`elementFromPoint` 空實作，讓 ProseMirror 在元件測試中不會拋出
  未處理例外。

測試：

- 新增 `inspectionStepText.test.ts`（純轉換，6 個案例）與 `StepTextEditor.test.tsx`
  （13 個案例：值顯示、空值樣式、popover 單一輸入框、多處同步、失焦儲存、移除引用、
  圖號樣式、載入原樣存回、輸入、貼上多行、外部 HTML 降純文字、貼上 token、復原／重做、
  外部文字更新）。
- 更新 `ProjectInspectionWorkCanvas.test.tsx`、`ProjectInspectionWorkFields.test.tsx`、
  `ProjectInspectionWorkFigures.test.tsx`、`ProjectInspectionWorkTextInput.test.tsx`、
  `ProjectInspectionWorkCanvasToolbar.test.tsx` 的查詢與互動（角色＋無障礙名稱、
  contenteditable 的文字斷言、popover 內的欄位值輸入）。
- `e2e/formal-inspection-tracer.spec.ts`：主 tracer 加入「編輯共用步驟、插入欄位、
  填入欄位值、句子即時更新、複製貼上保留原子、復原後回到單一引用、重新載入後仍顯示
  欄位值」流程；Delete／文字焦點與 Ctrl+Z 的斷言改為 contenteditable 與編輯器層復原。

### 驗證指令與結果

工作目錄 `frontend`，Vitest 逐一執行：

```
npx vitest run src/pages/inspectionStepText.test.ts              -> 6 passed
npx vitest run src/pages/StepTextEditor.test.tsx                 -> 13 passed
npx vitest run src/pages/inspectionFieldTokens.test.ts           -> 6 passed
npx vitest run src/pages/inspectionFigureNumbers.test.ts         -> 8 passed
npx vitest run src/pages/ProjectInspectionWorkCanvas.test.tsx    -> 52 passed
npx vitest run src/pages/ProjectInspectionWorkFields.test.tsx    -> 13 passed
npx vitest run src/pages/ProjectInspectionWorkFigures.test.tsx   -> 7 passed
npx vitest run src/pages/ProjectInspectionWorkTextInput.test.tsx -> 10 passed
npx vitest run src/pages/ProjectInspectionWorkCanvasToolbar.test.tsx -> 18 passed（合併整合分支後 20 passed）
npx vitest run src/pages/ProjectInspectionWorkTab.test.tsx       -> 16 passed
npx vitest run src/pages/ProjectInspectionWorkDecision.test.tsx  -> 8 passed
npx vitest run src/pages/ProjectInspectionWorkCopy.test.tsx      -> 5 passed
npx vitest run src/pages/ProjectInspectionWorkScenarioLifecycle.test.tsx -> 8 passed
npx vitest run src/pages/ProjectInspectionWorkSidePanel.test.tsx -> 4 passed
npx vitest run src/pages/ProjectInspectionWorkTabNavigation.test.tsx -> 11 passed
npx vitest run src/pages/ProjectInspectionWorkFlowProblems.test.tsx -> 6 passed（合併整合分支後 8 passed）
npx vitest run src/pages/ProjectInspectionWorkCompletion.test.tsx -> 4 passed
```

型別與建置：

```
npx tsc --noEmit   -> 無輸出（通過）
pnpm build         -> vite build 完成（僅既有 chunk 大小警告）
```

瀏覽器（`PLAYWRIGHT_PORT=8131`，避免與其他 worktree 撞埠）：

```
$env:PLAYWRIGHT_PORT="8131"; npx playwright test e2e/formal-inspection-tracer.spec.ts
-> 8 passed (1.4m)
```

### 已知限制

- 圖號原子只沿用現行顯示與「整塊刪除」，沒有合併「如圖」、沒有圖號 popover 換圖／移除
  按鈕；依票 02 升級。
- 插入欄位與圖號的入口仍是節點下方的既有下拉選單；沒有 `/` 選單，也沒有票 03 的新增
  入口調整。
- 節點寬度仍為固定版面值；拖曳調寬與持久化屬票 04。
- 編輯器內 undo/redo 只存在該編輯器實例中；跨工作階段復原不在本次範圍，畫布層復原
  命令不受影響。
- 欄位值輸入時會即時更新整個句子（同一欄位多處一起變），因此每次按鍵會重繪畫布；句子
  文字本身的輸入仍維持本地草稿、失焦才提交。
- 元件測試環境（jsdom）沒有版面量測與 `Selection.modify`，已在測試 setup 補空實作；
  在 jsdom 先點擊 contenteditable 再打字會多出一個空段落，相關測試改以 `focus()` 取得
  焦點，真實瀏覽器行為由 Playwright 覆蓋。
- 內部複製貼上依賴 ProseMirror 的 `data-pm-slice` 剪貼簿標記；已由 Playwright 的複製
  貼上流程驗證。

## Comments

2026-12-02：依 `inspection-step-text-editor` spec 建立。
2026-12-02：完成單一編輯器、欄位原子與 token 轉換；尚未合併至整合分支。
2026-12-02：已將整合分支（`c7d90c2`，含票 05 流程問題 popover）合併回本票分支；合併後
重新執行型別檢查、建置、受影響 Vitest 與 `formal-inspection-tracer.spec.ts`，全部通過。

2026-12-03：整合驗證通過（typecheck、後端 pytest、前端完整 Vitest、build、E2E 44 passed），標為 resolved。
