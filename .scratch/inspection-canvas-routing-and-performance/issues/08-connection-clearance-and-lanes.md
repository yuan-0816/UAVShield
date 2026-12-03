# 08: 連線加大淨空與平行分道

**What to build:** 連線與操作、判斷、結果、共用步驟卡片的淨空從 8px 加大到 16px。已建立的連線不能和其他連線走在同一段上；平行路段保持約 8px 間距。多條線共用起點或終點時，允許在端點附近匯集，匯集範圍以外的路段才要求分開。框內與外層連線都適用，拖曳時即時重算。

**Blocked by:** None (can start immediately)

**Status:** resolved

- [ ] 連線與卡片保持約 16px 淨空，不進入卡片或卡片的擴張區域。
- [ ] 兩條已建立的連線沒有共線重疊的線段；平行路段至少相隔約 8px。
- [ ] 共用起點或終點附近允許匯集；匯集範圍以外的路段仍保持分開。
- [ ] 框內與外層連線都套用相同規則。
- [ ] 拖曳節點或情境框時，相關連線即時重新分道；其他連線不重算。
- [ ] 沒有 16px 淨空時先退 0px，再退最短直角路徑；任何情況都不移動節點。
- [ ] 幾何測試涵蓋淨空、共線、平行間距與共用端點；瀏覽器測試抽樣多條實際路徑，確認沒有共線重疊且都在卡片外。
- [ ] 65 節點 benchmark 的拖曳與平移 p95 仍不超過 33ms，且沒有超過 100ms 的影格。

## Red-first evidence

### 16px 淨空（Vitest）

先把既有繞線測試的預期從 8px 改成 16px，尚未改實作：

```powershell
cd frontend
pnpm exec vitest run src/pages/inspectionCanvasRouting.test.ts
```

失敗輸出（節錄）：

```text
× 避開擴張 16px 的卡片，從右側離開並由左側進入
AssertionError: expected 8 to be 16
× 路徑留在指定範圍內，遇到整排障礙時繞行
AssertionError: segment 1 crosses {"x":80,"y":20,"width":40,"height":60} at clearance 16: expected true to be false
Test Files  1 failed (1)
Tests  2 failed | 8 passed (10)
```

### 共線、平行分道與共用端點（Vitest）

加入五條多連線測試後，實作尚未提供 `routeOrthogonalPaths`：

```powershell
pnpm exec vitest run src/pages/inspectionCanvasRouting.test.ts
```

失敗輸出（節錄）：

```text
× 同一組障礙下兩條線不共線，平行路段至少相隔 8px
× 不同端點但同一條線時仍會分道，不會整段重疊
× 共用來源時只在端點匯集範圍內重疊，離開後立即分開
× 共用目標時只在端點匯集範圍內重疊，離開後立即分開
× 同一組輸入產生相同的分道結果
TypeError: routeOrthogonalPaths is not a function
Test Files  1 failed (1)
Tests  7 failed | 8 passed (15)
```

### 實際 SVG 路徑抽樣（Playwright）

以最終測試資料、暫時 `git stash` 掉實作變更後執行：

```powershell
cd frontend
$env:PLAYWRIGHT_PORT=8181
npx playwright test e2e/formal-inspection-tracer.spec.ts -g "多條已建立連線"
```

失敗輸出（節錄）：

```text
Error: 連線沒有保持 16px 淨空：
[{"edge":"conn-decision-b","card":"op-a"}, ...]
expect(received).toEqual(expected)
- Expected  -    1
+ Received  +  198
Test Files  1 failed
1 failed
```

失敗原因不是測試資料或選取器：舊繞線只保留 8px，`conn-decision-b` 實際路徑進入 `op-a` 卡片外 15.5px 的抽樣範圍。

## Result

**Status:** resolved（未結案）

### 做法

- 連線淨空常數改為 `ROUTE_CLEARANCE = 16`，情境框的繞線邊界同步使用同一常數。
- 新增 `routeOrthogonalPaths`：同一個情境或同一組外層連線依連線 id 穩定排序，逐條繞線並保留已完成的線段。
  - 後續連線遇到平行且重疊的既有線段時，只能走至少 `ROUTE_LANE_SEPARATION = 8` 的分道，或垂直穿越。
  - 起點與終點 stub 只在共用同一個連接點時允許重疊，且重疊長度限制在 `ROUTE_CONVERGENCE_RADIUS = 16` 內。
  - 每條線仍依序退回 16px、0px、最短直角路徑；節點位置永遠不動。
