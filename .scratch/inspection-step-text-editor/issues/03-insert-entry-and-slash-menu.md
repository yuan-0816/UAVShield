# 03: 插入入口與 `/` 選單

**What to build:** 步驟文字編輯框下方有「插入欄位」與「插入圖號」按鈕列，於游標位置插入對應引用；在句中行首或空白後輸入 `/` 也會開啟同樣內容的選單，並可用方向鍵、Enter 與 Esc 操作。選單可新增測項共用或情境專用欄位並立即插入。插入圖號前若游標前已存在「如圖」，先移除再插入，避免重複前綴。

**Blocked by:** 01

**Touches:** 節點按鈕列、`/` 選單、i18n、元件測試

**Status:** resolved

- [x] 編輯框下方有「插入欄位」與「插入圖號」兩個入口，插入位置為目前游標。
- [x] 「插入欄位」列出本節點可用的共用與情境專用欄位，以及兩個新增欄位選項。
- [x] 「插入圖號」列出本作業可引用的圖組。
- [x] 新增欄位後立即在游標位置插入該欄位的引用，不需離開節點。
- [x] 在行首或空白後輸入 `/` 開啟選單；選單內容與按鈕列一致。
- [x] 輸入 `1/2` 或 `http://` 等一般文字時不會開啟選單。
- [x] 選取選單項目後 `/` 被移除，並在該位置插入引用。
- [x] 選單支援上下鍵移動、Enter 選取、Esc 關閉，且有可讀的無障礙名稱。
- [x] 游標前已有「如圖」（可含尾隨空白）時，插入圖號不會產生重複的「如圖」。
- [x] 所有新增文字由 i18n 提供。
- [x] 先寫失敗測試並在票券記錄指令與輸出，再實作。

## Exclusions

- 不改欄位值的編輯方式（票 01）。
- 不改圖號的合併與編號規則（票 02）。
- 不改滑鼠右鍵或拖放插入。

## Red-first evidence

工作目錄 `frontend`。先寫測試，實作前執行；以下為當時的實際輸出。

1. 元件層：按鈕列只有單一「插入欄位」，`/` 選單不存在。

```
> npx vitest run src/pages/StepTextEditor.test.tsx

FAIL  src/pages/StepTextEditor.test.tsx > 插入入口與 / 選單 > 編輯框下方有插入欄位與插入圖號兩個入口
TestingLibraryElementError: Unable to find an accessible element with the role "button" and name "插入圖號"

FAIL  src/pages/StepTextEditor.test.tsx > 插入入口與 / 選單 > 在行首輸入 / 開啟有無障礙名稱的選單，內容與按鈕列一致
TestingLibraryElementError: Unable to find role="menu" and name="插入欄位或圖號"

FAIL  src/pages/StepTextEditor.test.tsx > 插入入口與 / 選單 > 選取選單項目後 / 被移除，並在該位置插入欄位引用
TestingLibraryElementError: Unable to find role="menu" and name="插入欄位或圖號"

FAIL  src/pages/StepTextEditor.test.tsx > 插入入口與 / 選單 > 選單支援上下鍵移動與 Enter 選取
TestingLibraryElementError: Unable to find role="menu" and name="插入欄位或圖號"

FAIL  src/pages/StepTextEditor.test.tsx > 插入入口與 / 選單 > Esc 關閉選單且不改動句子
TestingLibraryElementError: Unable to find role="menu" and name="插入欄位或圖號"

Tests  10 failed | 23 passed (33)
```

2. 畫布層：圖號仍只能從「插入欄位」的合併選單取得，沒有獨立的「插入圖號」。

```
> npx vitest run src/pages/ProjectInspectionWorkFigures.test.tsx

FAIL  src/pages/ProjectInspectionWorkFigures.test.tsx > 報告圖組 > 新增圖組、設定排列與圖說，並插入指向空圖組的未解決圖號引用
TestingLibraryElementError: Unable to find an accessible element with the role "button" and name "插入圖號"
 ❯ src/pages/ProjectInspectionWorkFigures.test.tsx:544:27

FAIL  src/pages/ProjectInspectionWorkFigures.test.tsx > 報告圖組 > 相鄰插入的圖號引用在畫布上合併顯示，刪除第一個後下一個補上如圖
Tests  2 failed | 6 passed (8)
```

3. 畫布層 `/` 選單測試第一次執行時，jsdom 不支援在 contenteditable 上使用 `{End}`；這是測試載具限制，先改成清空後重新輸入，選單本身缺失仍由第 1 項紅燈涵蓋。

```
> npx vitest run src/pages/ProjectInspectionWorkFields.test.tsx -t "在節點文字輸入 / 開啟選單"

Error: Not implemented. The result of this interaction is unreliable.
 ❯ setSelectionRange .../user-event/dist/esm/event/selection/setSelectionRange.js:26:38
 ❯ src/pages/ProjectInspectionWorkFields.test.tsx:700:5
Tests  1 failed | 13 skipped (14)
```

