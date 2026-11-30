# 18: 情境第一步不可刪的清楚提示

**What to build:** 情境的第一個操作步驟是入口，維持不可刪除。刪除按鈕不顯示或停用；按 Delete 時在前端直接阻擋，不送後端，並在作業頁首顯示明確的 i18n 提示，不再出現籠統的「檢測作業資料不正確，請修正後再儲存」。

**Blocked by:** 16（頁首訊息列）

**Status:** resolved

- [ ] 情境第一步沒有可用的刪除按鈕，或按鈕明確停用並有無障礙說明。
- [ ] 選取情境第一步按 Delete 時不送出任何刪除請求。
- [ ] 頁首顯示專用提示，例如「情境的第一步是入口，請先刪除情境或調整流程」。
- [ ] 不再出現籠統的資料驗證錯誤或 `resultReferenced` 類錯誤。
- [ ] 非第一步的節點刪除行為不變；多選批次刪除時入口被跳過。
- [ ] 提示由 i18n 資源提供，可被輔助科技讀取。
- [ ] 元件與瀏覽器流程先看到紅燈，再驗證無網路請求、無籠統錯誤、頁首提示可見。

## Exclusions

- 不允許刪除第一步，也不自動改派下一個節點為入口。
- 不改動後端入口節點保護規則。
- 不新增確認對話框。

## Comments

2026-11-30：由使用者回報第一步按 Delete 出現籠統驗證錯誤建立。目前入口節點刻意不可刪，但前端未先阻擋。

## Red-first evidence

元件測試（實作前）：

```
cd frontend
npx vitest run src/pages/ProjectInspectionWorkCanvas.test.tsx -t "情境第一步"
```

結果：2 failed。單選入口仍送出 DELETE，頁首沒有專用提示；多選入口仍被批次刪除。

```
FAIL ... > 選取情境第一步按 Delete 不送出刪除請求，頁首顯示入口提示
AssertionError: expected null not to be null
  expect(element).not.toBeNull();  // .inspection-work-header .ant-alert

FAIL ... > 多選包含情境第一步時跳過入口，其他節點仍刪除並計入略過提示
AssertionError: expected [] to deeply equal [ 'entry-1' ]
  expect(saved[0]?.nodes?.map((node) => node.node_id)).toEqual(["entry-1"]);
```

工具列既有契約改寫（實作前）：

```
cd frontend
npx vitest run src/pages/ProjectInspectionWorkCanvasToolbar.test.tsx -t "Ctrl\+A"
```

結果：1 failed，Ctrl+A 批次刪除仍把情境入口一起刪掉。

```
AssertionError: expected [] to deeply equal [ 'entry' ]
```

瀏覽器流程（實作前）：

```
cd frontend
npx playwright test e2e/formal-inspection-tracer.spec.ts -g "選取節點與連線後按 Delete 刪除"
```

結果：1 failed。選取入口按 Delete 後頁首找不到專用提示，代表前端仍把刪除送往後端。

```
Error: expect(locator).toBeVisible() failed
Locator: locator('.inspection-work-header').getByText('情境的第一步是入口，不能刪除。請刪除整個情境，或調整流程後再試。')
Error: element(s) not found
```

## Result

2026-11-30：實作完成，Status 維持 claimed，未標記 resolved。

### 實作方式

- `inspectionCanvasDelete.ts`：新增 `isScenarioEntryNode()`，以 `scenario.nodes[0]` 判定情境入口，與後端 `entryNotDeletable` 的位置規則一致。
- `InspectionWorkCanvas.tsx`：單一選取入口時改呼叫 `onEntryDeleteBlocked()`，不再呼叫 `onDeleteNode`，因此沒有 DELETE 請求；多選批次刪除把入口與 `system-start`、`system-add-common-step` 一樣計入 `skipped` 後跳過。非入口節點維持原本單刪與批次行為。
- `ProjectInspectionWorkTab.tsx`：新增 `blockEntryDelete()`，清掉既有 `commandError` 後以既有頁首 `infoMessage` 顯示專用提示；`deleteNode()` 也加上同一道入口防線。沒有新增後端請求或錯誤格式。
- `zh-TW.ts`：新增 `inspectionWork.canvas.entryDeleteBlocked`：「情境的第一步是入口，不能刪除。請刪除整個情境，或調整流程後再試。」
- 入口節點的刪除按鈕維持不存在（沿用既有 `isEntry`），符合「沒有可用的刪除按鈕」；按 Delete 時才由頁首訊息說明原因。

### 綠燈驗收

依序逐檔執行：

- `cd frontend; npx vitest run src/pages/ProjectInspectionWorkCanvas.test.tsx`：52 passed。
- `cd frontend; npx vitest run src/pages/ProjectInspectionWorkCanvasToolbar.test.tsx`：14 passed。
- `cd frontend; npx vitest run src/pages/ProjectInspectionWorkTab.test.tsx`：第一次 3 個既有案例在 5 秒逾時，重跑 16 passed（與票 16 記錄的已知負載 flake 相同，非本票變更造成）。
- `cd frontend; npx tsc --noEmit`：通過。
- `pnpm build`：通過（含 frontend typecheck）。
- `cd frontend; npx playwright test e2e/formal-inspection-tracer.spec.ts`：6 passed。

### 變更檔案

- `frontend/src/pages/inspectionCanvasDelete.ts`
- `frontend/src/pages/InspectionWorkCanvas.tsx`
- `frontend/src/pages/ProjectInspectionWorkTab.tsx`
- `frontend/src/i18n/zh-TW.ts`
- `frontend/src/pages/ProjectInspectionWorkCanvas.test.tsx`
- `frontend/src/pages/ProjectInspectionWorkCanvasToolbar.test.tsx`
- `frontend/e2e/formal-inspection-tracer.spec.ts`

### 限制

- 入口判定沿用 `scenario.nodes[0]`；若資料本身的第一個節點不是操作節點，仍視為入口並阻擋刪除，不自動改派下一個節點。
- 批次刪除的略過提示仍是既有通用文字，入口只計入 `{{count}}`，未區分「情境入口」與「系統入口」。
- 入口節點沒有停用狀態的刪除按鈕或常駐說明；只有實際按 Delete 嘗試時，頁首才顯示專用提示。
- 未改動後端入口保護規則，也沒有新增確認對話框。
