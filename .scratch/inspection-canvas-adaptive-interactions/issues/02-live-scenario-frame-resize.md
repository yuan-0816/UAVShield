# 02: 讓情境框隨節點即時雙向縮放

**What to build:** 讓專案檢測情境框依目前節點內容即時擴張或縮小。檢測人員將節點拖向外側時，框要立即包住內容；將節點拖回內側時，框也要在拖曳過程中立即收斂，下方情境同步移動而不留下框內或框外空槽。

**Blocked by:** None (can start immediately).

**Status:** resolved

- [x] 情境框不再把本次頁面工作階段曾到達的最大尺寸永久當作下限。
- [x] 節點向右或向下拖曳時，所屬情境框在拖曳過程中立即擴張，不裁切節點。
- [x] 節點移回內側時，所屬情境框在拖曳過程中立即縮小，不等待放開滑鼠或額外整理命令。
- [x] 每個情境框至少維持 480 × 220，並在節點內容外保留固定內距。
- [x] 上方情境框高度改變時，後續情境依原順序同步上下移動，情境之間維持固定間距且不保留歷史槽位。
- [x] 所有參與檢測的情境框持續使用目前所需的統一最大寬度；最寬情境變化時全部框同步調整。
- [x] 起始點、專案共用步驟與最終結果依新的情境堆疊總高度持續置中。
- [x] 自動版面重算不會改變目前 viewport，不會自行顯示全部、平移、縮放或重新置中視角。
- [x] 刪除節點後框尺寸、後續情境位置及外層節點位置立即收斂，情境順序保持不變。
- [x] 純版面測試涵蓋向外拖曳、向內拖曳、刪除節點、空情境、多情境、統一寬度、最小尺寸、固定內距及 viewport 穩定性。
- [x] 原本斷言情境框「只增不減」的測試已改為新的雙向內容驅動合約。
- [x] 新增或改寫的斷言已先在修正前看到預期紅燈，票面補上實際測試指令、失敗原因及完成後結果。

## Red-first evidence

指令：`cd frontend; npx vitest run src/pages/inspectionCanvasLayout.test.ts src/pages/ProjectInspectionWorkCanvas.test.ts`

修正前（`git checkout -- frontend/src/pages/InspectionCanvasLayout.ts frontend/src/pages/InspectionWorkCanvas.tsx`）：

```
FAIL src/pages/ProjectInspectionWorkCanvas.test.tsx > 檢測作業畫布情境框依目前內容雙向縮放（票 02）> 節點實測縮回後情境框立即縮小，不保留先前的擴張尺寸
Expected: "220px"
Received: "480px"
```

原因：畫布把上一輪情境框尺寸存成 `frameSizes` 下界，`retainFrameSizes` 只取最大值，量測縮回後仍回報 480px。純版面測試在未傳入保留尺寸時原本就會雙向縮放，因此紅燈由呼叫端（正式畫布）斷言證明；其餘純版面斷言是新的雙向合約與回歸保護。

## Result

- `inspectionCanvasLayout.ts`：移除 `frameSizes` 選項、`growFrameSize` 與 `retainFrameSizes`；框尺寸改為 `max(480, 內容右緣 + 16)`、`max(220, 內容下緣 + 16)`。
- `InspectionWorkCanvas.tsx`：移除保留尺寸 state 與合併呼叫，量測、拖曳位置直接驅動版面。
- 純版面測試改寫為雙向合約：向外／向內、刪除節點、空情境、單節點、統一寬度、外層置中、多節點拖曳、拖曳整框、版面輸出不含視窗狀態。
- 正式畫布測試改寫「只擴張不縮小」為「實測縮回後立即縮小」。

驗證：`npx vitest run src/pages/inspectionCanvasLayout.test.ts src/pages/ProjectInspectionWorkCanvas.test.ts` → 2 files, 45 tests passed。

## Comments

2026-11-26：票 08 取代本票「框只往右／下成長」的隱含左／上基準。節點或連線 stub 往左、往上超出內距時，整欄情境框一起移動；左側最多使用一份 `columnGap`，用盡後節點停在固定內距。本票其餘雙向縮放與外層置中契約仍成立。


