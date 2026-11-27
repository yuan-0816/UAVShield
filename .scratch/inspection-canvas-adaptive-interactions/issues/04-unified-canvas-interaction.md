# 04: 統一畫布選取、直接拖曳與 Ctrl 平移

**What to build:** 取消選取與拖移兩種畫布工具，改成固定的單一互動模式。檢測人員可直接選取及拖動節點、從空白處框選，並在按住 Ctrl 時暫時平移畫布；文字、圖片、按鈕、選項與連線操作仍保留原本語意，專案共用步驟仍維持固定位置。

**Blocked by:** None (can start immediately).

**Status:** resolved

- [x] 畫布不再保存或切換選取／拖移工具狀態，工具列與既有窄版選單不再提供這兩個控制。
- [x] 點擊節點會立即單選，Ctrl 點擊可加入或移出多選，點擊空白處或按 Esc 可清除選取。
- [x] 已選節點以明確藍色外框與淡色陰影呈現，多選時每個節點都顯示一致狀態。（2026-11-26 由票 09 改為較粗深藍外框、白色分離環與柔和光暈，與有效路徑細藍框區分；票 10 再把藍色外框保留給選取，有效路徑改用左緣內縮藍條。）
- [x] 選取樣式不會覆蓋錯誤、有效路徑、待選或未啟用等既有狀態語意。
- [x] 情境內節點不再需要專用拖曳把手；從節點背景、邊框及非互動內容可直接開始拖曳。（2026-11-26 由票 09 補強：拖曳不因儲存中、未儲存或儲存失敗停用，只有已完成作業與 Ctrl 平移會停用。票 10 補強：動作列容器不再整列排除拖曳，按鈕旁與按鈕之間的空白也可開始拖曳。）
- [x] 文字輸入、按鈕、圖片、判斷選項及連線端點不會誤觸節點拖曳，仍執行各自操作。（票 10 修訂：只有這些互動控制本身排除拖曳，不再以整個動作列或容器代為排除。）
- [x] 一般拖曳空白處執行框選；按住 Ctrl 拖曳畫布任一處改為平移（2026-11-26 由票 07 擴大），放開 Ctrl 後立即恢復一般框選。（2026-11-26 由票 09 補強：情境框內的空白表面也算一般空白。）
- [x] 拖曳任一已選節點會一起移動其他可拖動的已選節點，並維持一次儲存與一次復原命令。
- [x] 專案共用步驟可被選取及編輯，但不會因單獨拖曳、群組拖曳或全選而寫回位置。
- [x] 情境框標題列原有的情境排序拖曳維持可用，系統起始點、最終結果與情境框本體的既有限制不放寬。
- [x] Ctrl+A、Delete、Ctrl+Z、Ctrl+Y、Ctrl+Shift+Z 與既有自動排列繼續可用；輸入欄取得焦點時快捷鍵只作用於文字。
- [x] 復原紀錄仍只存在本次頁面工作階段，不新增跨重新載入或跨開啟歷史，也不新增說明文字。
- [x] 元件測試涵蓋直接拖曳、控制項排除、單選、多選、框選、群組移動、Ctrl 平移、共用步驟固定及快捷鍵焦點邊界。
- [x] 新增或改寫的斷言已先在修正前看到預期紅燈，票面補上實際測試指令、失敗原因及完成後結果。

## Red-first evidence

指令：`cd frontend; npx vitest run src/pages/ProjectInspectionWorkCanvasToolbar.test.tsx src/pages/ProjectInspectionWorkCanvas.test.tsx src/styles.test.ts`

修正前（`git checkout --` 還原畫布、工具列與樣式三個來源檔，測試保留）：

```
FAIL src/styles.test.ts > ...選取時以藍框與陰影回饋...
AssertionError: expected '.react-flow__node.selectable.selected ...' to contain 'outline: 2px solid #1677ff'
Received: "... outline: 2px solid var(--teal); ..."

FAIL src/pages/ProjectInspectionWorkCanvas.test.tsx > ...節點一般表面可直接拖曳...
AssertionError: expected <div ...></div> to have a length of +0 but got 1
（來源仍有 .inspection-canvas-node__drag 拖曳把手）

FAIL src/pages/ProjectInspectionWorkCanvasToolbar.test.tsx > 畫布工具列 > 七組依序呈現...
AssertionError: expected [ '選取與拖移', ... ] to deeply equal [ '復原與重做', ... ]

FAIL src/pages/ProjectInspectionWorkCanvasToolbar.test.tsx > ...按住 Ctrl 暫時平移...
AssertionError: expected 'Shift' to be null
```

原因：工具列仍提供選取／拖移雙工具、ReactFlow 仍以 `tool` 決定 `selectionKeyCode`／`panOnDrag`、節點仍靠專用把手拖曳、選取仍是 teal 外框。

## Result

- 移除 `CanvasTool`、`tool` state、工具列工具群組與「更多」內的選取／拖移項目；畫布僅保留單一常態模式。
- 新增 `useCtrlHeld`：Ctrl 或 Meta 按住時 `panOnDrag=true`、`selectionOnDrag=false`，放開或視窗失焦立即恢復；`selectionKeyCode=null`，Ctrl 點擊多選沿用 React Flow 預設 `multiSelectionKeyCode`。
- 節點移除 `DragGrip` 與 `dragHandle`；操作、結果、判斷節點的一般表面可拖曳。文字輸入、插入欄位、節點動作區、圖片圖組（`.inspection-figures.nodrag`）、判斷選項與連線端點各自保留操作。共用步驟維持 `nodrag nopan` 與 `draggable: false`，情境框仍只從標題列握把拖曳排序。
- 選取樣式改為藍框 `#1677ff` 加淡藍陰影，且維持錯誤、有效路徑、待選狀態的邊框宣告。
- 刪除不再使用的 i18n `canvas.toolGroup`、`canvas.toolSelect`、`canvas.toolPan`、`canvas.dragHandle`。
- 元件測試涵蓋直接拖曳、控制項排除、多選群組移動、Ctrl 平移屬性切換、共用步驟選取但不寫回位置、快捷鍵焦點邊界；框選與實際指標事件由票 06 瀏覽器流程驗收。

驗證：`npx vitest run src/pages/ProjectInspectionWorkCanvasToolbar.test.tsx src/pages/ProjectInspectionWorkCanvas.test.tsx src/styles.test.ts` → 3 files, 50 tests passed；`npx tsc --noEmit` 無錯誤。

## Comments

React Flow 沒有原生「僅 Ctrl 平移」設定，因此以全域按鍵狀態切換 `panOnDrag`；此狀態不保存，也不寫入節點或歷史。

2026-11-26：票 07 取代本票「只有空白拖曳可平移」與 `panOnDrag` 的做法；Ctrl 按住時改為整張畫布皆可拖曳平移。

2026-11-26：票 09 補強本票三處行為：節點拖曳與連線不因儲存階段停用；選取環改為與有效路徑細藍框明顯不同的深藍粗框；情境框內空白表面可開始框選。

2026-11-26：票 10 再補強兩處：藍色外框只保留給選取，有效路徑改用左緣內縮藍條；動作列只由按鈕本身排除拖曳，容器與按鈕間空白仍可拖動節點。



2026-11-27：本票的「選取藍框加淡色陰影」由票 11 改為只保留藍色外框線；「情境框標題列拖曳排序」由票 14 改為緊湊上下圖示按鈕。其餘互動契約仍成立。
