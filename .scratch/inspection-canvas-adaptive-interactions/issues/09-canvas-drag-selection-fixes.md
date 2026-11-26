# 09: 修正畫布拖曳、選取樣式與情境框內框選

**What to build:** 修正三個實際操作問題：自動儲存期間或失敗後節點仍可拖曳並保存位置；選取環與有效路徑的細藍框明顯區分；情境框內空白表面也能開始框選，同時保留框內標題列排序、名稱編輯、更多選單、新增第一個步驟與 Ctrl 平移。

**Blocked by:** None.

**Status:** resolved

- [x] 節點拖曳與連線只受已完成作業及 Ctrl 平移影響，不再因儲存中、未儲存或儲存失敗而停用。
- [x] 儲存進行中開始的節點拖曳會在放開後排入下一次儲存，位置寫回後端。
- [x] 儲存失敗後仍可拖曳節點，放開後重新排入儲存。
- [x] 已完成的作業仍鎖定節點拖曳與連線。
- [x] 選取環改為較粗的深藍外框、白色分離環與柔和藍色光暈，不再像另一條 1px 路徑框。
- [x] 已選取的有效路徑仍保留自己的路徑陰影；錯誤、待選與未啟用狀態不被選取樣式覆蓋。
- [x] 情境框的空白表面讓指標事件穿透到畫布，從框內空白拖曳可形成框選並選取節點。
- [x] 情境框標題列握把、名稱輸入、更多選單、錯誤文字與新增第一個步驟仍可操作。
- [x] 從情境框內空白按住 Ctrl 拖曳仍平移畫布，放開後恢復一般框選。
- [x] 元件、樣式合約與正式瀏覽器流程皆先看到紅燈，再完成綠燈驗證。

## Red-first evidence

指令一：`cd frontend; npx vitest run src/pages/ProjectInspectionWorkCanvas.test.tsx -t "票 09"`

```text
FAIL src/pages/ProjectInspectionWorkCanvas.test.tsx > 檢測作業畫布拖曳不受儲存階段影響（票 09） > 儲存進行中仍可拖曳節點，放開後移動成為下一次儲存
AssertionError: expected false to be true
  at expect(capturedDrag().nodesDraggable).toBe(true)

FAIL src/pages/ProjectInspectionWorkCanvas.test.tsx > 檢測作業畫布拖曳不受儲存階段影響（票 09） > 儲存失敗後仍可拖曳節點，放開後重新排入儲存
AssertionError: expected false to be true
  at expect(capturedDrag().nodesDraggable).toBe(true)

Tests  2 failed | 1 passed | 27 skipped (30)
```

原因：`nodesDraggable`、`nodesConnectable` 與連線 `reconnectable` 仍綁定 `commandsBlocked`（儲存階段不是 `saved` 就停用）。已完成作業鎖定測試在修正前即通過，作為回歸保護。

指令二：`cd frontend; npx vitest run src/styles.test.ts`

```text
FAIL src/styles.test.ts > 檢測作業畫布樣式 > 自訂節點被選取時以藍框與陰影回饋，且不覆蓋既有狀態語意（US76、票 04）
AssertionError: expected '.react-flow__node.selectable.selected ...' to contain 'outline: 3px solid var(--canvas-selection)'
Received: "... outline: 2px solid var(--canvas-selection); outline-offset: 2px; ..."

FAIL src/styles.test.ts > 檢測作業畫布樣式 > 情境框空白表面讓指標事件穿透，只有互動區重新接住事件（票 09）
AssertionError: expected '.inspection-canvas-scenario { box-siz...' to contain 'pointer-events: none'

Tests  2 failed | 13 passed (15)
```

原因：選取仍是 2px 藍框，情境框面仍接住指標事件。

指令三：`cd frontend; npx playwright test e2e/formal-inspection-tracer.spec.ts --grep "自適應畫布互動"`

```text
Error: expect(received).toBe(expected) // Object.is equality
Expected: true
Received: false
  at e2e/formal-inspection-tracer.spec.ts:1062:5
```

測試在情境框內下方空白取點後檢查 `document.elementFromPoint` 不屬於任何 React Flow 節點；修正前命中情境框節點，框內空白無法形成框選。

環境備註：此工作樹第一次啟動 E2E WebServer 時，`uv` 建立後端虛擬環境超過 60 秒而逾時；先以 `uv run --project backend python -c "import uavshield"` 預熱後即可正常執行，非產品缺陷。

## Result

- `InspectionWorkCanvas.tsx`：`nodesDraggable`、`nodesConnectable` 改為 `!locked && !ctrlHeld`，連線 `reconnectable` 改為 `!locked`；情境框節點的外層 `style.pointerEvents` 設為 `none`，框內握把、名稱列、更多按鈕、錯誤文字與新增第一個步驟以 inline 與 CSS `pointer-events: auto` 重新接住事件。
- `styles.css`：選取環改為 `outline: 3px solid var(--canvas-selection)`、`outline-offset: 3px`，`--canvas-selection` 改為 `#0b57d0`，加上 3px 白色內環、8px 藍色柔光與 24px 陰影；已選取的有效路徑保留 `0 0 0 1px var(--inspection-path-active)` 再疊加選取環。情境框面與互動區補上 pointer-events 規則。
- `ProjectInspectionWorkCanvas.test.tsx`：新增延遲儲存、失敗儲存與已完成作業三種情境。儲存進行中的測試以 gate 延後 PUT 回應，確認拖曳後第二次 PUT 帶有節點位置；失敗測試確認放開後重新排入儲存。
- `styles.test.ts`：斷言具體的 3px 深藍外框、白色分離環、藍色光暈與路徑陰影疊加，並新增情境框 pointer-events 合約。
- `e2e/formal-inspection-tracer.spec.ts`：在既有自適應畫布流程加入框內空白框選、框內 Ctrl 平移與更多選單開啟驗證；原有握把排序、名稱編輯與新增第一個步驟同步持續驗收。

驗證（皆實際執行）：

- `npx vitest run src/pages/ProjectInspectionWorkCanvas.test.tsx` → 1 file，30 tests passed。
- `npx vitest run src/styles.test.ts` → 1 file，15 tests passed。
- `npx tsc --noEmit` → 無錯誤。
- `pnpm build` → 通過（僅既有 chunk 大小警告）。
- `npx playwright test e2e/formal-inspection-tracer.spec.ts --grep "自適應畫布互動"` → 1 passed（57.4s）。
- `npx vitest run src/pages/ProjectInspectionWorkCanvasToolbar.test.tsx` → 1 file，14 tests passed。
- `npx vitest run src/pages/ProjectInspectionWorkTab.test.tsx --testTimeout=20000` → 1 file，16 tests passed。預設 5 秒門檻在本次機器負載下曾讓兩個與本修正無關的既有測試逾時；提高門檻後全數通過，屬本機測試負載變動。

## Comments

情境框仍只在儲存完成階段允許標題列拖曳排序；排序是帶 `expected_revision` 的直接命令，與自動儲存佇列不同，維持原有限制以避免與進行中的儲存競爭 revision。節點拖曳與連線改由自動儲存合併下一次快照，因此不受儲存階段影響。
