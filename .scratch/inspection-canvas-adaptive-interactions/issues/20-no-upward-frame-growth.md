# 20: 取消情境框往上成長，節點到上內距即停

**What to build:** 節點往情境框上方拖曳時，最多只能到情境框的固定上內距；到達後節點停住，情境框不再往上長，整排情境與外層節點也不再上移。畫布 viewport 全程保持不變。往左的整欄成長維持不變。

**Blocked by:** None

**Status:** resolved

- [x] 節點往上拖到情境框上內距後停止，不再推動情境框或整欄內容。
- [x] 情境框頂端維持原本 y 座標，不再出現負座標堆疊。
- [x] 起始點、共用步驟與最終結果不再因往上拖曳而上移。
- [x] 往左拖曳仍可整欄左移，撞到共用步驟後停在內距。
- [x] 拖曳與放開期間 viewport transform 完全不變，靠近畫布邊緣不自動平移。
- [x] 純版面測試改寫票 08 的往上成長案例為「節點停在上內距、框頂不動」。
- [x] 正式瀏覽器流程把節點拖超過框頂，斷言節點停在內距、框與外層節點不動、transform 不變，並先看到紅燈。

## Exclusions

- 不改變往左成長與 `columnGap` 上限。
- 不改變框的右緣、下緣內容驅動成長。
- 不改動 Ctrl 平移與縮放。

## Comments

2026-11-30：使用者回報「撞到框線後視角仍移動」，確認要改為到上內距即停、不再往上長；取代票 08 的往上負座標行為。

## Red-first evidence

先改測試、尚未改實作（當時 `scenarioColumnShift` 仍回傳 vertical shift、`placeScenario` 只夾 x）。

指令一：`cd frontend; npx vitest run src/pages/inspectionCanvasLayout.test.ts -t "票 08"`

```
FAIL  src/pages/inspectionCanvasLayout.test.ts > 檢測作業畫布情境框往左成長與上內距停止（票 08、票 20）> 節點往上拖時停在情境框上內距，框頂與外層節點維持原位
AssertionError: expected -164 to be +0 // Object.is equality
  at expect(layout.scenarios["s1"]?.y).toBe(0)

FAIL  ... > 放開後保留左側欄位位移，框頂仍留在原位
AssertionError: expected NaN to be +0 // Object.is equality
  at expect(layout.scenarios["s1"]?.y).toBe(0)
```

往上拖曳仍把整欄推到 -164；只帶 `columnShift.left` 時，舊程式讀取不存在的 `top` 得到 NaN，證明垂直位移還留在版面契約裡。

指令二：`cd frontend; npx vitest run src/pages/ProjectInspectionWorkCanvas.test.tsx -t "票 08"`

```
FAIL  src/pages/ProjectInspectionWorkCanvas.test.tsx > 檢測作業畫布情境框往左成長與上內距停止（票 08、票 20）> 節點往上拖時停在情境框上內距，框與外層節點不動
AssertionError: expected 64 to be -100
  at expect(elementTranslate(node).y).toBe(frameBefore.y + SCENARIO_CONTENT_TOP)
```

節點仍跟著指標到 -100，沒有停在上內距 64。

## Result

- `inspectionCanvasLayout.ts`：

  - `placeScenario` 對拖曳中的節點同時夾住左側 `scenarioPadding` 與上方 `SCENARIO_CONTENT_TOP`；節點到第一列內容即停。
  - 移除 `scenarioDraggedExtent` 的上方計算，改為只回傳左緣的 `scenarioDraggedLeft`；`scenarioColumnShift` 只回傳 `{ left }`，`columnShift` 選項同步移除 `top`，堆疊一律從 y=0 開始，不再有負座標或上移重排迴圈。
  - 新增 `clampScenarioNodeY(scenarioTopY, y)`，與既有 `clampScenarioNodeX` 對稱。
  - 起始點、共用步驟、最終結果沿用堆疊 top／bottom 中點，但因 top 固定為 0 與外層內容不再上移，往上拖曳時三者都留在原位。
- `InspectionWorkCanvas.tsx`：拖曳寫入 state 前用 `clampScenarioNodeY` 夾住該情境的固定上內距，保存的相對 y 維持在上內距；`columnShift` 狀態改為 `{ left }`；票 19 的 `autoPanOnNodeDrag={false}`、`autoPanOnSelection={false}` 與 `panOnDrag={false}` 未改動。
- 純版面測試改寫票 08 的往上成長案例：框頂為 0、後續情境不動、節點停在上內距、起始點／共用步驟／最終結果不動；放開後只保留左側位移。
- 畫布元件測試改寫往上拖曳案例：節點停在 `SCENARIO_CONTENT_TOP`、框與起始節點不動、viewport 不變、保存相對 y 為 64。
- 正式瀏覽器流程改為先往下拖離上內距，再往上拖超過框頂：節點停在上內距、框頂與下方情境與外層起始點不動、拖曳中與放開後 transform 不變、保存 y 不小於 64。

驗證（皆實際執行）：

- `npx vitest run src/pages/inspectionCanvasLayout.test.ts` → 1 file，33 tests passed。
- `npx vitest run src/pages/ProjectInspectionWorkCanvas.test.tsx` → 1 file，52 tests passed。
- `npx vitest run src/pages/inspectionCanvasAutoLayout.test.ts` → 1 file，5 tests passed。
- `npx tsc --noEmit` → 無錯誤。
- `pnpm build` → 通過（僅既有 chunk 大小警告）。
- `npx playwright test e2e/formal-inspection-tracer.spec.ts` → 6 tests passed（47.1s）；單獨重跑自適應畫布流程亦 passed（18.5s）。

限制：框完全不納入上方溢出內容，節點被夾在上內距後，其上方連線 stub 仍在框內（內距 64 大於 stub 32）；既有資料若曾保存小於上內距的相對 y，需在下次拖曳時才會被夾回，未做資料遷移。