4. 瀏覽器層第一次以新流程執行（已加入按鈕列與 `/` 選單斷言）。此時發現點擊選單項目會先讓編輯器失焦，`onBlur` 立刻關閉選單，選單項目點不到：

```
> $env:PLAYWRIGHT_PORT="8134"; npx playwright test e2e/formal-inspection-tracer.spec.ts --grep "正式垂直 tracer"

TimeoutError: page.waitForResponse: Timeout 20000ms exceeded while waiting for event "response"
Error: locator.click: Test ended.
Call log:
  - waiting for locator('.ant-dropdown-menu:visible').getByText('圖 6.1.1-1', { exact: true })
1 failed
```

## Result

### 變更

- `src/pages/StepTextEditor.tsx`
  - 編輯框下方改為按鈕列：「插入欄位」列出可用欄位與兩個新增欄位選項；
    「插入圖號」只列出本作業可引用的圖組。結果節點沒有圖號情境時不顯示圖號按鈕，
    維持原本「圖號只在允許的節點」規則。
  - 新增 `/` 選單：只在段落開頭或空白後、游標前正好是 `/` 時開啟；選單內容依序為
    欄位、圖號、新增欄位。選單有 `role="menu"` 與 i18n 無障礙名稱「插入欄位或圖號」，
    項目為 `menuitem`。
  - 鍵盤：選單開啟時 Up/Down 移動、Enter 選取、Esc 關閉；選取後先刪除 `/` 再插入引用。
  - 插入圖號前，若游標前文字以「如圖」加尾隨空白結尾，先刪除該段文字，按鈕列與
    `/` 選單共用同一段邏輯。
  - 編輯器失焦不再直接關閉 `/` 選單，改為文件層 `mousedown` 判斷是否點在選單外，
    避免點選單項目時因先失焦而點不到。
- `src/i18n/zh-TW.ts`：新增 `fields.slashMenuLabel`、`fields.slashFieldsGroup`、
  `fields.slashCreateGroup`、`figures.insert`、`figures.slashFiguresGroup`、
  `figures.emptyOptions`。
- `src/styles.css`：新增按鈕列、`/` 選單、選單項目與作用中項目樣式；節點內容容器改為
  `position: relative` 讓選單貼齊游標。
- `src/pages/StepTextEditor.test.tsx`：新增 12 個案例（兩個入口、游標插入、重複如圖、
  行首與空白後觸發、`1/2` 與 `http://` 不觸發、選單選取移除 `/`、圖號選取移除如圖、
  上下鍵與 Enter、Esc、情境欄位選項、選單內新增欄位後立即插入）。
- `src/pages/ProjectInspectionWorkFigures.test.tsx`、`src/pages/ProjectInspectionWorkFields.test.tsx`：
  圖號改走「插入圖號」，並新增畫布層 `/` 選單插入案例。
- `frontend/e2e/formal-inspection-tracer.spec.ts`：圖號入口改為「插入圖號」；垂直 tracer
  加入手動輸入「如圖」後插入不得重複、`1/2` 不開選單、空白後 `/` 開啟選單、
  ArrowDown/ArrowUp、Esc 關閉，以及從 `/` 選單插入相鄰圖號。

### 驗證指令與結果

```
pnpm install                                                       -> Done（411 packages）
npx vitest run src/pages/StepTextEditor.test.tsx                   -> 33 passed
npx vitest run src/pages/ProjectInspectionWorkFields.test.tsx      -> 14 passed
npx vitest run src/pages/ProjectInspectionWorkFigures.test.tsx     -> 8 passed
npx vitest run src/pages/ProjectInspectionWorkTextInput.test.tsx   -> 10 passed
npx vitest run src/pages/ProjectInspectionWorkCanvas.test.tsx      -> 52 passed
npx tsc --noEmit                                                   -> 無輸出（通過）
pnpm build                                                         -> vite build 完成（僅既有 chunk 大小警告）
pnpm --filter uavshield-frontend lint                              -> 通過
$env:PLAYWRIGHT_PORT="8134"; npx playwright test e2e/formal-inspection-tracer.spec.ts
                                                                   -> 8 passed (1.3m)
```

### 已知限制

- `/` 選單的鍵盤操作在元件層有 Up/Down/Enter/Esc 測試；瀏覽器層驗證 Esc 與上下鍵
  不破壞句子，圖號選取以滑鼠點擊完成。
- 選單目前沒有虛擬捲動；圖組很多時選單以 `max-height` 內部捲動，沒有搜尋或分頁。
- 編輯器忙碌（`blocked`）時按鈕列停用，但 `/` 選單仍可因輸入而出現；選取後會照常
  立即儲存，未另外以 `blocked` 阻擋。
- 只重新執行受影響的 Vitest 檔案，未執行完整前端套件。
- `pnpm --filter uavshield-frontend format:check` 的既有警告不在本次變更範圍。

## Comments

2026-12-02：依 `inspection-step-text-editor` spec 建立。

2026-12-03：整合驗證通過（typecheck、後端 pytest、前端完整 Vitest、build、E2E 44 passed），標為 resolved。
