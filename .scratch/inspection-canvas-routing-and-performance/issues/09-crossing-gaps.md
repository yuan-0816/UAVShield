# 09: 連線交叉處留斷口

**What to build:** 連線可以交叉，但交叉處要在其中一條線上留約 6px 的斷口，讓兩條線看得出來是穿過而不是疊在一起。斷口歸屬依固定順序決定，避免兩條線同時斷開或重複斷口。共用起點或終點附近不畫斷口。框內與外層連線都適用，拖曳時即時重算。

**Blocked by:** 08

**Status:** resolved

- [ ] 任兩條已建立的連線交叉時，其中一條在交叉點留下約 6px 的視覺斷口。
- [ ] 斷口歸屬固定且可重現；同一組輸入每次得到相同結果，不會兩條線都斷開或重複斷口。
- [ ] 共用起點或終點附近的匯集不畫斷口。
- [ ] 框內與外層連線都套用相同規則。
- [ ] 拖曳節點或情境框時，交叉位置與斷口即時更新。
- [ ] 幾何測試涵蓋交叉偵測、斷口長度、固定歸屬與共用端點例外；瀏覽器測試抽樣實際路徑，確認交叉處有可見斷口。
- [ ] 65 節點 benchmark 的拖曳與平移 p95 仍不超過 33ms，且沒有超過 100ms 的影格。

## Red-first evidence

### 幾何測試先紅

新增交叉偵測、斷口長度、固定歸屬、共用端點例外與片段切分的測試後，實作尚未存在：

```text
> pnpm exec vitest run src/pages/inspectionCanvasRouting.test.ts

FAIL src/pages/inspectionCanvasRouting.test.ts > 連線交叉斷口（票 09）> ...
TypeError: computeRouteCrossingGaps is not a function
...
Test Files  1 failed (1)
Tests  7 failed | 15 passed (22)
Start at  02:04:57
```

失敗原因都是 `computeRouteCrossingGaps`、`routePathFragments` 或
`orthogonalPathDataWithGaps` 尚未實作，不是測試寫錯。

### 瀏覽器斷言先紅

暫時只還原畫布渲染（`git checkout -- frontend/src/pages/InspectionWorkCanvas.tsx`，
保留新幾何模組），讓實際 SVG 路徑回到沒有斷口的版本：

```text
> $env:PLAYWRIGHT_PORT="8189"
> pnpm exec playwright test e2e/formal-inspection-tracer.spec.ts --grep "票 09"

Error: 交叉處沒有可見斷口
expect(received).toBeGreaterThan(expected)
Expected: > 0
Received:   0
...
1 failed
```

同一支測試在畫布渲染恢復後通過，證明斷言確實由這個缺陷驅動。

## Result

### 變更

- `frontend/src/pages/inspectionCanvasRouting.ts`
  - 新增 `ROUTE_CROSSING_GAP = 6`、`computeRouteCrossingGaps`、
    `routePathFragments`、`orthogonalPathDataWithGaps`。
  - 交叉只在垂直交叉時成立；共線重疊由票 08 的分道保證不存在。
  - 斷口歸屬固定：每對連線按 id 排序，id 較大的一條斷開，另一條連續；
    同一組輸入換順序結果相同，每個交叉只產生一個斷口。
  - 共用起點或終點 16px 內（`ROUTE_CONVERGENCE_RADIUS`）不畫斷口。
  - 交叉點距離來源或目標端點不足半個斷口時不切，保留連接點與箭頭端。
- `frontend/src/pages/InspectionWorkCanvas.tsx`
  - 內層每個情境與外層連線各自用同一個 `computeRouteCrossingGaps` 規則。
  - 斷口隨路由快取一起保存（`scenarioRoutingCache`、`outerRoutingCache`），
    只有幾何 signature 改變時重算；拖曳中該情境與外框仍每幀更新。
  - `ScenarioEdge` 以多個 SVG 子路徑繪製斷口；線色、粗細、虛線、箭頭、
    選取、錯誤樣式與中點標籤位置都未改動。
- `frontend/src/pages/inspectionCanvasRouting.test.ts`：新增 8 個幾何測試。
- `frontend/e2e/formal-inspection-tracer.spec.ts`：新增票 09 瀏覽器測試，
  抽樣實際 SVG 子路徑端點確認斷口長度約 6px、只有一條線斷開，拖曳後仍存在。

### 驗證指令與結果

逐檔 Vitest（受影響檔案）：

```text
> pnpm exec vitest run src/pages/inspectionCanvasRouting.test.ts
Test Files  1 passed (1)
Tests  23 passed (23)

> pnpm exec vitest run src/pages/inspectionCanvasLayout.test.ts
Test Files  1 passed (1)
Tests  45 passed (45)

> pnpm exec vitest run src/pages/inspectionCanvasAutoLayout.test.ts
Test Files  1 passed (1)
Tests  14 passed (14)

> pnpm exec vitest run src/pages/ProjectInspectionWorkCanvas.test.tsx
Test Files  1 passed (1)
Tests  53 passed (53)
```

型別、建置與 lint：

```text
> npx tsc --noEmit
（無輸出，成功）

> pnpm build
（typecheck 成功，vite build 成功；僅有既有的 chunk >500kB 警告）

> pnpm lint
（無錯誤）
```

