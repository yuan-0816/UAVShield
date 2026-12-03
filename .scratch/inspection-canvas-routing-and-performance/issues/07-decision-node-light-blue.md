# 07: 判斷節點改用淡藍色

**What to build:** 判斷節點的底色從淡 amber 改為淡藍色 `#e8f1fd`（`rgb(232, 241, 253)`）。操作節點維持中性灰 `#f6f8fa`，結果節點的三種狀態色調不變；文字、邊框、錯誤狀態與選取狀態的外觀都不變。

**Blocked by:** None (can start immediately)

**Status:** resolved

- [ ] 判斷節點背景為 `rgb(232, 241, 253)`。
- [ ] 操作節點維持 `rgb(246, 248, 250)`；結果節點通過、未通過、不適用維持原色。
- [ ] 結果標籤文字維持深色，卡片邊框維持中性灰；錯誤紅色虛線框與選取藍色外框仍清楚。
- [ ] 共用步驟、系統開始、系統完成與情境框維持原本外觀。
- [ ] 樣式來源測試與瀏覽器 computed background 斷言更新為新色值。

## Red-first evidence

先只改測試斷言，讓新色值對舊實作（`#f2e4d2`）執行，確認斷言確實會紅。

```powershell
cd frontend
npx vitest run src/styles.test.ts
```

```text
FAIL  src/styles.test.ts > 節點種類與結果狀態色調（票 04） > 實際色值集中在樣式變數，並由種類類別套用到卡片底色
AssertionError: expected ':root { ... ' to contain '--inspection-node-tone-decision: #e8f1fd'
Expected: "--inspection-node-tone-decision: #e8f1fd"
Received: ":root { ... --inspection-node-tone-operation: #f6f8fa; --inspection-node-tone-decision: #f2e4d2; ... }"
 Test Files  1 failed (1)
      Tests  1 failed | 18 passed (19)
```

```powershell
$env:PLAYWRIGHT_PORT = "8180"
npx playwright test e2e/formal-inspection-tracer.spec.ts -g "正式垂直 tracer"
```

```text
Error: expect(received).toBe(expected) // Object.is equality
Expected: "rgb(232, 241, 253)"
Received: "rgb(242, 228, 210)"
  at expectCardBackground (frontend/e2e/formal-inspection-tracer.spec.ts:230:22)
  at frontend/e2e/formal-inspection-tracer.spec.ts:627:3
1 failed
```

## Result

### 變更

- `frontend/src/styles.css`
  - `--inspection-node-tone-decision` 由淡 amber `#f2e4d2` 改為淡藍 `#e8f1fd`。
  - 同步修正變數上方註解為「判斷與結果節點的淡底色由藍、綠、紅、灰混白而成」。
  - 操作節點 `#f6f8fa`、結果通過 `#e6f4ea`、未通過 `#ffebe9`、不適用 `#eef2f3` 均未改動。
  - 未改文字顏色、邊框、錯誤紅色虛線框、選取藍色外框，也未動共用步驟、系統開始、系統完成與情境框樣式。
- `frontend/src/styles.test.ts`
  - 樣式合約測試的 decision 期望色值更新為 `#e8f1fd`。
- `frontend/e2e/formal-inspection-tracer.spec.ts`
  - 判斷節點 computed background 斷言更新為 `rgb(232, 241, 253)`。
- `frontend/src/pages/inspectionNodeTone.ts` 與其映射測試未改動；`ProjectInspectionWorkCanvas.test.tsx` 只驗證類別，未改動。

### 驗證

受影響測試逐檔執行：

| 命令 | 結果 |
| --- | --- |
| `npx vitest run src/styles.test.ts` | 19 passed |
| `npx vitest run src/pages/inspectionNodeTone.test.ts` | 3 passed |
| `npx vitest run src/pages/ProjectInspectionWorkCanvas.test.tsx` | 53 passed（jsdom 的 `getComputedStyle` pseudo-element 提示不影響結果） |

```text
npx tsc --noEmit                         # 通過，無輸出
pnpm build                               # 通過（僅 Vite chunk 大小警告）
pnpm lint                                # 通過，prettier 111 files already formatted
$env:PLAYWRIGHT_PORT="8180"
npx playwright test e2e/formal-inspection-tracer.spec.ts
# 13 passed (2.0m)，含判斷節點 computed background rgb(232, 241, 253) 斷言
```

此次為純色值調整，未執行 benchmark。

### 已知限制

- jsdom 的 `getComputedStyle` 不解析 CSS `var()`，色調實際套用仍以瀏覽器 E2E 的 computed background 斷言為準。
- 判斷節點的新色只由 `styles.test.ts` 的樣式來源斷言與 tracer E2E 的 computed background 覆蓋；沒有為決策色新增獨立的元件視覺測試，因為元件只負責套用類別，既有類別測試已涵蓋。
## Comments

2026-12-03：合併並驗證通過（788cf63；styles 19 passed、node tone 3 passed、canvas 53 passed、tracer E2E 13 passed；判斷節點 rgb(232,241,253)）。標為 resolved。