- 版面計算 `scenarioConnectionBounds` 回傳同一輪的路徑點，畫布直接平移使用，不再重複繞線第二次；外層連線也走同一個多線繞線函式。
- 邊資料以路徑內容字串作為快取鍵，路徑沒變時沿用舊 `data` 與 edge identity；拖曳只重算簽章變動的情境與受影響的外層連線。
- 未實作交叉斷口（票 09 範圍）。

### 變更檔案

- `frontend/src/pages/inspectionCanvasRouting.ts`
- `frontend/src/pages/inspectionCanvasRouting.test.ts`
- `frontend/src/pages/inspectionCanvasLayout.ts`
- `frontend/src/pages/inspectionCanvasLayout.test.ts`
- `frontend/src/pages/InspectionWorkCanvas.tsx`
- `frontend/e2e/formal-inspection-tracer.spec.ts`
- `.scratch/inspection-canvas-routing-and-performance/issues/08-connection-clearance-and-lanes.md`

### 驗證指令與結果

```powershell
cd frontend
pnpm exec vitest run src/pages/inspectionCanvasRouting.test.ts
# 15 passed

pnpm exec vitest run src/pages/inspectionCanvasLayout.test.ts
# 45 passed

pnpm exec vitest run src/pages/inspectionCanvasAutoLayout.test.ts
# 14 passed

pnpm exec vitest run src/pages/ProjectInspectionWorkCanvas.test.tsx
# 53 passed

pnpm exec vitest run src/pages/ProjectInspectionWorkDecision.test.tsx
# 8 passed
```

```powershell
npx tsc --noEmit
# no output

pnpm build
# tsc --noEmit + vite build 成功

pnpm lint
# backend ruff、frontend eslint、prettier 全部通過
```

```powershell
$env:PLAYWRIGHT_PORT=8181
npx playwright test e2e/formal-inspection-tracer.spec.ts
# 14 passed (1.7m)
```

### Benchmark

指令：

```powershell
cd frontend
$env:PLAYWRIGHT_PORT=8182
npx playwright test -c perf/playwright.config.ts

$env:PLAYWRIGHT_PORT=8183
npx playwright test -c perf/playwright.config.ts
```

| run | 動作 | p50 | p95 | max | >16.7 | >33 | >50 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 8182 | 拖曳 40 moves | 16.7 | 16.7 | 16.8 | 37 | 0 | 0 |
| 8182 | Ctrl 平移 | 16.7 | 16.7 | 50.0 | 89 | 2 | 0 |
| 8183 | 拖曳 40 moves | 16.7 | 16.8 | 100.0 | 182 | 13 | 3 |
| 8183 | Ctrl 平移 | 16.7 | 16.8 | 33.4 | 80 | 4 | 0 |

兩次都符合拖曳與平移 p95 <= 33ms、沒有超過 100ms 的影格。樣本維持 65 nodes、63 edges、56 editors、4 figure groups、6 images、6 scenario frames。

### 已知限制

- 分道採穩定順序的逐條配置；同一組內某一條線改道時，排序在後且路徑真的改變的線會一起更新。路徑內容沒變的 edge 仍沿用舊 identity。
- 不同連接點的終端 stub 若被既有連線擋住，16px 會退回 0px；0px 仍無路才會用最短直角路徑。這是票面要求的退回順序，不保證退回後仍保有 16px。
- 外層連線群組只要任何卡片或情境框矩形變動就會重新計算；路徑未變的線仍保留 identity，但計算本身會發生。
- 交叉斷口尚未實作，留給票 09。
- 瀏覽器抽樣的淨空門檻用 15.5px、平行間距用 7.5px，容許 SVG 取樣與圓角誤差；幾何單元測試使用精確的 16px 與 8px。
## Comments

2026-12-03：合併並驗證通過（ef4a4e9；routing 15 passed、layout 45 passed、auto layout 14 passed、canvas 53 passed、tracer E2E 14 passed；16px 淨空、平行 8px 分道）。標為 resolved。
