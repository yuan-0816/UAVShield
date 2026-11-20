# 27 — 修復畫布視覺缺陷（框底透明、實際量測、溢出規則）

**What to build:** 依偏離報告 `.scratch/inspection-workbench/ui-review-vs-prototype.md` 第二節根因三、根因四與票 A 規格修復畫布三個視覺缺陷：

1. **情境框白底蓋掉邊線（根因四）**：`styles.css:842` 框底 `#ffffff` 不透明，React Flow 邊線 svg 在節點圖層之前、框 `zIndex:0`（`InspectionWorkCanvas.tsx:1712`），框內連線全部被蓋住。改為可透出邊線的半透明底（Prototype 參考值 `rgb(233 241 243 / 56%)`，見 `InspectionWorkbenchPrototype.css:942`），只保留框線。
2. **框與節點尺寸用常數估算（根因三）**：`inspectionCanvasLayout.ts:103-126、159-178、227-247` 與 `InspectionWorkCanvas.tsx:1788-1790` 用固定常數（操作節點 132px），實際內容（把手＋標籤＋textarea＋按鈕＋gap）超過 140px，加上錯誤清單與圖組更寬，內容溢出壓過框線且無 `overflow` 規則（`styles.css:778-788`）。改用實際量測（React Flow `measured`／ResizeObserver）計算框尺寸，納入拖曳中的位置。
3. **溢出與自動增高**：同類節點固定寬度、依內容自動增高（US78），框依內容擴張且不裁切節點與連線。

**驗收標準:**

- [x] 框內的連線與箭頭在畫面上清楚可見（半透明底 + 正確圖層）
- [x] 框線永遠包住內容，節點不再溢出框外
- [x] 尺寸由實際量測計算，不用寫死常數；拖曳中的節點位置納入計算
- [x] 節點寬度固定、高度依內容增高，長文字與圖組不被裁切
- [x] 相關 Vitest 逐檔通過、`pnpm typecheck` 通過；有幾何行為以 RTL/領域結果驗證

**Blocked by:** None — can start immediately.

**Status:** resolved

## Answer

### 變更內容

1. **情境框半透明底（根因四）**
   - `frontend/src/styles.css`：`.inspection-canvas-scenario` 背景由 `#ffffff` 改為 `rgb(233 241 243 / 56%)`（Prototype 參考值），框內 React Flow 邊線與箭頭不再被蓋住；`.inspection-canvas-node` 加 `overflow-wrap: anywhere`，長文字與網址不撐破固定寬度節點。
2. **排版改用實際量測（根因三）**
   - `frontend/src/pages/inspectionCanvasLayout.ts`：新增匯出型別 `CanvasLayoutOptions { nodeSizes?, dragPositions? }`，`buildCanvasLayout(structure, options)` 與 `placeScenario(scenario, origin, options)` 接受選項；單一趟順序配置（執行中 `stackY`）讓配置時已有各節點 origin；量測到的步驟高度用於步驟列垂直置中；拖曳中的節點以 `dragPositions` 的絕對座標轉回框相對座標納入框尺寸。空選項行為與舊版一致（有測試鎖定）。
   - `frontend/src/pages/InspectionWorkCanvas.tsx`：新增 `measuredSizes` 狀態，於 `handleNodesChange` 收集 React Flow 回報的 `dimensions` 變更（值未變不 setState，避免重繪迴圈），排版改呼叫 `buildCanvasLayout(structure, { nodeSizes: measuredSizes, dragPositions })`。
3. **節點固定寬、高度依內容（US78）**
   - `frontend/src/pages/InspectionWorkCanvas.tsx`：一般步驟節點與情境節點移除寫死的 `height` 與 `style.height`，改為 `width` 固定 + `initialHeight`（量測前預估，含 `figureBlockHeight`）+ `measured: measuredSizes[id]`；React Flow 量測後以 dimension change 回報實際高度，情境框依實測值擴張。`initialHeight` 同時維持 `nodeHasDimensions` 與 fitView 過濾器在量測前成立。不呼叫 `useUpdateNodeInternals`（vitest jsdom 無 `DOMMatrixReadOnly`，呼叫會拋錯）。
4. **回歸測試**
   - `frontend/src/styles.test.ts`（新增）：斷言框底為半透明底色、`.inspection-canvas-node` 含 `overflow-wrap: anywhere`。
   - `frontend/src/pages/inspectionCanvasLayout.test.ts`：新增「檢測作業畫布實際量測與拖曳位置」4 測（量測擴張、拖曳納入、框拖曳時尺寸穩定、空選項回退）。
   - `frontend/src/pages/ProjectInspectionWorkCanvas.test.tsx`：新增「檢測作業畫布實際量測與溢出（ticket 27）」3 測（節點寬固定/高度不寫死、半透明框底、溢出文字不裁切）。

### 驗證命令與結果

- `pnpm --filter uavshield-frontend exec vitest run src/styles.test.ts src/pages/inspectionCanvasLayout.test.ts src/pages/ProjectInspectionWorkCanvas.test.tsx` → 3 files / 36 tests 全數通過（合併 integration 後重跑）
- `pnpm --filter uavshield-frontend exec vitest run src/pages/ProjectInspectionWorkTextInput.test.tsx src/pages/ProjectInspectionWorkTab.test.tsx src/pages/ProjectInspectionWorkFlowProblems.test.tsx src/pages/ProjectWorkspaceNavigation.test.tsx` → 4 files / 34 tests 全數通過（合併 integration 後重跑）
- `pnpm --filter uavshield-frontend typecheck` → 通過（exit 0）
- `pnpm --filter uavshield-frontend lint` → 通過（exit 0）
- `pnpm format:check` → 基準即失敗（163 檔 CRLF vs prettier），與本票無關，未處理；e2e 依票面指示略過，相關 spec 未修改。

幾何行為以領域層（layout 函式輸出的框 bounds）與 RTL（節點屬性、樣式值）驗證，未對第三方內部實作做斷言。
