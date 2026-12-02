# 02: 圖號引用、合併規則與新圖號格式

**What to build:** 步驟文字中的圖號引用顯示為「如圖6.2.1-1」；相鄰的圖號引用合併成「如圖6.2.1-1、6.2.1-2」，其中「如圖」只出現一次、「、」由系統補上。刪除同一組的第一個圖號後，下一個自動接上「如圖」；點擊圖號可換圖或移除，圖組失效時以紅色標示。圖號本身由流水號改為「測項編號-序號」，前端投影與後端回應一致。圖組本身的管理功能不變。

**Blocked by:** 01

**Touches:** 圖號原子、圖號投影（前端與後端）、瀏覽器流程

**Status:** resolved

- [x] 圖號引用顯示「如圖」加上目前的圖號，例如 `如圖6.2.1-1`。
- [x] 兩個以上緊鄰的圖號引用合併成同一組，例如 `如圖6.2.1-1、6.2.1-2`；三個以上亦同。
- [x] 圖號之間只要存在任何文字、空白或換行，就分成不同組，各自帶「如圖」。
- [x] 刪除同一組的第一個圖號後，下一個圖號自動成為該組開頭並顯示「如圖」。
- [x] 刪除圖號時整個原子一起消失，不會留下半個號碼。
- [x] 點擊圖號開啟選單，可換成同一作業的其他圖組，或移除該引用。
- [x] 圖組尚未編號或引用失效時顯示紅色提示，句子其餘內容不變。
- [x] 圖號格式為「測項編號-序號」，序號在同一份檢測對象作業內從 1 開始，依共用步驟、各參與情境有效路徑的順序計算，只有非空圖組取得號碼。
- [x] 前端投影與後端回應產生相同的圖號；重排、刪除圖組或新增圖片後句子自動更新。
- [x] 「如圖」與「、」只出現在畫面，不寫入儲存字串；存檔仍只有圖號引用。
- [x] 「如圖」與其後的號碼不可斷行，「、」不得出現在行首。
- [x] 圖組的新增、刪除、排序、圖說、照片、排列方式、圖片編輯與資料結構都不變。
- [x] 先寫失敗測試並在票券記錄指令與輸出，再實作。

## Exclusions

- 不改插入入口與 `/` 選單（票 03）。
- 不改節點寬度（票 04）。
- 不改圖組管理介面與圖片編輯。
- 不改報告產生器。

## Red-first evidence

工作目錄 `frontend`（後端在專案根目錄）。

1. 新增 pure 合組測試，模組尚未存在：

```
> npx vitest run src/pages/inspectionFigureRuns.test.ts

FAIL  src/pages/inspectionFigureRuns.test.ts
Error: Failed to resolve import "./inspectionFigureRuns" from
"src/pages/inspectionFigureRuns.test.ts". Does the file exist?
Test Files  1 failed (1)
     Tests  no tests
```

2. 圖號格式改為「測項編號-序號」，舊投影回傳流水號：

```
> npx vitest run src/pages/inspectionFigureNumbers.test.ts

AssertionError: expected { g3: '1', g4: '2', g6: '3' } to deeply equal
{ g3: '6.2.1-1', g4: '6.2.1-2', g6: '6.2.1-3' }
Test Files  1 failed (1)
     Tests  5 failed | 4 passed (9)
```

3. 元件層：合組、補「如圖」、換圖、紅色標示與存檔字串：

```
> npx vitest run src/pages/StepTextEditor.test.tsx

Unable to find an element with the text: 6.2.1-1
FAIL  src/pages/StepTextEditor.test.tsx > 單一富文字步驟編輯器 > 既有圖號引用顯示如圖加上目前圖號
Test Files  1 failed (1)
     Tests  9 failed | 12 passed (21)
```

4. 後端投影仍是流水號：

```
> uv run --project backend pytest backend/tests/test_inspection_work_figures.py -q

E  AssertionError: assert {'group-x': '1'} == {'group-x': '6.1.1-1'}
FAILED backend/tests/test_inspection_work_figures.py::test_figure_groups_round_trip_with_usages_and_live_figure_numbers
FAILED backend/tests/test_inspection_work_figures.py::test_figure_numbers_follow_shared_steps_scenario_order_and_effective_path
FAILED backend/tests/test_inspection_work_figures.py::test_figure_structure_and_reference_validation
3 failed
```

5. 瀏覽器流程：圖組標頭仍顯示舊流水號：

```
> $env:PLAYWRIGHT_PORT="8133"; npx playwright test e2e/formal-inspection-tracer.spec.ts --grep "正式垂直 tracer"

Error: expect(locator).toHaveText(expected) failed
Locator:  locator('.inspection-canvas-node--operation').locator('.inspection-figure__number')
Expected: "圖 6.1.1-1"
Received: "圖 1"
1 failed
```

## Result

### 變更

- 新增 `src/pages/inspectionFigureRuns.ts`：`figureRunPosition` 判斷單一原子的前後
  是否為圖號原子；`figureRunPositions` 對一段文件內容回傳每個節點的分組位置。
  只依相鄰關係分組，文字、空白、換行、欄位原子都會切開。
- `src/pages/inspectionFigureNumbers.ts`：抽出 `figureNumberOrder`（共用步驟 →
  參與情境有效路徑、只收非空圖組），`figureNumbers(structure, testItemId)` 依序產生
  `{測項編號}-{序號}`；未解決引用改用同一份順序判斷，不再產生暫時流水號。
