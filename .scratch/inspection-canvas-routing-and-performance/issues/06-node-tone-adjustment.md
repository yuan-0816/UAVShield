# 06: 節點色調微調

**What to build:** 操作節點恢復原本的中性灰底色，不再使用淡 teal；判斷節點改用較柔和、不那麼亮的淡 amber。結果節點的通過、未通過、不適用色調維持不變。文字、邊框、錯誤狀態與選取狀態的外觀都不變。

**Blocked by:** None (can start immediately)

**Status:** resolved

- [ ] 操作節點底色回到原本的中性灰 `#f6f8fa`（`rgb(246, 248, 250)`）。
- [ ] 判斷節點底色改為較柔和的淡 amber `#f2e4d2`（`rgb(242, 228, 210)`），比原本的 `#fff4e5` 不刺眼，且與操作節點及結果色調有明顯區分。
- [ ] 結果節點的通過、未通過、不適用底色維持不變。
- [ ] 結果標籤文字維持深色，卡片邊框維持中性灰；錯誤紅色虛線框與選取藍色外框仍清楚。
- [ ] 共用步驟、系統開始、系統完成與情境框維持原本外觀。
- [ ] 樣式來源測試與瀏覽器 computed background 斷言更新為新色值。

## Red-first evidence

先只改測試斷言，讓新色值對舊實作執行，確認斷言確實會紅。

```powershell
cd frontend
npx vitest run src/styles.test.ts
```

```text
FAIL  src/styles.test.ts > 節點種類與結果狀態色調（票 04） > 實際色值集中在樣式變數，並由種類類別套用到卡片底色
AssertionError: expected ':root { ... ' to contain '--inspection-node-tone-operation: #f6f8fa'
Expected: "--inspection-node-tone-operation: #f6f8fa"
Received: ":root { ... --inspection-node-tone-operation: #e5f2ef; --inspection-node-tone-decision: #fff4e5; ... }"
 Test Files  1 failed (1)
      Tests  1 failed | 18 passed (19)
```

```powershell
$env:PLAYWRIGHT_PORT = "8178"
npx playwright test e2e/formal-inspection-tracer.spec.ts -g "正式垂直 tracer"
```

```text
Error: expect(received).toBe(expected) // Object.is equality
Expected: "rgb(246, 248, 250)"
Received: "rgb(229, 242, 239)"
  at expectCardBackground (frontend/e2e/formal-inspection-tracer.spec.ts:230:22)
  at frontend/e2e/formal-inspection-tracer.spec.ts:513:3
1 failed
```

操作節點斷言先失敗，同一條測試尚未走到判斷節點斷言；下方完整綠燈執行已同時涵蓋操作與判斷節點的 computed background。

## Result

### 變更

- `frontend/src/styles.css`
  - `--inspection-node-tone-operation` 由 `#e5f2ef` 改回中性灰 `#f6f8fa`。
  - `--inspection-node-tone-decision` 由 `#fff4e5` 改為柔和淡 amber `#f2e4d2`。
  - 結果節點的通過 `#e6f4ea`、未通過 `#ffebe9`、不適用 `#eef2f3` 維持不變。
  - 同步修正變數上方註解，說明操作節點沿用中性灰、判斷與結果色調由 amber、綠、紅、灰混白。
  - 未新增色條、未改文字顏色、邊框、錯誤紅色虛線框或選取藍色外框。
- `frontend/src/styles.test.ts`
  - 樣式合約測試的 operation、decision 期望色值更新為 `#f6f8fa`、`#f2e4d2`。
- `frontend/e2e/formal-inspection-tracer.spec.ts`
  - 操作節點 computed background 斷言更新為 `rgb(246, 248, 250)`。
  - 判斷節點 computed background 斷言更新為 `rgb(242, 228, 210)`。
- `frontend/src/pages/inspectionNodeTone.ts` 與其映射測試未改動；`ProjectInspectionWorkCanvas.test.tsx` 只驗證類別，不需改動。

### 驗證

受影響 Vitest 逐檔執行：

| 命令 | 結果 |
| --- | --- |
| `npx vitest run src/styles.test.ts` | 19 passed |
| `npx vitest run src/pages/inspectionNodeTone.test.ts` | 3 passed |
| `npx vitest run src/pages/ProjectInspectionWorkCanvas.test.tsx` | 53 passed |

```text
npx tsc --noEmit                         # 通過，無輸出
pnpm build                               # 通過（僅 Vite chunk 大小警告）
pnpm lint                                # 通過
$env:PLAYWRIGHT_PORT="8178"
npx playwright test e2e/formal-inspection-tracer.spec.ts
# 13 passed (1.7m)，含操作與判斷節點 computed background 斷言
```

此次為純色值調整，未執行 benchmark。

### 已知限制

- 紅燈階段只直接觀察到操作節點斷言失敗；判斷節點斷言在同一條測試較後段，舊實作下未執行到。判斷節點新色值由完整綠燈 E2E 的 computed background 斷言確認。
- jsdom 的 `getComputedStyle` 不解析 CSS `var()`，因此色調實際套用仍以瀏覽器 E2E 的 computed background 為準。
## Comments

2026-12-03：合併並驗證通過（整合分支 423155c；styles 19 passed、node tone 3 passed、canvas 53 passed、tracer E2E 13 passed；操作 rgb(246,248,250)、判斷 rgb(242,228,210)）。標為 resolved。
