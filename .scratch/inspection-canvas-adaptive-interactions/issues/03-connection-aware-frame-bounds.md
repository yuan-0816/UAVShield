# 03: 讓連線與已提交內容共同決定情境框

**What to build:** 在節點位置之外，讓可見連線、箭頭與節點實際尺寸共同決定專案檢測情境框的內容邊界。刪除連線或降低節點高度後，框應收斂到目前實際內容；文字輸入則只在提交邊界重排，避免打字時持續晃動。

**Blocked by:** 02「讓情境框隨節點即時雙向縮放」。

**Status:** ready-for-agent

- [x] 情境框尺寸納入情境內所有可見連線、箭頭與必要安全距離，不只計算節點矩形。
- [x] 連線範圍以確定且可測試的幾何資料計算，不以瀏覽器當下的 SVG DOM 掃描作為唯一真相來源。
- [x] 連線超出單純節點外框時，情境框仍完整包住線路與箭頭且保留固定內距。
- [x] 刪除連線後，如果內容邊界縮小，情境框與後續情境立即收斂。
- [x] 刪除圖片、判斷選項或其他會降低節點高度的已提交內容後，框依新的實際尺寸縮小。
- [x] 文字輸入的中間草稿不逐鍵改變框尺寸；提交或離開輸入欄後才依最新量測結果重排一次。
- [x] 空情境、沒有連線的情境及只有單一節點的情境仍維持合法最小尺寸與一致內距。
- [x] 連線與節點高度造成的重排不改變情境順序、統一寬度規則或目前 viewport。
- [x] 純版面測試涵蓋連線外擴、箭頭安全距離、刪除連線、節點高度降低、空情境及文字提交邊界。
- [x] 正式畫布元件測試證明已提交內容尺寸會更新框，而文字輸入中的每次按鍵不會造成整體重排。
- [x] 新增或改寫的斷言已先在修正前看到預期紅燈，票面補上實際測試指令、失敗原因及完成後結果。

## Red-first evidence

指令：`cd frontend; npx vitest run src/pages/inspectionCanvasLayout.test.ts src/pages/ProjectInspectionWorkCanvas.test.ts`

修正前（暫時移除 `placeScenario` 內合併 `innerEdgeBounds` 的三行，只保留節點邊界）：

```
FAIL src/pages/inspectionCanvasLayout.test.ts > ...連線參與情境框尺寸（票 03）> 連線繞行超出節點下緣時...
AssertionError: expected 548 to be 580

FAIL src/pages/inspectionCanvasLayout.test.ts > ...> 刪除連線後框依節點邊界收斂...
AssertionError: expected 548 to be less than 548

FAIL src/pages/inspectionCanvasLayout.test.ts > ...> 節點高度降低後框依新的量測與連線範圍縮小
AssertionError: expected 916 to be 948

FAIL src/pages/ProjectInspectionWorkCanvas.test.tsx > ...> 連線繞行超出節點下緣時，情境框一併涵蓋線路、箭頭與內距
Expected: "580px"  Received: "548px"
```

原因：框尺寸只從節點矩形計算，沒有把 smooth-step 出線段與箭頭標記納入內容邊界。文字逐鍵不重排的斷言在修正前即通過（既有草稿邊界），保留為回歸保護。

## Result

- `inspectionCanvasLayout.ts`：新增 `innerEdgeBounds`，以確定幾何（兩端 handle 點 + `edgeRouteOffset` 20 + `edgeArrowAllowance` 12 的外向 stub）取得連線範圍，併入 `placeScenario` 的內容邊界；決策選項連線固定自右緣計算，缺少節點或非法 handle 時跳過。
- `CANVAS_LAYOUT` 新增 `edgeRouteOffset`、`edgeArrowAllowance`，箭頭與線寬由 `scenarioPadding` 之外的安全距離涵蓋。
- 純版面測試涵蓋連線外擴、箭頭安全距離、刪除連線、節點高度降低、決策選項端點、無連線／單節點／空情境。
- 正式畫布測試涵蓋連線參與框尺寸，以及文字逐鍵不重排、提交（失焦）後才接受新量測並更新框。

驗證：`npx vitest run src/pages/inspectionCanvasLayout.test.ts src/pages/ProjectInspectionWorkCanvas.test.ts` → 2 files, 52 tests passed。

## Comments

連線幾何刻意不讀取 SVG DOM；正式瀏覽器的實際連線外觀與框線間距由票 06 驗收。

