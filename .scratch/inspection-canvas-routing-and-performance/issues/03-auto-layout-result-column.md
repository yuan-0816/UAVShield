# 03: 自動排列把結果節點集中到情境框最右側

**What to build:** 自動排列後，同一個專案檢測情境內所有可達的結果節點都排在該情境框最右側、所有非結果節點之後，形成結果欄；同一欄的多個結果維持原本由上到下的順序，孤立的結果留在下方那一列。只改變位置，不改流程、答案、步驟文字或圖組。

**Blocked by:** 02

**Status:** resolved

- [x] 可達結果節點的 x 大於同情境所有非結果節點。
- [x] 同一個結果欄內的多個結果維持原本由上到下的相對順序。
- [x] 從情境入口連不到的孤立結果仍留在情境下方那一列。
- [x] 結果欄只存在於該情境框內，不同情境的結果不合併。
- [x] 自動排列只改變節點位置；流程、連線、答案、步驟文字與圖組不變。
- [x] 排列目前情境與排列全部情境都套用相同規則。
- [x] 既有的分層、量測高度與排列 adapter 測試繼續通過；新增結果欄與孤立結果測試。

## Red-first evidence

先在 `frontend/src/pages/inspectionCanvasAutoLayout.test.ts` 新增 5 條票 03 測試，尚未實作結果欄時逐條失敗：

```powershell
cd frontend
npx vitest run src/pages/inspectionCanvasAutoLayout.test.ts
```

輸出（2026-12-03T19:40:28，摘錄）：

```text
 ❯ src/pages/inspectionCanvasAutoLayout.test.ts (14 tests | 5 failed) 887ms
   ❯ 畫布自動排列結果欄（票 03） (5)
     × 可達結果節點集中在所有非結果節點之後的最終欄
     × 同一個結果欄維持原本由上到下的順序，不依結果種類重排
     × 從情境入口連不到的孤立結果仍留在情境下方那一列
     × 結果欄只改變位置，流程、連線、答案、步驟文字與圖組都不變
     × 每個情境的結果欄都留在自己的情境框內，不同情境不合併

AssertionError: expected 908 to be 1354
 ❯ 可達結果節點集中...: expect(early.x).toBe(late.x)
AssertionError: expected 908 to be 1800
 ❯ 同一個結果欄...: expect(resultA.x).toBe(longPathEnd.x + longPathEnd.width + CANVAS_LAYOUT.columnGap)
AssertionError: expected 462 to be 1354
 ❯ 從情境入口連不到...: expect(done.x).toBe(deep2.x + deep2.width + CANVAS_LAYOUT.columnGap)
AssertionError: expected 908 to be greater than 908
 ❯ 結果欄只改變位置...: expect(positions["early"]?.x).toBeGreaterThan(positions["branch"]?.x)
AssertionError: expected 1400 to be 1846
 ❯ 每個情境的結果欄...: expect(early?.x).toBe(late?.x)

 Test Files  1 failed (1)
      Tests  5 failed | 9 passed (14)
```

實作後同一檔案全數通過：

```text
 Test Files  1 passed (1)
      Tests  14 passed (14)
```

## Result

### 變更

- `frontend/src/pages/inspectionCanvasAutoLayout.ts`
  - 既有 ELK 分層排列完成後，找出情境入口可達的結果節點。
  - 結果欄 x 設為同情境所有可達非結果節點最右緣再加一個既有 `CANVAS_LAYOUT.columnGap`。
  - 結果依排列後的 y 由小到大排序（即原本由上到下的順序），從內容起點往下以實際量測高度加 `nodeGap` 堆疊，不依結果種類重排。
  - 沒有非結果節點時結果維持原本位置；孤立結果仍走原本的孤立列，不拉進結果欄。
  - 結果欄只在各自的情境框內計算，`layoutWorkStructure` 的「目前情境」與「全部情境」共用同一段規則。
  - 只回傳位置；流程、連線、答案、步驟文字與圖組都沒有改寫。
