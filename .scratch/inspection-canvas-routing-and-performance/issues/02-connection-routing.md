# 02: 連線避開節點卡片並留在情境框內

**What to build:** 已建立的連線避開操作、判斷、結果與共用步驟卡片，保持約 8px 淨空；框內連線留在所屬情境框的內容區，情境框隨路徑長大與縮回；外層連線避開沿途卡片與沒有連接的情境框。拖曳時相關連線即時重算，預覽線維持直接連線，樣式完全不變。

**Blocked by:** 01

**Status:** resolved

- [ ] 操作、判斷、結果與共用步驟卡片都不被線段穿過；來源與目標接在正確的連接點與方向，並保留約 8px 淨空。
- [ ] 框內路徑留在情境框內容區，不覆蓋標題列與控制列；情境框依節點內容與路徑邊界長大，路徑變短時也能縮回。
- [ ] 外層系統連線避開沿途卡片與沒有連接的情境框；被連接的情境框允許貼邊。
- [ ] 拖曳節點或情境框時，相關連線即時重新繞路；其他連線不重算。
- [ ] 拖曳中的預覽線維持直接連線；沒有 8px 淨空時先退 0px，再退最短直角路徑，任何情況都不移動節點。
- [ ] 線條顏色、粗細、虛線、箭頭、選取狀態與錯誤狀態不變；錯誤徽章與刪除按鈕仍浮在路徑上。
- [ ] 幾何單元測試涵蓋障礙、淨空、範圍、端點、決定性與退路；一條瀏覽器測試抽樣實際 SVG 路徑，確認不與卡片相交且留在框內。
- [ ] 加上繞線後，65 節點拖曳 p95 仍不超過 33ms。

## Red-first evidence

先寫純幾何測試與瀏覽器路徑抽樣測試，確認在尚未實作繞線模組與路由器前失敗。

```powershell
cd frontend
npx vitest run src/pages/inspectionCanvasRouting.test.ts
```

輸出（2026-12-03T18:16:55，摘錄）：

```text
FAIL  src/pages/inspectionCanvasRouting.test.ts [ src/pages/inspectionCanvasRouting.test.ts ]
Error: Failed to resolve import "./inspectionCanvasRouting" from "src/pages/inspectionCanvasRouting.test.ts". Does the file exist?
 Test Files  1 failed (1)
      Tests  no tests
```

瀏覽器紅燈（既有 smooth-step 路徑穿過沒有連接的卡片）：

```powershell
$env:PLAYWRIGHT_PORT = "8151"
npx playwright test e2e/formal-inspection-tracer.spec.ts -g "已建立的連線避開卡片並留在情境框內容區"
```

輸出（2026-12-03T18:18 左右，摘錄）：

```text
1) [chromium] e2e\formal-inspection-tracer.spec.ts:2913:1 已建立的連線避開卡片並留在情境框內容區（票 02）
Error: 路徑穿過卡片：[{"point":{"x":811.8483941222185,"y":596.7681990387046},"card":{"height":75.95623779296875,"id":"blocker","width":198.39312744140625,"x":736.458984375,"y":524.4214477539062}}, ...]
  > 3052 |   expect(hits, `路徑穿過卡片：${JSON.stringify(hits.slice(0, 3))}`).toEqual([]);
1 failed
```

## Result

### 變更

- 新增 `frontend/src/pages/inspectionCanvasRouting.ts`：純幾何直角路由器。
  - 輸入來源／目標連接點與方向、卡片矩形、可用範圍、淨空；輸出依序直角點與邊界。
  - 以候選座標格線做決定性 Dijkstra，加入轉彎成本；來源與目標卡片只用來禁止穿越，不算 8px 障礙。
  - 8px 無路時先退 0px 淨空，仍無路才退回最短直角路徑；任何情況都不移動節點。
  - 另提供含小圓角的 SVG path 與實際路徑中點。
- `frontend/src/pages/inspectionCanvasLayout.ts`
  - 新增 `scenarioConnectionBounds`：逐條已建立連線呼叫路由器，取得框內路徑邊界。
  - 情境框尺寸改為節點內容與路徑邊界聯集，保留最小尺寸；路徑變短時框同步縮回。
  - 新增每情境路徑邊界快取；拖曳時只有幾何變動的情境重算。
  - 移除舊的 smooth-step stub 邊界推算；左側連線改由路由器限制在內容區內。