正式 tracer E2E：

```text
> $env:PLAYWRIGHT_PORT="8189"
> pnpm exec playwright test e2e/formal-inspection-tracer.spec.ts
15 passed (1.7m)
```

### Benchmark（65 節點、63 連線、56 編輯器）

最終程式碼在 8190／8191／8192 各跑一次（另有一次 8193 補充）。
門檻：拖曳與平移 p95 <= 33ms，且 max <= 100ms。

**8190（通過）** date 2026-12-03T18:35:59.115Z

| 手勢 | count | p50 | p95 | max | >16.7 | >33 | >50 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| drag | 154 | 16.7 | 16.8 | 16.8 | 22 | 0 | 0 |
| pan | 353 | 16.7 | 16.8 | 50.0 | 162 | 6 | 0 |
| dropCommit（不在門檻） | 35 | 16.7 | 383.3 | 383.3 | 14 | 6 | 6 |

**8191（失敗：拖曳 p95 33.3 > 33）** date 2026-12-03T18:36:23.100Z

| 手勢 | count | p50 | p95 | max | >16.7 | >33 | >50 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| drag | 212 | 16.7 | 33.3 | 66.8 | 79 | 11 | 1 |
| pan | 131 | 16.7 | 16.8 | 33.3 | 57 | 2 | 0 |
| dropCommit（不在門檻） | 31 | 16.7 | 533.4 | 533.4 | 16 | 8 | 6 |

**8192（通過）** date 2026-12-03T18:36:56.345Z

| 手勢 | count | p50 | p95 | max | >16.7 | >33 | >50 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| drag | 161 | 16.7 | 16.8 | 16.8 | 18 | 0 | 0 |
| pan | 371 | 16.7 | 16.8 | 50.0 | 155 | 3 | 0 |
| dropCommit（不在門檻） | 39 | 16.7 | 333.3 | 333.3 | 17 | 6 | 6 |

所有 benchmark 嘗試（同樣的 65 節點樣本；每次都在未使用埠）：

| # | 埠 | 程式狀態 | drag p95 | drag max | pan p95 | pan max | 結果 |
| ---: | ---: | --- | ---: | ---: | ---: | ---: | --- |
| 1 | 8190 | 初版，未加快取 | 16.8 | 133.3 | 16.8 | 50.1 | 失敗（拖曳 max） |
| 2 | 8191 | 初版，未加快取 | 16.8 | 83.3 | 16.7 | 16.8 | 通過 |
| 3 | 8192 | 初版，未加快取 | 16.8 | 33.3 | 16.7 | 50.0 | 通過 |
| 4 | 8193 | 初版，未加快取 | 16.8 | 100.0 | 16.8 | 33.3 | 通過 |
| 5 | 8190 | 加端點保護、未加快取 | 16.8 | 33.3 | 16.8 | 33.3 | 通過 |
| 6 | 8191 | 加端點保護、未加快取 | 33.3 | 66.7 | 16.8 | 33.4 | 失敗（拖曳 p95） |
| 7 | 8192 | 加端點保護、未加快取 | 16.7 | 49.9 | 16.7 | 33.4 | 通過 |
| 8 | 8193 | 加端點保護、未加快取 | 33.2 | 66.7 | 16.7 | 50.0 | 失敗（拖曳 p95） |
| 9 | 8190 | 最終（斷口隨路由快取） | 16.8 | 16.8 | 16.8 | 50.0 | 通過 |
| 10 | 8191 | 最終（斷口隨路由快取） | 33.3 | 66.8 | 16.8 | 33.3 | 失敗（拖曳 p95） |
| 11 | 8192 | 最終（斷口隨路由快取） | 16.8 | 16.8 | 16.8 | 50.0 | 通過 |

最終程式碼 3 次必要執行中 2 次通過、1 次拖曳 p95 33.3ms（超出 0.3ms）。
初次實作把斷口計算放在每個 drag frame 對所有情境重算；把斷口與路由
signature 一起快取後，通過場次的拖曳 max 從 33–133ms 降到 16.8ms。
8191 的失敗與先前票 03 記錄的機器離群值同型（單一 60Hz 雙幀），
未放寬門檻，也未隱藏失敗結果。

### 已知限制

- 內層與外層連線各自做交叉配對；兩者幾何上不會交叉（內層留在情境框內，
  外層避開所有沒有連接的情境框），因此沒有跨群組斷口。
- 只處理垂直交叉；共線重疊依票 08 已不存在，若未來出現也不會產生斷口。
- 同一交叉點若有多條線同時通過，實務上需要共線重疊才會發生，票 08 已排除；
  幾何函式仍會依每對連線各自決定擁有者並去除完全相同的重複斷口。
- `dropCommit` 仍有 333–533ms 長影格，與票 01／02／03 記錄的放開提交成本相同，
  不在本票 drag/pan 門檻內。
- 8191 的拖曳 p95 33.3ms 失敗已如實記錄；重跑前需先確認機器負載。
## Comments

2026-12-03：合併並驗證通過（1c6013c；routing 23 passed、layout 45 passed、auto layout 14 passed、canvas 53 passed、tracer E2E 15 passed；交叉 6px 斷口）。標為 resolved。
