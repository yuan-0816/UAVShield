# 11: 選取只保留藍色外框線

**What to build:** 未選取的節點不得出現任何藍色外框或左側藍色條；選取節點時只顯示清楚的藍色外框線，不加外圈光暈或白色分離環。有效路徑改由連線顏色、箭頭與圖例辨識，不再在節點本體加藍色提示。

**Blocked by:** None

**Status:** resolved

- [ ] 未選取節點的 `border-color` 維持中性 `#d0d7de`，沒有藍色外框或左側內縮藍條。
- [ ] 有效路徑不再設定節點 `border-color` 為藍色，也不再使用 `box-shadow: inset 3px 0` 的藍色條。
- [ ] 選取樣式只保留藍色外框線；移除白色分離環、外圈柔和藍色光暈與選取陰影。
- [ ] 多選時每個已選節點顯示相同的單一藍色外框。
- [ ] 錯誤（紅虛線）、待選（灰虛線）與未啟用（降低透明度）仍可辨識，且不被選取外框覆蓋。
- [ ] 有效路徑仍可透過連線顏色、箭頭與圖例辨識。
- [ ] 樣式合約測試以具體值斷言「未選取無藍色、選取只有藍框、無光暈」，並先看到紅燈。
- [ ] 正式瀏覽器流程確認未選取的有效路徑節點沒有藍框，選取後只出現藍色外框線。

## Exclusions

- 不改變錯誤、待選、未啟用的語意。
- 不改變連線顏色、箭頭或圖例。
- 不改動節點拖曳、刪除、情境排序或版面計算。

## Red-first evidence

指令一：`cd frontend; npx vitest run src/styles.test.ts`

```text
FAIL src/styles.test.ts > 檢測作業畫布樣式 > 選取只保留藍色外框線，未選取節點與有效路徑都沒有藍色提示（US76、票 11）
AssertionError: expected '.react-flow__node.selectable.selected .inspection-canvas-node' not to contain 'box-shadow'
Expected: "box-shadow"
Received: ".react-flow__node.selectable.selected .inspection-canvas-node { outline: 3px solid var(--canvas-selection); outline-offset: 3px; box-shadow: 0 0 0 3px #ffffff, 0 0 0 8px rgb(11 87 208 / 20%), 0 10px 24px rgb(11 87 208 / 24%); "

Tests  1 failed | 14 passed (15)
```

原因：選取樣式仍疊加白色分離環、藍色光暈與選取陰影；有效路徑也仍保留左緣內縮藍條。

指令二：`cd frontend; npx playwright test e2e/formal-inspection-tracer.spec.ts --grep "自適應畫布互動"`

```text
Error: expect(received).not.toContain(expected) // indexOf
Expected substring: not "inset"
Received string:        "rgb(31, 111, 235) 3px 0px 0px 0px inset"
  at e2e/formal-inspection-tracer.spec.ts:1064:39
```

原因：未選取的有效路徑節點仍以 `inset 3px 0` 顯示左側藍條；同一流程也會在選取後量到白色分離環與藍色光暈。

## Result

- `frontend/src/styles.css`：選取規則只保留 `outline: 3px solid var(--canvas-selection)` 與 `outline-offset: 3px`，移除白色分離環、藍色光暈與選取陰影；刪除有效路徑節點的內縮藍條規則及「已選取＋有效路徑」疊加規則。未選取節點維持中性 `#d0d7de` 外框，錯誤、待選、未啟用與連線路徑樣式不變。
- `frontend/src/styles.test.ts`：改寫樣式合約，斷言選取只有單一藍框、無 `box-shadow`、無藍色 `border-color`；有效路徑不再有任何節點樣式或內縮藍條；錯誤紅虛線、待選灰虛線、未啟用透明度與有效連線樣式仍存在。
- `frontend/e2e/formal-inspection-tracer.spec.ts`：在既有自適應畫布流程加入瀏覽器斷言，未選取的有效路徑節點沒有藍框、沒有 `inset` 藍條；選取後 computed style 只有 3px 藍色實線外框，沒有白色分離環或藍色光暈。

驗證（皆實際執行）：

- `cd frontend; npx vitest run src/styles.test.ts` → 1 file，15 tests passed。
- `cd frontend; npx vitest run src/pages/ProjectInspectionWorkDecision.test.tsx` → 1 file，6 tests passed。
- `cd frontend; npx vitest run src/pages/ProjectInspectionWorkCanvas.test.tsx` → 1 file，33 tests passed。
- `cd frontend; npx tsc --noEmit` → 無錯誤。
- `cd frontend; pnpm build` → 通過（僅既有 chunk 大小警告）。
- `cd frontend; npx playwright test e2e/formal-inspection-tracer.spec.ts` → 4 tests passed（41.2s），包含自適應畫布互動流程。

限制：多選共用同一條選取規則，瀏覽器流程只在單選時量測 computed style，未逐一量測每個多選節點；第一次啟動 Playwright 時 webServer 因後端 venv 首次建立超過 60 秒而逾時，重跑後正常。

## Comments

2026-11-27：由使用者回報「未選取節點左側仍有藍色線條、選取時仍有藍色陰影」建立；取代票 10 的內縮藍條與票 09 的光暈設計。

## Review fixes (2026-11-27)

- 覆核發現 `.inspection-canvas-scenario--error` 與後段 `.inspection-canvas-scenario` 同權重，紅色虛線情境外框被後面的中性外框覆蓋。
- `frontend/src/styles.css`：錯誤規則改為雙類別 `.inspection-canvas-scenario.inspection-canvas-scenario--error`，比照節點錯誤規則提高權重。
- `frontend/src/styles.test.ts`：新增樣式合約，斷言雙類別規則含紅色 `border-color` 與 `border-style: dashed`，且不再存在單一類別的錯誤選擇器。
- 紅燈（修正前）：`cd frontend; npx vitest run src/styles.test.ts` → `Error: styles.css 找不到選擇器 .inspection-canvas-scenario.inspection-canvas-scenario--error`。
- 綠燈：`cd frontend; npx vitest run src/styles.test.ts` → 16 passed。

本次未改動錯誤、待選、未啟用或連線路徑的其他樣式語意。
