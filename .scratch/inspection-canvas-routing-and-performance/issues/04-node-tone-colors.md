# 04: 節點種類與結果狀態色調

**What to build:** 操作節點使用淡 teal 底色，判斷節點使用淡 amber 底色；結果節點依通過、未通過、不適用使用淡綠、淡紅、淡灰底色。顏色只放在卡片底色，結果標籤文字維持深色，邊框維持中性灰；錯誤紅色虛線框與選取藍色外框仍然清楚。共用步驟、系統開始、系統完成與情境框不變。

**Blocked by:** 01

**Status:** resolved

- [ ] 操作、判斷、三種結果狀態各自套用對應的淡底色。
- [ ] 不加左側色條，結果標籤文字維持深色，卡片邊框維持中性灰。
- [ ] 錯誤狀態的紅色虛線框與選取狀態的藍色外框仍清楚可見，不被種類顏色蓋掉。
- [ ] 共用步驟、系統開始、系統完成與情境框維持原本外觀。
- [ ] 色調映射有單元測試；樣式來源測試確認底色、深色文字與中性邊框規則；畫布元件與瀏覽器測試確認實際套用。

## Red-first evidence

先寫測試、尚未實作時逐檔執行，確認每一條新斷言都因缺少色調而失敗。

```powershell
cd frontend
npx vitest run src/pages/inspectionNodeTone.test.ts
```

```text
FAIL  src/pages/inspectionNodeTone.test.ts [ src/pages/inspectionNodeTone.test.ts ]
Error: Failed to resolve import "./inspectionNodeTone" from "src/pages/inspectionNodeTone.test.ts". Does the file exist?
Test Files  1 failed (1)
     Tests  no tests
```

```powershell
npx vitest run src/styles.test.ts
```

```text
FAIL  src/styles.test.ts > 節點種類與結果狀態色調（票 04） > 實際色值集中在樣式變數，並由種類類別套用到卡片底色
AssertionError: expected ':root { color: #1f2328; background: #f7f8fa; ' to contain '--inspection-node-tone-operation: #e5f2ef'
Expected: "--inspection-node-tone-operation: #e5f2ef"
Received: ":root { color: #1f2328; background: #f7f8fa; "

FAIL  src/styles.test.ts > 節點種類與結果狀態色調（票 04） > 色調只改卡片底色，不加左側色條、不改文字顏色或中性灰邊框
Error: styles.css 找不到選擇器 .inspection-canvas-node--tone-operation
Test Files  1 failed (1)
     Tests  2 failed | 17 passed (19)
```

```powershell
npx vitest run src/pages/ProjectInspectionWorkCanvas.test.tsx -t "操作、判斷與三種結果節點套用色調類別"
```

```text
FAIL  src/pages/ProjectInspectionWorkCanvas.test.tsx > 檢測作業畫布操作與結果節點 > 操作、判斷與三種結果節點套用色調類別，其他節點維持原樣
Error: expect(element).toHaveClass("inspection-canvas-node--tone-operation")
Expected the element to have class:
  inspection-canvas-node--tone-operation
Received:
  inspection-canvas-node inspection-canvas-node--operation inspection-canvas-node--error
Test Files  1 failed (1)
     Tests  1 failed | 52 skipped (53)
```

```powershell
$env:PLAYWRIGHT_PORT="8163"
npx playwright test e2e/formal-inspection-tracer.spec.ts -g "正式垂直 tracer"
```

```text
Error: expect(received).toBe(expected) // Object.is equality
Expected: "rgb(229, 242, 239)"
Received: "rgb(246, 248, 250)"
  at expectCardBackground (frontend/e2e/formal-inspection-tracer.spec.ts:371:22)
1 failed
```

## Result

### 變更