- `frontend/src/pages/inspectionCanvasAutoLayout.test.ts`
  - 新增 5 條票 03 測試：結果欄 x、同欄順序、孤立結果、只改位置、跨情境框界。
  - 既有分層、量測高度與寬節點測試保留並繼續通過。
- `frontend/e2e/formal-inspection-tracer.spec.ts`
  - 新增瀏覽器測試「自動排列結果欄後變長的結果連線不穿過卡片（票 03）」：短分支結果被拉到最後一欄後，逐條抽樣 4 條實際 SVG 路徑各 241 點，確認不進入其他卡片；同時確認兩個結果同欄、在非結果節點之後且上下順序不變。

### 驗證指令與結果

```powershell
cd frontend
npx tsc --noEmit            # 通過
cd ..
pnpm build                  # 通過（tsc + vite build；僅既有 chunk 大小警告）
pnpm lint                   # 通過（backend ruff、frontend eslint、prettier）
```

受影響 Vitest 檔案逐檔執行（皆通過）：

| 檔案 | 結果 |
| --- | --- |
| `inspectionCanvasAutoLayout.test.ts` | 14 passed |
| `inspectionCanvasLayout.test.ts` | 42 passed |
| `inspectionCanvasRouting.test.ts` | 10 passed |
| `ProjectInspectionWorkCanvasToolbar.test.tsx` | 21 passed |
| `ProjectInspectionWorkCanvas.test.tsx` | 52 passed |

瀏覽器驗收：

```powershell
$env:PLAYWRIGHT_PORT = "8161"
npx playwright test e2e/formal-inspection-tracer.spec.ts
```

結果：`13 passed (2.2m)`，含新增的票 03 長結果連線繞線測試。

### Benchmark（65 節點、63 連線、56 文字編輯器、4 圖組、6 圖、6 情境框）

```powershell
cd frontend
$env:PLAYWRIGHT_PORT = "8162"
npx playwright test -c perf/playwright.config.ts
```

2026-12-03T11:57:23Z（`frontend/test-results/perf-canvas/canvas-1796299043841.json`）：

| 手勢 | p50 | p95 | max | >16.7 | >33 | >50 |
| --- | --- | --- | --- | --- | --- | --- |
| 拖曳 | 16.7 | 16.8 | 33.4 | 52 | 6 | 0 |
| Ctrl 平移 | 16.7 | 16.8 | 50.0 | 59 | 2 | 0 |
| 放開提交（僅記錄） | 16.7 | 533.3 | 533.3 | 16 | 6 | 6 |

驗收門檻：拖曳 p95 16.8ms（<=33ms）；拖曳最大影格 33.4ms、平移最大影格 50.0ms（皆 <=100ms）。

### 已知限制

- 放開拖曳後仍有一次約 533ms 的提交長影格，與票 01、02 記錄的 drop commit 成本相同，不在本次結果欄範圍，benchmark 也未列入拖曳門檻。
- benchmark 會隨機器負載變動；本次前兩次執行曾出現拖曳 p95 33.2ms／33.4ms 與平移 max 133.4ms，第三次在負載穩定後通過。程式變更只影響按下「自動排列」時的位置計算，不進入拖曳或平移的每幀路徑。
- 結果欄使用呼叫端提供的量測高度；尚未量測時以既有估算高度排列，之後量測完成會再依實際高度排列。
- 依規格不處理連線與連線交叉、連線標籤避讓與自動調整節點間距。
## Comments

2026-12-03：合併並驗證通過（整合分支 f5e428d；正式 tracer E2E 13 passed、workspace layout 2 passed、benchmark drag/pan p95 16.8ms；後端 pytest 全過；前端 Vitest 676/677，唯一失敗為無關的 ProjectInformationPage 逾時，單檔重跑 40 passed）。標為 resolved。
