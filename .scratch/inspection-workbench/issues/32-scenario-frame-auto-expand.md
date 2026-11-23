# 32 — 完成情境框自動擴張規則

**What to build:** 依偏離報告 `.scratch/inspection-workbench/ui-review-vs-prototype.md` 票 F 規格與 GLOSSARY.md:62-66、US50-US52，在票 27 的實際量測機制上補完自動擴張：

1. 節點接近框右側或下側時框即時擴張，不自動縮小。
2. 上方向下擴張時以固定間距推開下方情境（只動情境框位置，不動框內節點相對位置）。
3. 同一作業所有情境維持相同寬度；向右擴張時同步全部情境寬度。
4. 拖曳中的節點位置納入擴張計算（票 27 已建立量測機制）。

**驗收標準:**

- [x] 節點拖近邊界時框即時擴張且不裁切（含拖曳過程中）
- [x] 下方情境被推開且保持固定間距，框內節點不位移
- [x] 同作業情境框同寬，右側對齊
- [x] 框只擴張不縮小
- [x] 對應 Vitest 逐檔通過、`pnpm typecheck` 通過

**Blocked by:** 27 — 修復畫布視覺缺陷（實際量測機制）

**Status:** resolved

## Answer

### 變更內容

1. **`frontend/src/pages/inspectionCanvasLayout.ts`**
   - `CanvasLayoutOptions` 新增 `frameSizes`：調用端傳入各情境框已達過的尺寸，`placeScenario` 以 `Math.max(同時納入既有下限)` 計算框寬高，因此框只擴張、內容縮回（節點移回、文字變短、節點刪除）時不縮小。
   - 新增純函式 `retainFrameSizes(previous, current)`：回傳兩者的逐框最大值；沒有任何框長大時回傳 `previous` 本身（参照相等），讓渲染期的條件式狀態調整能夠收斂、不造成渲染迴圈。
   - 向下推開（`stackY` 依序堆疊）與同作業同寬（`uniformWidth` 取全部情境最大寬）沿用票 27 既有機制，`frameSizes` 下限同樣流經這兩條路徑，因此保留尺寸後推開間距與右側對齊仍成立。
2. **`frontend/src/pages/InspectionWorkCanvas.tsx`**
   - 新增 `frameSizes` 狀態，傳入 `buildCanvasLayout`；每次版面產出後以 `retainFrameSizes` 做渲染期條件式調整（React 文件建議的 pattern，且通過 `react-hooks/set-state-in-render` 規則；一開始嘗試的 effect 內 `setState` 與 ref 於渲染期讀取分別被 `set-state-in-effect`、`refs` 規則擋下）。
   - 拖曳中的 `dragPositions` 與量測 `measuredSizes` 照舊納入計算，擴張在拖曳過程中即時發生；放開後保留的尺寸成為下限。
3. **測試**
   - `inspectionCanvasLayout.test.ts`：新增 4 個案例——內容縮回後維持已達尺寸並以固定間距推開下方情境、拖曳向下推開且框內節點相對位置不變、拖曳向右全部情境同步同寬、`retainFrameSizes` 的收斂契約（未長大回傳原物件）。
   - `ProjectInspectionWorkCanvas.test.tsx`：新增元件級案例——節點實測從 400 縮回 132 後情境框維持 480px 不縮小。

### 驗證結果

- `pnpm --filter uavshield-frontend exec vitest run src/pages/inspectionCanvasLayout.test.ts src/pages/ProjectInspectionWorkCanvas.test.tsx src/pages/ProjectInspectionWorkTab.test.tsx src/pages/ProjectInspectionWorkTabNavigation.test.tsx src/styles.test.ts`：5 files / 66 tests 全數通過（含整合票 29 後重跑）
- `pnpm --filter uavshield-frontend exec vitest run src/pages/ProjectInspectionWorkFlowProblems.test.tsx src/pages/ProjectInspectionWorkTextInput.test.tsx src/pages/ProjectWorkspaceNavigation.test.tsx`：3 files / 19 tests 全數通過
- `pnpm --filter uavshield-frontend typecheck`：通過（exit 0）
- `pnpm --filter uavshield-frontend lint`：通過（exit 0）
- `prettier --check` 於本票 4 個檔案：與乾淨 HEAD 相同的既有 CRLF 失敗，未新增失敗（同票 27 紀錄）
- 已 merge `integration/inspection-workbench`（票 29），無衝突，合併後重跑上述全部測試與 typecheck/lint
- 未執行完整 `pnpm test:e2e`（依票 27 先例，e2e 於 integration 為綠，本票未變更 selector 或流程）
