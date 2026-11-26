# 07: 按住 Ctrl 時整張畫布皆可平移

**What to build:** 把 Ctrl 平移從「只有空白背景可拖曳」擴大到整張畫布。按住 Ctrl 時，從節點表面、文字輸入、按鈕、圖片／圖組、情境框背景、連線與連線標籤開始拖曳都能平移 viewport；拖曳中的節點不得移動或縮放，文字不得被拖曳選取後殘留。Ctrl 點擊節點仍切換多選，放開 Ctrl 立即恢復一般框選與節點拖曳。不新增工具模式、觸控或中鍵手勢。

**Blocked by:** None.

**Status:** ready-for-agent → claimed

- [x] 按住 Ctrl 時，從節點表面、文字輸入、按鈕、圖片／圖組、情境框背景、連線或連線標籤開始拖曳都會平移畫布。
- [x] 平移只在移動超過門檻後開始；未達門檻的 Ctrl 點擊仍切換節點多選，不平移也不移動節點。
- [x] Ctrl 拖曳期間節點位置與尺寸不變，文字選取不殘留；平移結束後不會誤觸節點點擊。
- [x] 放開 Ctrl（或視窗失焦）立即停止平移並恢復一般空白框選、節點直接拖曳與連線操作。
- [x] 一般空白拖曳仍框選，節點表面一般拖曳仍移動節點；沒有重新引入選取／拖移工具模式。
- [x] 規格中的 Ctrl 平移描述與實作決策已標記 2026-11-26 修訂，並同步更新受影響的測試決策。
- [x] 純門檻／位移輔助函式有單元測試；畫布元件測試涵蓋從文字輸入拖曳平移、節點位置不變、Ctrl 點擊多選與放開後恢復框選。
- [x] 正式瀏覽器流程從節點文字輸入開始 Ctrl 拖曳，斷言 viewport 改變、節點畫布位置不變、選取不變、文字未殘留選取，並在放開 Ctrl 後恢復空白框選。
- [x] 紅燈證據已記錄實際指令與失敗輸出；完成後記錄逐檔測試、型別檢查、建置與瀏覽器流程結果。

## Red-first evidence

指令一：`cd frontend; npx vitest run src/pages/inspectionCanvasPan.test.ts`

```
FAIL  src/pages/inspectionCanvasPan.test.ts
Error: Failed to resolve import "./inspectionCanvasPan" from "src/pages/inspectionCanvasPan.test.ts". Does the file exist?
```

指令二：`cd frontend; npx vitest run src/pages/ProjectInspectionWorkCanvas.test.tsx -t "Ctrl 平移"`

```
FAIL src/pages/ProjectInspectionWorkCanvas.test.tsx > 檢測作業畫布 Ctrl 平移（票 07） > 按住 Ctrl 從節點文字輸入拖曳時平移畫布，節點位置與選取不變
AssertionError: expected true to be false
  at expect(capturedCtrlPan().nodesDraggable).toBe(false)
（Ctrl 按住時舊實作仍允許節點拖曳，且 panOnDrag 仍為 true，沒有自訂畫布平移。）
```

修正期間另有一次測試自身的紅燈：結果節點誤用操作節點的 placeholder，`getByPlaceholderText("尚未填寫操作內容")` 找不到元素；改為結果節點實際的「尚未填寫結果敘述」後通過。這不是產品行為缺陷。

## Result

- 新增 `inspectionCanvasPan.ts`：4px 啟動門檻（含對角線距離）與 viewport 位移純函式。
- 畫布外層以捕獲階段 `pointerdown` 啟動平移，`pointermove` 超過門檻才 `setViewport`；Ctrl 按住時 `nodesDraggable`、`nodesConnectable`、`selectionOnDrag` 與 React Flow 原生 `panOnDrag` 全部關閉。
- 平移中阻止原生 dragstart、持續清除文字選取；平移結束後吞掉緊接的 click，避免 Ctrl 拖曳意外切換選取。放開 Ctrl 或視窗失焦立即結束平移。
- 空白框選、節點直接拖曳、Ctrl 點擊多選與連線操作在放開 Ctrl 後維持原行為。

驗證（皆實際執行）：
- `npx vitest run src/pages/inspectionCanvasPan.test.ts` → 1 file，3 tests passed。
- `npx vitest run src/pages/ProjectInspectionWorkCanvas.test.tsx` → 1 file，25 tests passed。
- `npx vitest run src/pages/ProjectInspectionWorkCanvasToolbar.test.tsx` → 1 file，14 tests passed。
- `npx vitest run src/styles.test.ts` → 1 file，14 tests passed。
- `npx tsc --noEmit` → 無錯誤。
- `pnpm build` → 通過（僅既有 chunk 大小警告）。
- `npx playwright test e2e/formal-inspection-tracer.spec.ts --grep "自適應畫布互動"` → 1 passed（46.2s）。

限制：瀏覽器流程只從節點文字輸入驗證；現有流程沒有圖片／圖組素材，未額外建立圖片夾具。節點一般表面由元件測試涵蓋，按鈕、圖片、情境框、連線與標籤共用同一畫布外層捕獲路徑。

## Comments

- 平移改由畫布外層的捕獲階段指標處理負責，React Flow 的 `panOnDrag` 固定關閉；Ctrl 按住時同時關閉節點拖曳與連線，避免拖曳起點落在節點或端點時仍移動內容。
- 未採用覆蓋層攔截，因為那會連帶阻斷 Ctrl 點擊的節點多選；改以移動門檻區分點擊與拖曳，並在平移結束後吞掉緊接的 click。
