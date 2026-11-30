# 17: 多選 Delete 批次刪除

**What to build:** 多選節點或連線後按 Delete，一次刪除所有選取且可刪的節點與連線；只產生一個復原命令，Ctrl+Z 一次全部還原。不可刪的系統入口與空白共用步驟入口跳過並提示。

**Blocked by:** None

**Status:** resolved

- [ ] 多選節點時按 Delete 刪除所有選取節點，不只單一項目。
- [ ] 多選連線或節點＋連線混合時，所有選取的可刪項目一次刪除。
- [ ] 不可刪的系統入口與空白共用步驟入口被跳過，不阻擋其他項目刪除，並顯示略過提示。
- [ ] 批次刪除只建立一個復原命令；一次 Ctrl+Z 還原所有節點與連線。
- [ ] 文字輸入欄取得焦點時 Delete 仍只作用於文字，不批次刪除。
- [ ] 批次刪除後選取狀態清空，不殘留已消失的 id。
- [ ] 確認後端命令邊界：若需多次刪除請求，前端仍只呈現一次使用者動作與一次復原；不得留下部分刪除的中間狀態。
- [ ] 元件與正式瀏覽器流程涵蓋節點、連線、混合選取、入口跳過、單次復原，並先看到紅燈。

## Exclusions

- 不新增刪除確認對話框。
- 不改動單一刪除與結果節點連帶刪除規則。
- 不新增批次刪除後端端點，除非既有命令無法安全完成且另開票決定。

## Comments

2026-11-30：由使用者回報「多選按 Delete 沒有刪除」建立；原本規格刻意限制單一刪除，本票改為批次刪除。

## Result

2026-11-30：實作完成，Status 維持 claimed，未標記 resolved。

### 實作方式

- `InspectionWorkCanvas.tsx`：Delete 由「只處理單一選取」改為 `deleteSelection()`。單一選取仍走既有 `onDeleteNode` / `onDeleteConnection` / `onDeleteCommonStep`，保留原本的文字確認對話框與結果節點連帶刪除規則；真正多選時收集所有可刪節點與連線，跳過 `system-start` 與 `system-add-common-step`，清空選取後以一個 `onDeleteSelection({ ids, skipped })` 交給頁面。
- `ProjectInspectionWorkTab.tsx`：新增 `deleteCanvasSelection()`，對目前 structure 快照做一次本地批次刪除，只呼叫一次 `updateStructure`、一次 `recordCanvasCommand`、一次 `scheduleSnapshot`。因此只有一個復原命令、一次自動儲存，不會分批送 DELETE 而留下部分套用狀態。略過項目以既有頁首 `infoMessage` 管道顯示 i18n 訊息，沒有新增 toast。
- `inspectionCanvasDelete.ts`：新的純結構刪除 helper。節點刪除沿用後端單刪語意（連入／連出連線一起移除，線性操作節點前後改接），批次節點依原順序套用，最後再移除明確選取的連線。沒有新增後端端點。
- `zh-TW.ts`：新增 `inspectionWork.canvas.deleteSelectionSkipped`。

### 紅燈紀錄（修正前）

元件測試：

```
cd frontend
npx vitest run src/pages/ProjectInspectionWorkCanvas.test.tsx
```

結果：3 failed | 45 passed。三個新案例都在等待批次刪除後的儲存時失敗：

```
FAIL ... > 多選節點後按 Delete 一次刪除全部，只送出一次儲存且一次復原全部還原
AssertionError: expected [] to have a length of 1 but got +0
  await waitFor(() => expect(api.putBodies).toHaveLength(1));

FAIL ... > 多選節點與連線時一次刪除混合選取的所有可刪項目
AssertionError: expected [] to have a length of 1 but got +0

FAIL ... > 多選包含不可刪除的新增入口時跳過該項，其他節點仍刪除並顯示提示
AssertionError: expected [] to have a length of 1 but got +0
```

瀏覽器流程（暫時還原實作、保留新斷言後執行）：

```
cd frontend
npx playwright test e2e/formal-inspection-tracer.spec.ts -g "選取節點與連線後按 Delete 刪除" --config=playwright.ticket17.config.ts
```

結果：TimeoutError，多選後 Delete 沒有送出保存：