- `frontend/src/pages/InspectionWorkCanvas.tsx`
  - 已建立的內層與外層連線都改走 `scenarioFlow` 自訂邊與同一個路由器；拖曳中的預覽線仍由 React Flow 直接連線。
  - 內層障礙為同情境卡片；外層障礙為共用步驟卡片與未連接的情境框。來源與目標卡片會從障礙排除。
  - 內層路徑限制在情境框內容區（左緣 4、上緣 48+16），不覆蓋標題列與控制列。
  - 連線陣列 identity 以每情境幾何簽章與 edge data / edge object 快取維持；未變動情境的連線不重算。
  - 顏色、粗細、虛線、箭頭、選取與錯誤 class 全部沿用；問題徽章與刪除按鈕改放在實際路徑中點。
- 測試
  - 新增 `inspectionCanvasRouting.test.ts`：障礙、8px 淨空、範圍、端點方向、決定性、邊界、0px 退路、最短退路、來源／目標卡片安全、SVG path 與中點，共 10 條。
  - 更新 `inspectionCanvasLayout.test.ts`、`ProjectInspectionWorkCanvas.test.tsx` 中舊 stub 邊界假設。
  - `formal-inspection-tracer.spec.ts` 新增一條瀏覽器測試，抽樣 241 個實際 SVG 路徑點，確認不進入其他卡片且留在情境框內容區。
  - 自適應畫布測試的框內空白點改為同時避開節點、連線與浮動面板，避免新繞線經過該點時被誤認為畫布空白。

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
| `inspectionCanvasRouting.test.ts` | 10 passed |
| `inspectionCanvasLayout.test.ts` | 42 passed |
| `ProjectInspectionWorkCanvas.test.tsx` | 52 passed |
| `ProjectInspectionWorkFlowProblems.test.tsx` | 8 passed |
| `ProjectInspectionWorkNodeWidth.test.tsx` | 8 passed |
| `ProjectInspectionWorkDecision.test.tsx` | 8 passed |
| `ProjectInspectionWorkFields.test.tsx` | 17 passed |
| `ProjectInspectionWorkFigures.test.tsx` | 16 passed |
| `ProjectInspectionWorkScenarioLifecycle.test.tsx` | 8 passed |
| `ProjectInspectionWorkTab.test.tsx` | 16 passed（批次迴圈中曾 1 次逾時失敗，單獨重跑通過） |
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
| `inspectionCanvasAutoLayout.test.ts` | 9 passed |

瀏覽器驗收：

```powershell
$env:PLAYWRIGHT_PORT = "8151"
npx playwright test e2e/formal-inspection-tracer.spec.ts
```

結果：`12 passed (1.7m)`，含新增的「已建立的連線避開卡片並留在情境框內容區（票 02）」。

### Benchmark（65 節點、63 連線、56 文字編輯器、4 圖組、6 圖、6 情境框）

```powershell
$env:PLAYWRIGHT_PORT = "8152"
npx playwright test -c perf/playwright.config.ts
```

2026-12-03T11:26:12Z（`frontend/test-results/perf-canvas/canvas-1796297172328.json`，已含合併進來的 benchmark warm-up）：

| 手勢 | p50 | p95 | max | >16.7 | >33 | >50 |
| --- | --- | --- | --- | --- | --- | --- |
| 拖曳 40 moves | 16.7 | 16.8 | 50.1 | 26 | 5 | 1 |
| Ctrl 平移 | 16.7 | 16.7 | 49.9 | 144 | 3 | 0 |
| 放開提交（僅記錄） | 16.7 | 466.6 | 466.6 | 19 | 8 | 8 |

驗收門檻：拖曳 p95 16.8ms（<=33ms）；拖曳與平移最大影格 50.1ms / 49.9ms（<=100ms）。

### 已知限制

- 放開拖曳後仍有一次 466.6ms 長影格，來源是提交位置後整批 work 更新造成所有節點資料重建；與票 01 記錄的 drop commit 成本相同，不在本次繞線範圍，benchmark 也未把它列入拖曳門檻。
- 版面階段與畫布邊線共用同一個連接點計算：決策選項連線以該選項列的垂直位置作為來源，框邊界直接採用實際繞線路徑邊界，不再以卡片右緣中心估算。
- 依規格不處理連線與連線交叉、連線標籤避讓與自動調整節點間距。
- 效能數字為本機 Playwright Chromium 量測，會隨機器負載變動。
## Comments

2026-12-03：合併並驗證通過（整合分支 f5e428d；正式 tracer E2E 13 passed、workspace layout 2 passed、benchmark drag/pan p95 16.8ms；後端 pytest 全過；前端 Vitest 676/677，唯一失敗為無關的 ProjectInformationPage 逾時，單檔重跑 40 passed）。標為 resolved。
