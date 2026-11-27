# 06: 完成響應式檢測畫布整合驗收

**What to build:** 將精簡頁首、自適應專案檢測情境框、單一畫布互動與緊湊工具列整合成在所有正式支援視窗寬度都可操作的檢測作業工作區。檢測人員在側邊覆蓋面板開啟或關閉時，仍能看見完整控制、穩定拖曳流程且不遇到遮蔽或文件捲軸。

**Blocked by:** 01「精簡檢測作業頁首」、03「讓連線與已提交內容共同決定情境框」、05「將畫布工具列改為全功能緊湊圖示列」。

**Status:** resolved

- [x] 正式瀏覽器流程以實際指標事件把節點向外再向內拖曳，情境框連續擴張及縮小、後續情境同步移動、外層節點保持置中。
- [x] 同一流程證明拖曳重排不改變 viewport transform，不會自動平移、縮放、顯示全部或重新置中。
- [x] 正式瀏覽器流程驗證一般空白拖曳形成框選、Ctrl 點擊執行多選、Ctrl 加畫布任一處拖曳平移（2026-11-26 由票 07 擴大），以及放開 Ctrl 後恢復框選。（2026-11-26 由票 09 擴大到情境框內空白，並同時驗證框內互動區仍可用。）
- [x] 群組拖曳會移動可拖動的已選節點，但專案共用步驟維持固定；情境標題排序仍可操作。（票 10 補強：動作列按鈕旁的空白也能開始拖曳，按鈕本身仍執行自己的操作。）
- [x] 在既有各支援視窗寬度下，頁首標題保持單行且完整名稱可取得；儲存狀態與管理操作不與標題重疊。
- [x] 寬畫布工具列為單列，窄畫布最多兩列；左右覆蓋面板開啟時，工具列與面板互不遮蔽。
- [x] 所有支援版面均不顯示「更多」、不隱藏畫布命令、不產生工具列水平捲軸，也不產生文件層級捲軸。
- [x] 精簡頁首確實增加畫布可用高度，畫布工具列、圖例、提示及側邊面板仍位於可操作範圍。
- [x] 圖示 Tooltip 已以滑鼠懸浮與鍵盤聚焦驗收，所有圖示按鈕可由無障礙名稱辨識。
- [x] 已更新或取代所有仍鎖定「框只增不減」、「專用節點把手」、「選取／拖移雙工具」、「工具列不換列」或「窄版使用更多」的舊測試與註解。
- [x] 受影響的前端逐檔測試、型別檢查、建置與正式瀏覽器流程均通過，並列出實際執行範圍與結果。
- [x] 所有新增或改寫斷言的紅燈證據已分別記在來源票券，本票不以最終綠燈反推未曾執行的紅燈。

## Red-first evidence

來源票券（01、02、03、04、05）已各自記錄修正前的紅燈與失敗輸出；本票的瀏覽器流程直接斷言那些契約的最終行為，不重複以綠燈反推。開發本票期間實際遇到的紅燈與修正：

1. `Ctrl 平移沒有改變 viewport`：React Flow 的 d3-zoom filter 會拒絕 Ctrl 修飾的 mousedown，即使 `panOnDrag=true`。修正為同時設定 `panActivationKeyCode="Control"`，並在畫布容器加上 `data-panning` 供測試確認按鍵狀態。
2. `框選後選取數為 0`：React Flow 預設 `selectionMode="full"`，框選矩形只到節點中心時不算完整包含。測試改為拖過節點完整邊界後通過。

## Result

- `e2e/project-workspace-layout.spec.ts`：四種 viewport 下斷言單一組合標題、單行 `nowrap` 與完整 `title`、頁首高度（寬版 <60px、窄版 <100px）、寬版身分與控制同列、工具列群組列數（寬版 1 列、其餘 ≤2）、無「更多」、十項命令與流程問題／情境定位全部可見、無水平溢位、面板不遮蔽、document 無捲軸，並以滑鼠懸浮與鍵盤聚焦驗證 Tooltip。
- `e2e/formal-inspection-tracer.spec.ts`：更新窄版工具列驗收為「可換列、最多兩列、全部命令直接可見、無更多、無水平捲軸」。
- 新增正式瀏覽器流程「自適應畫布互動」：實際指標事件把節點向外再向內拖曳，斷言情境框連續擴張／縮小、下方情境同步移動、viewport 完全不變；一般空白拖曳形成框選、Ctrl 點擊多選、Ctrl 空白拖曳平移、放開 Ctrl 恢復框選；Ctrl+A 群組拖曳同時移動兩個節點且共用步驟不被寫回位置；情境標題列拖曳排序後順序改變。
- 移除過時的 `TOOLBAR_COLLAPSE_CONTAINER_PX` 與「工具列不折行／收進更多」註解。

驗證：
- `npx playwright test e2e/formal-inspection-tracer.spec.ts e2e/project-workspace-layout.spec.ts` → 5 tests passed（1.1m）。
- `pnpm build`（typecheck + vite build）通過。
- 受影響 Vitest 逐檔通過：WorkTab 16、Navigation 11、Mode 6、Period 4、SidePanel 4、Copy 5、Canvas 23、Toolbar 14、FlowProblems 6、Completion 4、ScenarioLifecycle 7、TextInput 10、Judgment 4、Styles 14。

## Comments

票 01 至 05 的紅燈證據保留在各自票面；本票只新增跨功能整合與實際指標事件的瀏覽器驗收。

Code review 後補強：
- `canvasViewportTransform` 與 `toolbarRowCount` 抽到 `e2e/workspace-helpers.ts`，兩支 spec 共用，移除重複的列數計算與 transform 解析；transform 不是 matrix 時直接拋錯，不再靜默回退假值。
- 新流程改用 `boxOf` 取得幾何，取不到時立即失敗，移除靜默 `return` 的略過路徑。
- Ctrl 只認 `Control`（移除 `Meta` 的額外語意）；`panActivationKeyCode="Control"` 保留，因為 React Flow 的 d3 filter 會拒絕 Ctrl 修飾的拖曳。
- 選取陰影改為 `--canvas-selection` token，並補「已選取的有效路徑保留原路徑陰影」規則與樣式測試。
- 2026-11-26：票 07 取消 React Flow 原生 `panActivationKeyCode`／`panOnDrag` 平移，改由畫布指標處理；上述紅燈 1 的修正已被取代。
- 2026-11-26：票 09 擴充本票的瀏覽器流程，加入情境框內空白框選、框內 Ctrl 平移、更多選單與既有握把／名稱／新增入口的同步驗收。
- 2026-11-26：票 10 補強本票的拖曳與選取驗收：新增從動作列按鈕旁空白開始拖曳的正式流程，並把有效路徑改為左緣內縮藍條、藍色外框只留給選取。

## Comments (2026-11-27)

選取外框樣式改由票 11 驗收；情境排序改由票 14 的上下圖示按鈕驗收，不再使用標題列拖曳；Delete 與結果節點刪除分別由票 12、13 驗收。
