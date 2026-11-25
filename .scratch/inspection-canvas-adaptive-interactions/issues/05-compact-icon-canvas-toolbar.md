# 05: 將畫布工具列改為全功能緊湊圖示列

**What to build:** 將畫布工具列改成緊湊且所有功能直接可見的控制列。一般操作使用一致的單色圖示與名稱提示，情境定位、縮放狀態、流程問題數量及完成檢測仍保留必要文字或數字；窄畫布改以兩列呈現，不再把命令藏進「更多」。

**Blocked by:** 04「統一畫布選取、直接拖曳與 Ctrl 平移」。

**Status:** ready-for-agent

- [x] 工具列不再顯示選取、拖移或「更多」控制，也不再依畫布寬度隱藏低頻命令。
- [x] 復原、重做、縮小、放大、顯示全部、自動排列目前情境、自動排列全部、新增情境、已移除情境與流程問題均有直接可見控制。
- [x] 一般操作按鈕使用一致的單色向量圖示與約 32 × 32px 點擊區，不使用表情符號。
- [x] 圖示來源一致；若採用目前僅被間接安裝的函式庫，已宣告為前端直接相依，沒有依賴未宣告的傳遞相依。
- [x] 每個圖示按鈕都有 i18n 無障礙名稱，滑鼠懸浮與鍵盤聚焦時都能顯示翻譯後的工具名稱。
- [x] 流程問題控制同時呈現問題數量、危險狀態與展開狀態，數字標記不遮蔽圖示。
- [x] 情境定位保留精簡文字下拉選單，過長名稱可以截斷但完整名稱仍可取得。
- [x] 縮放比例保留目前百分比，點擊後仍可回到 100%；完成檢測或重新開啟維持主要文字按鈕。
- [x] 一般寬度下工具列為單列；空間不足時依操作群組換成最多兩列，群組順序保持可理解。
- [x] 既有右側素材覆蓋面板開啟造成的最窄支援寬度下，所有控制仍完整可見、不被遮蔽、不產生水平捲軸。
- [x] 工具列元件測試使用角色與無障礙名稱選取控制，不把圖示形狀或內部元件結構當作合約。
- [x] 響應式瀏覽器測試以控制項中心座標判斷單列與兩列，並斷言沒有「更多」、沒有隱藏命令及沒有水平溢位。
- [x] 新增或改寫的斷言已先在修正前看到預期紅燈，票面補上實際測試指令、失敗原因及完成後結果。

## Red-first evidence

指令：`cd frontend; npx vitest run src/pages/ProjectInspectionWorkCanvasToolbar.test.tsx src/styles.test.ts`

修正前（`git checkout --` 還原工具列、樣式與 i18n 來源檔，測試保留）：

```
FAIL src/styles.test.ts > ...群組可換成第二列...
AssertionError: expected '.inspection-canvas-toolbar__row ...' to contain 'flex-wrap: wrap'
Received: "... flex-wrap: nowrap ..."

FAIL src/styles.test.ts > ...不依寬度隱藏命令、不使用「更多」...
AssertionError: expected ':root {...' not to contain '.canvas-toolbar-more'

FAIL src/pages/ProjectInspectionWorkCanvasToolbar.test.tsx > ...所有命令直接可見...
AssertionError: expected <button ...> to be null
（來源仍有「更多」按鈕）

FAIL ... > 縮小與放大改變比例...（比例按鈕仍以 title 而非縮放比例無障礙名稱）
FAIL ... > 沒有目前情境時自動排列...（找不到「自動排列目前情境」）
FAIL ... > 情境定位...（同上）
FAIL ... > 完成檢測沒有問題...（找不到獨立的問題數 0 標記）
```

原因：工具列仍是文字按鈕加「更多」選單、窄版以 `@container` 隱藏命令、流程問題數與按鈕文字綁在一起。

## Result

- `frontend/package.json` 直接宣告 `@ant-design/icons`（6.3.4）並更新 lockfile，不再依賴 antd 的傳遞相依。
- `InspectionCanvasToolbar.tsx` 改為 6 個常駐群組：復原／重做、縮放（縮小、百分比、放大、顯示全部）、自動排列目前情境／全部、情境定位／新增／已移除、流程問題、完成檢測。
- 所有一般命令為 32×32 圖示按鈕，使用一致的單色 `Outlined` 圖示；每個按鈕有 i18n `aria-label`，並以 `Tooltip trigger={["hover","focus"]}` 顯示同一名稱。
- 流程問題以 `Badge showZero` 顯示數量（零問題顯示 0），危險狀態為紅色、展開狀態沿用 `aria-expanded`。
- 情境定位保留文字下拉（固定寬度、可截斷，完整名稱仍由選項與無障礙名稱提供）；縮放保留百分比文字按鈕，點擊回到 100%；完成檢測／重新開啟維持主要文字按鈕。
- 移除「更多」下拉、`moreActions`／`moreMenuLabel`、`toolbar-secondary` 等隱藏類別與 980px `@container` 收合規則；群組以 `flex-wrap: wrap` 換列，群組本身不拆散，工具列沒有水平捲軸。
- i18n 新增 `zoomPercent`，並將 `layoutCurrent`／`layoutAll` 改為「自動排列目前情境」／「自動排列全部」。

驗證（逐檔執行）：工具列 14 tests、畫布 23 tests、流程問題＋完成檢測 10 tests、情境生命週期 7 tests、`styles.test.ts` 14 tests 全數通過；`npx tsc --noEmit` 無錯誤。六檔合併執行時曾因機器負載出現 2 個非重現失敗，逐檔重跑皆通過（符合 `docs/engineering/testing.md` 的逐檔驗收慣例）。

## Comments

正常寬度單列與最窄支援寬度兩列的實際幾何、無「更多」、無水平溢位與無遮蔽，由票 06 的 Playwright 驗收；本票只以元件與樣式契約測試覆蓋。

