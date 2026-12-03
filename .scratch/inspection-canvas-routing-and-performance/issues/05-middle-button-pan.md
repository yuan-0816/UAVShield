# 05: 中鍵拖曳平移

**What to build:** 游標在空白、節點、文字編輯器、圖片或連線上方時，按住中鍵拖曳都能直接平移畫布；不平移節點、不選取文字、不觸發瀏覽器自動捲動或中鍵貼上。只按一下中鍵不改變任何狀態；鎖定檢測的作業仍可平移；原本的 Ctrl 加拖曳保持不變。

**Blocked by:** 01

**Status:** resolved

- [ ] 中鍵拖曳會改變畫布視角，且在任何畫布位置上都能使用。
- [ ] 中鍵拖曳期間節點位置不變、沒有文字被選取，也不會觸發自動捲動或中鍵貼上。
- [ ] 只按中鍵、沒有拖曳時，視角、選取與節點位置都不變。
- [ ] 鎖定檢測的作業仍可使用中鍵平移；平移期間游標顯示為抓手。
- [ ] Ctrl 加左鍵拖曳的既有行為與測試不變。
- [ ] 瀏覽器測試覆蓋中鍵拖曳、單擊、鎖定作業，以及 Ctrl 拖曳的回歸。

## Red-first evidence

先在 `frontend/e2e/formal-inspection-tracer.spec.ts` 加入中鍵斷言，尚未修改實作前執行：

```powershell
cd frontend
$env:PLAYWRIGHT_PORT="8168"
npx playwright test formal-inspection-tracer.spec.ts --grep "自適應畫布互動" --reporter=line
```

失敗於中鍵拖曳後的抓手游標斷言：

```text
Expected: "grabbing"
Received: "auto"
  1508 |   await expect
  1509 |     .poll(() => middleFlow.evaluate((element) => getComputedStyle(element).cursor))
> 1510 |     .toBe("grabbing");
1 failed (36.1s)
```

```powershell
npx playwright test formal-inspection-tracer.spec.ts --grep "正式垂直 tracer" --reporter=line
```

鎖定作業的中鍵斷言同樣失敗：

```text
Expected: "grabbing"
Received: "auto"
  902 |   await expect
  903 |     .poll(() => lockedFlow.evaluate((element) => getComputedStyle(element).cursor))
> 904 |     .toBe("grabbing");
1 failed (26.6s)
```

兩次失敗都來自中鍵工作階段完全沒有啟動，證明斷言不是因為既有行為而通過。

## Result

變更：

- `frontend/src/pages/InspectionWorkCanvas.tsx`：把 Ctrl 平移工作階段一般化，加入 `trigger: "ctrl" | "middle"`。中鍵按下時建立同一個平移工作階段，沿用起始指標、起始 viewport、`pointermove`、`pointerup`／`pointercancel` 與 4px 啟動門檻；中鍵路徑以 capture 階段 `preventDefault`／`stopPropagation` 阻止節點拖曳、框選與文字選取，並額外攔截 mousedown（瀏覽器自動捲動）與 auxclick（中鍵貼上）。放開 Ctrl 只會結束 Ctrl 工作階段，不影響進行中的中鍵平移。平移中沿用既有 `--panning` 類別顯示抓手游標。鎖定作業不受影響，因為中鍵路徑不需節點可拖曳。
- `frontend/e2e/formal-inspection-tracer.spec.ts`：自適應畫布測試加入中鍵從節點文字編輯器與空白處拖曳、平移期間抓手游標、節點位置與選取不變、沒有文字被選取，以及只按中鍵不改變視角／選取／節點位置。正式垂直 tracer 在完成檢測鎖定後加入中鍵平移斷言。既有 Ctrl 平移斷言維持不變並繼續通過。
- 未變更資料、連線、節點樣式或其他畫布行為。

驗證指令與結果（皆在 `frontend/` 執行，Vitest 逐檔）：

```powershell
npx vitest run src/pages/inspectionCanvasPan.test.ts
# 1 file passed, 3 tests passed

npx vitest run src/pages/ProjectInspectionWorkCanvas.test.tsx
# 1 file passed, 53 tests passed (88.30s)

npx tsc --noEmit
# 無輸出，通過

cd ..
pnpm build
# typecheck 通過，vite build 成功（8.75s）

pnpm lint
# ruff、eslint、prettier 全部通過

cd frontend
$env:PLAYWRIGHT_PORT="8168"
npx playwright test formal-inspection-tracer.spec.ts --reporter=line
# 13 passed (1.8m)
```

效能 benchmark：

```powershell
cd frontend
$env:PLAYWRIGHT_PORT="8169"
npx playwright test -c perf/playwright.config.ts
```

固定樣本 65 節點、63 連線、56 編輯器、4 圖組、6 圖、6 情境框：

```text
drag: p50 16.7ms, p95 16.8ms, max 16.8ms, over33 0, over50 0
pan:  p50 16.7ms, p95 16.8ms, max 33.4ms, over33 9, over50 0
```

拖曳 p95 16.8ms（<= 33ms），拖曳與平移都沒有超過 100ms 的影格。

已知限制：

- 中鍵平移與 Ctrl 平移一樣，要移動超過 4px 才進入平移狀態；只按下中鍵不會顯示抓手，也不會改變任何狀態。
- benchmark 的 `dropCommit` 取樣仍有 566.6ms 的放開提交長幀；本票只要求拖曳與平移，該數字與本次中鍵手勢無關，未列入驗收門檻。
- 中鍵貼上以 `auxclick` 攔截涵蓋 Chromium；其他瀏覽器的原生中鍵行為未另外實測。
## Comments

2026-12-03：合併並驗證通過（整合分支 f5e428d；正式 tracer E2E 13 passed、workspace layout 2 passed、benchmark drag/pan p95 16.8ms；後端 pytest 全過；前端 Vitest 676/677，唯一失敗為無關的 ProjectInformationPage 逾時，單檔重跑 40 passed）。標為 resolved。
