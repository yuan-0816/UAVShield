# 01: 畫布節點記憶化與拖曳效能

**What to build:** 在 65 節點的固定樣本上，拖曳單一節點時只重繪被拖動的節點，情境框仍即時跟隨；建立可重跑的 benchmark；選取、復原、儲存、編輯與現有畫面完全不變。拖曳 p95 不超過 33ms，拖曳與平移都沒有超過 100ms 的影格。

**Blocked by:** None (can start immediately)

**Status:** resolved

- [ ] 節點元件記憶化，節點資料、回呼、圖組情境、欄位情境與選單項目保持穩定 identity；連線陣列與由流程推導的清單只有相關輸入改變才重建。
- [ ] 拖曳位置仍保存在畫布層級，情境框即時跟隨與左緣位移的行為不變。
- [ ] 65 節點 benchmark 可重跑且不進預設 E2E；拖曳 p95 不超過 33ms、沒有超過 100ms 的影格；Ctrl 平移沒有超過 100ms 的影格。
- [ ] 不啟用只渲染可見節點、不移除陰影或半透明情境框。
- [ ] 既有選取、復原、儲存、編輯與圖組測試全部通過；畫面沒有視覺變化。

## Red-first evidence

Benchmark 先於任何記憶化加入（`frontend/perf/`，獨立 config），對未修改的畫布執行：

```powershell
$env:PLAYWRIGHT_PORT = "8146"
npx playwright test -c perf/playwright.config.ts
```

2026-12-03T09:00:42Z 的輸出：

```text
sample: nodes 65, edges 63, editors 56, figureGroups 4, images 6, scenarioFrames 6
drag: p50 16.7, p95 166.7, max 200.1; frames >16.7 69, >33 47, >50 40
pan:  p50 16.7, p95 33.4,  max 300;   frames >16.7 52, >33 7,  >50 5
```

失敗訊息：

```text
Error: drag p95 (ms)
expect(received).toBeLessThanOrEqual(expected)
Expected: <= 33
Received:    166.7
```

同一輪的 pan max 300ms 也超過 100ms。紅燈原因與調查一致：每個 pointermove 都重建全部節點資料並重繪 65 個節點。

## Result

### 變更

- `OperationNode`、`ResultNode`、`DecisionNode`、`CommonStepNode`、`ScenarioFrameNode`（另含 `FinalNode`、`AddCommonStepEntryNode`）以 `memo` 包裝，比較器只看 `data` identity；React Flow 傳入的位置與 `dragging` 不再觸發內容重繪。
- 節點資料改成每種節點一份 `Map`，只在結構、欄位、圖組、問題、選單或命令回呼改變時重建；拖曳期間所有 `data` 保持同一 references。
- 圖號、圖組選項、`FigureContext`、共用與情境欄位情境、流程問題、加入選單、情境路徑、`columnShift` signature、`selectedIds` 都以 `useMemo` 快取；空陣列與空路徑共用常數。
- 連線陣列以 `useMemo` 建立，拖曳期間 identity 不變；`selectedIds` 或結構改變才重建。
- 節點物件以 component 實例內的 lazy state cache 保持 identity（不移除 React Flow 內部節點），只重繪實際移動的節點與情境框。
- 移除 `WidthResizeData.width`（元件未讀取）。即時寬度仍由節點 box 的 style/width 套用，調整寬度不再重建全部節點資料。
- 拖曳位置仍在 `CanvasFlow` 的 `dragPositions` state，情境框即時跟隨與左緣位移邏輯未改。
- 未啟用 `onlyRenderVisibleElements`，未移除陰影、半透明情境框或格線，未改任何 CSS 或視覺。
- 新增 `frontend/perf/playwright.config.ts` 與 `frontend/perf/specs/canvas-drag-pan.perf.spec.ts`；`frontend/perf` 加入 `tsconfig` include。預設 `pnpm test:e2e` 的 `testDir` 仍是 `frontend/e2e`，已用 `npx playwright test --list` 確認清單沒有 perf spec。

### 指令與結果

```powershell
# frontend
npx tsc --noEmit                         # 通過
pnpm build                               # 通過（tsc + vite build）
pnpm lint                                # 通過（backend ruff + frontend eslint/prettier）
```

受影響 Vitest 逐檔執行（全部通過）：