- 新增 `frontend/src/pages/inspectionNodeTone.ts`：`nodeToneOf` 與 `nodeToneClass` 集中處理操作、判斷、通過、未通過、不適用的種類／狀態映射；`withNodeTone` 讓元件只接上映射後的類別。
- `frontend/src/pages/InspectionWorkCanvas.tsx`：操作、判斷與結果節點套用對應色調類別；共用步驟、系統開始、系統完成與情境框未改動。
- `frontend/src/styles.css`：
  - 在 `:root` 新增 `--inspection-node-tone-operation`（`#e5f2ef`）、`--inspection-node-tone-decision`（`#fff4e5`）、`--inspection-node-tone-result-pass`（`#edf9f6`）、`--inspection-node-tone-result-fail`（`#ffebe9`）、`--inspection-node-tone-result-not-applicable`（`#eef2f3`）。
  - 五個 `inspection-canvas-node--tone-*` 類別只宣告 `background`；沒有左側色條、文字顏色、邊框或陰影。
  - 移除舊的操作節點灰色底 `#f6f8fa`，底色改由色調類別提供。
  - 結果標籤 `.inspection-canvas-node__label` 明確維持深色 `#1f2328`；卡片中性灰邊框 `#d0d7de` 不變。
  - 錯誤紅色虛線框與選取藍色外框規則維持在色調之後，優先顯示。
- 測試：
  - 新增 `frontend/src/pages/inspectionNodeTone.test.ts`（3 個映射測試）。
  - `frontend/src/styles.test.ts` 新增色調變數、底色、深色文字、中性邊框與錯誤／選取優先權斷言。
  - `frontend/src/pages/ProjectInspectionWorkCanvas.test.tsx` 新增節點實際類別測試，並確認共用步驟、系統開始／完成與情境框沒有色調類別。
  - `frontend/e2e/formal-inspection-tracer.spec.ts` 新增操作、判斷、通過、未通過節點的瀏覽器 `getComputedStyle` 背景色斷言。

### 驗證

逐檔執行受影響的 Vitest：

| 指令 | 結果 |
| --- | --- |
| `npx vitest run src/pages/inspectionNodeTone.test.ts` | 3 passed |
| `npx vitest run src/styles.test.ts` | 19 passed |
| `npx vitest run src/pages/ProjectInspectionWorkCanvas.test.tsx` | 53 passed |
| `npx vitest run src/pages/ProjectInspectionWorkNodeWidth.test.tsx` | 8 passed |
| `npx vitest run src/pages/ProjectInspectionWorkDecision.test.tsx` | 8 passed |
| `npx vitest run src/pages/ProjectInspectionWorkTextInput.test.tsx` | 10 passed |

```text
npx tsc --noEmit                         # 通過
pnpm build                               # 通過（僅 Vite chunk 大小警告）
pnpm lint                                # 通過（backend ruff、frontend eslint 與 prettier）
$env:PLAYWRIGHT_PORT="8163"
npx playwright test e2e/formal-inspection-tracer.spec.ts
# 12 passed (2.0m)
```

### 已知限制

- jsdom 的 `getComputedStyle` 不解析 CSS `var()`，因此元件測試驗證實際套用的類別，底色由樣式來源測試與瀏覽器測試驗證；瀏覽器測試已取得實際 `rgb(229, 242, 239)` 等背景色。
- 尚未指定 `result_type` 的結果節點（`null`）不套用狀態色調，維持中性卡片底色；通過、未通過、不適用三種既有結果狀態皆已涵蓋。
- 瀏覽器斷言涵蓋操作、判斷、通過與未通過；不適用底色由映射、樣式來源與元件類別測試涵蓋。
## Comments

2026-12-03：合併並驗證通過（整合分支 f5e428d；正式 tracer E2E 13 passed、workspace layout 2 passed、benchmark drag/pan p95 16.8ms；後端 pytest 全過；前端 Vitest 676/677，唯一失敗為無關的 ProjectInformationPage 逾時，單檔重跑 40 passed）。標為 resolved。
