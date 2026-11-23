# 09 — 完成畫布工具列、自動排列與復原歷史

**What to build:** 提供已驗證的七組畫布工具、情境快速定位、由使用者觸發的自動排列，以及本次頁面工作階段的畫布復原與重做，使大型流程可持續整理而不改變檢測語意。

**Blocked by:** 08 — 建立流程驗證與問題定位

**Status:** resolved

- [x] 下方置中工具列依序呈現選取／拖移、復原／重做、縮放／顯示全部、自動排列、情境管理、流程問題及完成檢測七組。
- [x] 工具列在桌面寬度不折行，空間不足時可水平捲動；完成檢測使用最右側主要文字按鈕。
- [x] 選取模式可選取、框選及拖曳節點把手；拖移模式的左鍵拖曳只平移畫布。
- [x] 提供縮小、縮放比例、放大、顯示全部；點擊比例回到 100%。重新進入作業時執行顯示全部，不永久保存視角。
- [x] 情境快速定位只調整視角並設定目前情境，不隱藏其他情境或修改資料。
- [x] 自動排列預設作用於目前情境；沒有目前情境時要求先選擇，不自行猜測。
- [x] 排列全部維持情境既有順序、統一寬度、共用步驟順序與最終結果位置。
- [x] 自動排列保留孤立節點於情境下方，不新增、刪除、改接連線或修改答案及內容。
- [x] 排列以獨立 layout adapter 使用成熟有向圖布局能力，不複製 Prototype 的臨時座標演算法。
- [x] 每次排列只保存一次最終位置並成為單一復原項目。
- [x] 支援 Ctrl+Z、Ctrl+Y、Ctrl+Shift+Z、Ctrl+A、Esc 與 Delete 的既定焦點規則；不提供複製貼上或多選刪除。
- [x] 離開或重新載入頁面後清除畫布歷史，但最後成功保存的資料與位置保持不變。

## Answer

**實作內容**

- 工具列（新檔 `frontend/src/pages/InspectionCanvasToolbar.tsx`，由 `InspectionWorkCanvas.tsx` 渲染於畫布正下方）：依規格固定七組順序：選取／拖移（兩個明確 Radio 工具）、復原／重做、縮放／顯示全部（縮小、比例、放大、顯示全部；比例按鈕以 `title` 提示點擊回到 100%）、自動排列（排列目前情境與排列全部兩個明確入口）、情境定位與管理（情境定位 Select、新增情境、已移除情境）、流程問題（既有數量按鈕）、完成檢測（最右側 `type="primary"` 文字按鈕，其行為先由 `guardCompletionByFlowProblems` 阻擋，無問題時顯示尚未啟用提示，待票 22 接上完成命令）。CSS（`frontend/src/styles.css`）：列 `flex-wrap: nowrap` + `width: max-content`，外層 `overflow-x: auto`，靠 `margin: 0 auto` 在可容納時置中、空間不足時靠左並可水平捲動；組間以分隔線區隔。情境定位 Select 設 `virtual={false}`，讓每個選項都是真正的 listbox option。沒有目前情境時按自動排列顯示 `role="status"` 提示要求先定位，不自行猜測。
- 畫布互動（`frontend/src/pages/InspectionWorkCanvas.tsx`）：選取模式 `selectionOnDrag` 且可拖曳節點把手、可連線與改接；拖移模式左鍵只平移（`panOnDrag`），並停用節點拖曳、框選、連線與改接。縮放比例由工具列直接訂閱 viewport store（`useStore`），避免平移或縮放每幀重繪整張畫布；進入作業時 `fitView` 顯示全部，視角不持久化。情境快速定位只做 `fitView` 並設定目前情境（目前情境以渲染期計算派生，情境被移出或刪除後自動失效），不隱藏、不改資料。
- 復原歷史（新檔 `frontend/src/pages/inspectionCanvasHistory.ts`）：頁面工作階段專屬的 before/after 快照堆疊（`recordCanvasHistory`／`undoCanvasHistory`／`redoCanvasHistory`，新命令會清除重做堆疊）。`ProjectInspectionWorkTab.tsx` 的 `WorkEditor` 為每一個改變結構的畫布命令記錄一筆：後端命令成功採用時（`runCommand`→`applyWorkUpdate`、`adoptStructureCommand`）、共用步驟刪除、選項排序、答案切換、位置拖曳（`onMoveNodes` 一次手勢一筆）、文字輸入在失焦提交時合併為一筆（`markTextEdit`／`commitTextEdit`）、自動排列一筆。復原／重做把結構回寫並立即排程保存；歷史存在元件 ref 中，重新載入或離開即清除，不影響已保存資料。
- 自動排列（新檔 `frontend/src/pages/inspectionCanvasAutoLayout.ts`，新依賴 `elkjs`）：獨立 layout adapter，頁面只交出結構與範圍、拿回純座標；內部以 ELK layered 演算有向分層圖（`elk.direction: RIGHT`、固定節點尺寸、以 EAST／WEST port 的座標順序保留判斷選項由上到下），入口不可到達的孤立節點排成情境下方一列；只回傳節點座標，`applyLayoutPositions` 只改 position，連線、答案與內容完全不動。範圍分「目前情境」與「排列全部」（全部只涵蓋參與情境，維持既有情境順序、統一寬度、共用步驟順序與最終結果，此三者本來就是派生座標）。
- 鍵盤（`InspectionWorkCanvas.tsx` 的 document 級監聽）：Ctrl+Z 復原、Ctrl+Y 與 Ctrl+Shift+Z 重做、Ctrl+A 選取目前畫布全部節點、Esc 清除選取、Delete 刪除單一選取項目（多選不刪、確認對話框開啟時不作用）；焦點在文字欄位（textarea、contenteditable 或文字類 input）時六個快捷鍵全部讓位給文字編輯。多選只移動：拖曳結束把整批位置一次交給 `onMoveNodes`，保存一次、成為單一復原項目。
- i18n：新增 `inspectionWork.canvas.*`（工具列、七組組名、工具、復原重做、縮放、排列、定位提示）與 `inspectionWork.complete.*`（完成檢測按鈕與尚未啟用提示），全部為繁體中文，無硬編碼顯示字串、無表情符號。本次無後端端點變更，`generated.ts` 無須重產。