| 檔案 | 結果 |
| --- | --- |
| `ProjectInspectionWorkCanvas.test.tsx` | 52 passed |
| `ProjectInspectionWorkNodeWidth.test.tsx` | 8 passed |
| `ProjectInspectionWorkDecision.test.tsx` | 8 passed |
| `ProjectInspectionWorkFields.test.tsx` | 16 passed（另一次在負載下 1 個 15s timeout；該測試單獨與重跑皆通過） |
| `ProjectInspectionWorkFigures.test.tsx` | 8 passed |
| `ProjectInspectionWorkScenarioLifecycle.test.tsx` | 8 passed |
| `ProjectInspectionWorkTab.test.tsx` | 16 passed |
| `ProjectInspectionWorkCompletion.test.tsx` | 4 passed |
| `ProjectInspectionWorkCopy.test.tsx` | 5 passed |
| `ProjectInspectionWorkCanvasToolbar.test.tsx` | 21 passed |
| `ProjectInspectionWorkTextInput.test.tsx` | 10 passed |
| `ProjectInspectionWorkJudgment.test.tsx` | 4 passed |
| `ProjectInspectionWorkMode.test.tsx` | 6 passed |
| `ProjectInspectionWorkImageEditor.test.tsx` | 8 passed |
| `ProjectInspectionWorkMaterials.test.tsx` | 16 passed |
| `ProjectInspectionWorkSidePanel.test.tsx` | 4 passed |
| `ProjectInspectionWorkTabNavigation.test.tsx` | 11 passed |
| `ProjectInspectionWorkPeriod.test.tsx` | 4 passed |

瀏覽器測試：

```powershell
$env:PLAYWRIGHT_PORT = "8147"
npx playwright test e2e/formal-inspection-tracer.spec.ts
```

第一次：10 passed，1 個長流程測試在等待儲存回應時 20s timeout（重跑即過）。
第二次與節點 identity 快取後第三次：都是 11 passed。

### Benchmark（65 節點、63 連線、56 編輯器、4 圖組、6 圖、6 情境框）

```powershell
$env:PLAYWRIGHT_PORT = "8146"
npx playwright test -c perf/playwright.config.ts
```

| run | p50 | p95 | max | >16.7 | >33 | >50 |
| --- | --- | --- | --- | --- | --- | --- |
| 紅燈（未記憶化）拖曳 | 16.7 | 166.7 | 200.1 | 69 | 47 | 40 |
| 紅燈（未記憶化）平移 | 16.7 | 33.4 | 300.0 | 52 | 7 | 5 |
| 綠燈 A（09:47:29）拖曳 40 moves | 16.7 | 16.7 | 16.8 | 37 | 0 | 0 |
| 綠燈 A 平移 | 16.7 | 16.8 | 50.0 | 25 | 4 | 0 |
| 綠燈 B（09:53:46）拖曳 40 moves | 16.7 | 16.7 | 33.3 | 37 | 1 | 0 |
| 綠燈 B 平移 | 16.7 | 16.8 | 33.34 | 30 | 2 | 0 |

驗收：拖曳 p95 16.7–16.8ms（<=33），拖曳與平移最大影格 16.8–50ms（<=100）。benchmark 會把 JSON 寫到 `frontend/test-results/perf-canvas/`（已由 `frontend/test-results/` 忽略）。

### 已知限制

- 放開滑鼠的 commit 另外量測（`dropCommit`）：一次約 350–400ms 的長影格；本次 code review 修正後 benchmark 仍觀察到 316.6–500ms。原因是父層在同一次事件中以新結構更新整份 work，圖組動作與回呼 props 也是新的，`nodeData` 因此重建一次，65 個節點內容重繪一輪。依 review 指示本次不修正，記錄為已知限制；可能後續票：讓父層 position-only 更新保持內容 props 穩定，或把節點資料改以內容 signature 快取。這是存檔路徑而非拖曳中的每個 pointermove；本票的每移動預算已達成。若要再降，需要讓父層 position-only 更新保持內容 props 穩定（或把節點資料改以內容 signature 快取），屬後續工作。
- benchmark 是本機 Playwright Chromium 量測，機器負載會影響百分位；請在相對閒置的環境重跑。紅燈與綠燈都使用同一個 65 節點樣本與 fit view。
- 未處理只渲染可見節點、陰影或半透明框；依規格不動。
## Comments

2026-12-03：合併並驗證通過（整合分支 f5e428d；正式 tracer E2E 13 passed、workspace layout 2 passed、benchmark drag/pan p95 16.8ms；後端 pytest 全過；前端 Vitest 676/677，唯一失敗為無關的 ProjectInformationPage 逾時，單檔重跑 40 passed）。標為 resolved。