```
TimeoutError: page.waitForResponse: Timeout 20000ms exceeded while waiting for event "response"
  1707 | const batchSaved = page.waitForResponse(
```

（本機 8123 埠被其他程序佔用，紅燈與綠燈驗收以暫時的 8124 設定檔執行，設定檔已刪除。）

### 綠燈驗收

- `cd frontend; npx vitest run src/pages/ProjectInspectionWorkCanvas.test.tsx`：48 passed（含新增的多選節點、節點＋連線混合、入口跳過、單次復原、選取清空）。
- `cd frontend; npx vitest run src/pages/ProjectInspectionWorkTab.test.tsx`：16 passed。
- `cd frontend; npx tsc --noEmit`：通過。
- `pnpm build`：通過（含 frontend typecheck）。
- `cd frontend; npx playwright test e2e/formal-inspection-tracer.spec.ts`：6 passed；其中「選取節點與連線後按 Delete 刪除，文字焦點期間只編輯文字」已改為多選批次刪除、單次保存、單次 Ctrl+Z 還原。

### 變更檔案

- `frontend/src/pages/InspectionWorkCanvas.tsx`
- `frontend/src/pages/ProjectInspectionWorkTab.tsx`
- `frontend/src/pages/inspectionCanvasDelete.ts`（新增）
- `frontend/src/pages/ProjectInspectionWorkCanvas.test.tsx`
- `frontend/src/i18n/zh-TW.ts`
- `frontend/e2e/formal-inspection-tracer.spec.ts`

### 限制

- 批次刪除只存在目前頁面工作階段歷史；重新載入或切換測項後仍無法復原，沿用既有邊界。
- 批次刪除直接修改本地快照再自動儲存；若後端驗證失敗（例如圖組引用衝突），畫面會先顯示刪除結果，但保存失敗訊息會沿用既有自動儲存錯誤呈現，不會回滾畫面。
- 情境第一個操作步驟的不可刪提示仍屬票 18；本票只跳過系統起始點與空白共用步驟入口。
- 批次刪除會依後端單刪規則改接線性操作節點；被刪除的判斷或結果節點分支直接移除，不另建立替代連線。

### Review fix（2026-11-30，合併票 19 後）

整合分支 `c833727` 併入後，`ProjectInspectionWorkCanvasToolbar.test.tsx` 仍保留舊契約「多選 Delete 不批次刪除」。已改寫為批次刪除契約，並補上系統入口略過驗證。

紅燈（改寫前，舊斷言與票 17 實作衝突）：

```
cd frontend
npx vitest run src/pages/ProjectInspectionWorkCanvasToolbar.test.tsx -t "Esc 清除"
```

```
FAIL ... > Ctrl+A 選取全部、Esc 清除，Delete 只刪除單一選取項目
AssertionError: expected null not to be null
  expect(document.querySelector('.react-flow__node[data-id="spare-2"]')).not.toBeNull();
```

改寫內容：

- `Ctrl+A` 後按 Delete 一次刪除所有可刪情境節點。
- 同時選取連線、`system-start` 與 `system-add-common-step`，斷言不可刪系統入口被跳過並顯示「已略過 2 個不可刪除的項目，其他選取內容已刪除。」
- 斷言只送出一次 PUT、沒有 DELETE 請求、選取清空。
- 一次 Ctrl+Z 還原所有節點與連線，選取仍保持清空。
- 保留 Ctrl+A 後按 Esc 清除選取的覆蓋。

同時修正 `deleteSelection()` 的略過判斷順序：`system-start` 不在 `presentIds` 內，原本會先被視為 stale id 而略過計數；改為先判斷系統入口再檢查是否仍存在，讓略過提示能正確計數。

綠燈：

- `npx vitest run src/pages/ProjectInspectionWorkCanvasToolbar.test.tsx`：14 passed。
- `npx vitest run src/pages/ProjectInspectionWorkCanvas.test.tsx`：48 passed。
- `npx tsc --noEmit`：通過。
- `pnpm build`：通過。
- `npx playwright test e2e/formal-inspection-tracer.spec.ts -g "選取節點與連線後按 Delete 刪除"`：1 passed（8123 埠被佔用，以暫時 8124 設定檔執行，設定檔已刪除）。