**驗證（實際執行的命令與結果）**

- `pnpm typecheck` → 後端 pyright 0 errors、前端 `tsc --noEmit` 通過。
- `pnpm --filter uavshield-frontend exec eslint .` → 通過。
- `pnpm api:types:check` → 通過（`frontend/src/api/generated.ts` 無差異）。
- Prettier：本票新增檔案以 `prettier --check` 通過；修改過的既有共用檔案以 `prettier --check --end-of-line crlf` 通過。整包 `pnpm --filter uavshield-frontend format:check` 在本機 CRLF checkout 下對未修改的基線檔案（如 `src/api/client.ts`）即失敗，屬既有環境問題，非本票引入。
- Vitest 逐檔執行（依 `docs/engineering/testing.md` 的逐檔驗收；一次跑多檔會出現已知 5 秒逾時浮動，重跑皆通過）：
  - `pnpm --filter uavshield-frontend exec vitest run src/pages/ProjectInspectionWorkCanvasToolbar.test.tsx` → 12 passed（七組順序與最右側主要按鈕、工具切換、縮放與回到 100%、未選擇情境的排列提示、定位只動視角、排列單一保存與單一復原項目、復原重做、文字欄位焦點快捷鍵失效、Ctrl+A／Esc／Delete 規則、多選一次保存、完成檢測閘門與提示、重載清除歷史且保存不變）
  - `... ProjectInspectionWorkCanvas.test.tsx` → 15 passed；`... ProjectInspectionWorkFlowProblems.test.tsx` → 6 passed；`... ProjectInspectionWorkScenarioLifecycle.test.tsx` → 7 passed
  - `... ProjectInspectionWorkTab.test.tsx` → 14 passed；`... ProjectInspectionWorkDecision.test.tsx` → 6 passed；`... ProjectInspectionWorkFields.test.tsx` → 11 passed；`... ProjectInspectionWorkTabNavigation.test.tsx` → 6 passed；`... ProjectInspectionWorkPeriod.test.tsx` → 4 passed；`... ProjectInspectionWorkMode.test.tsx` → 6 passed；`... ProjectInspectionWorkJudgment.test.tsx` → 4 passed；`... ProjectInspectionWorkMaterials.test.tsx` → 16 passed
  - 模組檔：`inspectionCanvasHistory.test.ts` → 5 passed、`inspectionCanvasAutoLayout.test.ts` → 5 passed、`inspectionCanvasLayout.test.ts` → 11 passed、`inspectionFlowProblems.test.ts` → 10 passed、`inspectionActivePath.test.ts` → 5 passed、`inspectionConnections.test.ts` → 13 passed、`inspectionFieldTokens.test.ts` → 5 passed、`inspectionJudgment.test.ts` → 7 passed
- `uv run --project backend pytest backend` → 496 passed（後端本票無變更，作基線確認）。
- E2E：依指示未執行完整 `pnpm test:e2e`；本票未新增或修改 e2e spec，後端 API 未變更。
- 合併：`git merge integration/inspection-workbench` → `Already up to date.`（完成時整合分支仍在 1865058，本分支已包含其全部內容，無衝突需解）。