- `src/pages/inspectionStepTextViews.tsx`：圖號原子改為按鈕，顯示「如圖」＋圖號；
  以 `editor.on("transaction")` 追蹤兄弟節點變化，刪除同組第一個原子後下一個自動
  補上「如圖」。前綴與號碼同屬 `white-space: nowrap` 的原子外層，「、」畫在前一個
  原子的尾端；只有兩個相鄰且都有圖號時才補「、」。點擊開 Ant Design Popover，
  列出本作業所有圖組（顯示 `如圖{圖號}`，未編號沿用原標籤）與移除引用；換圖後立即
  序列化儲存。未編號或失效圖組以紅色 chip 呈現。
- `src/pages/InspectionWorkCanvas.tsx`、`src/pages/ProjectInspectionWorkTab.tsx`：
  畫布新增 `testItemId` 屬性並傳入圖號投影。
- `src/i18n/zh-TW.ts`：新增 `referenceNumber`、`prefix`、`separator`、`referenceTitle`；
  既有 `referenceLabel`、`removeReference` 沿用。
- `src/styles.css`：圖號 chip 與「如圖／、」間距、首尾 padding、換圖選單按鈕、
  未解決狀態（提高 specificity 以壓過主題覆寫）。
- 後端 `service.py`：抽出 `figure_number_order`，`figure_numbers(work, test_item_id)`
  產生相同格式與順序；完成檢查改用順序集合；`_work_response` 傳入測項編號。
- 測試：
  - 新增 `inspectionFigureRuns.test.ts`（8 案例：緊鄰、三個以上、文字、空白、
    換行、欄位原子、刪除第一個、非圖號節點）。
  - `inspectionFigureNumbers.test.ts` 改為新格式並新增前後端順序／格式一致性案例。
  - `StepTextEditor.test.tsx` 新增 9 個圖號案例（合組、三個以上、切組、換行、刪除
    第一個、換圖、未編號紅色、畫面字串不進儲存、同一個 nowrap 單位）。
  - `ProjectInspectionWorkFigures.test.tsx` 更新圖號斷言，新增畫布層「相鄰插入合併、
    刪除第一個補如圖」案例。
  - `test_inspection_work_figures.py` 更新為 `6.1.1-N`。
  - `formal-inspection-tracer.spec.ts` 更新圖組標頭與引用斷言，加入「合併、單一
    如圖、nowrap、尾隨、附在前一原子、點擊移除後下一個補如圖、重新載入」流程。

### 驗證指令與結果

```
pnpm install                                                    -> Done（411 packages）
npx vitest run src/pages/inspectionFigureRuns.test.ts           -> 8 passed
npx vitest run src/pages/inspectionFigureNumbers.test.ts        -> 9 passed
npx vitest run src/pages/StepTextEditor.test.tsx                -> 21 passed
npx vitest run src/pages/ProjectInspectionWorkFigures.test.tsx  -> 8 passed
npx vitest run src/pages/ProjectInspectionWorkCanvas.test.tsx   -> 52 passed
npx vitest run src/pages/ProjectInspectionWorkTextInput.test.tsx -> 10 passed
npx vitest run src/pages/ProjectInspectionWorkTab.test.tsx      -> 16 passed
npx tsc --noEmit                                                -> 無輸出（通過）
pnpm build                                                      -> vite build 完成（僅既有 chunk 大小警告）
uv run --project backend pytest backend/tests/test_inspection_work_figures.py -q    -> 13 passed
uv run --project backend pytest backend/tests/test_inspection_work_completion.py -q -> 37 passed
uv run --project backend pytest backend/tests/test_inspection_work_copy.py -q       -> 13 passed
pnpm --filter uavshield-frontend lint                           -> 通過
uv run --project backend ruff check backend                     -> All checks passed
uv run --project backend ruff format --check backend            -> 111 files already formatted
$env:PLAYWRIGHT_PORT="8133"; npx playwright test e2e/formal-inspection-tracer.spec.ts
                                                                -> 8 passed (1.6m)
```

`pnpm --filter uavshield-frontend format:check` 仍回報兩個本次未修改的既有檔案：
`e2e/project-workspace-layout.spec.ts`、`src/pages/ProjectInspectionWorkCanvasToolbar.test.tsx`。

### 已知限制

- 「如圖」與「、」純屬畫面呈現，沒有寫入資料；畫布複製節點時仍只有 `⟨g:...⟩`
  token。使用者若先手動輸入「如圖」再插入圖號，仍會看到重複前綴，該修正屬票 03
  （插入入口與 `/` 選單）。
- 同一組相鄰引用中若混有已編號與未編號的圖組，未編號者以紅色提示取代號碼且不帶
  「如圖」，其後的已編號原子會自成新組；此情況不在本次測試涵蓋。
- 圖組標頭本身仍顯示「圖 6.1.1-1」（沿用 `number` 資源），圖組管理介面、圖說、
  照片、排列與圖片編輯皆未變動。
- 未執行完整前端 Vitest 套件（依指示逐一執行受影響檔案）；其他未涉及圖號的
  測試未重新執行。
- Prettier 全專案檢查的兩個既有警告不在本次變更範圍。

## Comments

2026-12-02：依 `inspection-step-text-editor` spec 建立。使用者確認圖組功能不動，僅調整圖號編號規則與引用顯示。

2026-12-03：整合驗證通過（typecheck、後端 pytest、前端完整 Vitest、build、E2E 44 passed），標為 resolved。
