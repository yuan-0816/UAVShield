# 13: 已連線的結果節點可直接刪除

**What to build:** 結果節點即使已有連入連線，刪除按鈕仍可用；刪除時一併移除所有連入該結果節點的連線，不跳確認對話框，並以同一個復原命令還原節點與連線。

**Blocked by:** None (15 resolved)

**Status:** resolved

- [x] 有連入連線的結果節點，刪除按鈕不再停用。
- [x] 刪除結果節點時自動移除所有連入連線，不留孤兒連線。
- [x] 不顯示額外確認對話框。
- [x] 節點與連線的移除屬於同一個復原命令，Ctrl+Z 一次還原。
- [x] 沒有連入連線的結果節點刪除行為不變。
- [x] 若既有後端刪除命令已支援連帶移除連線，只放寬前端停用條件；若後端會拒絕，先記錄並另開票處理資料契約，不自行變更 API。
- [x] 元件測試涵蓋已連線結果節點的按鈕可用、連線移除與單次復原，並先看到紅燈。
- [x] 正式瀏覽器流程驗證刪除後結果節點與連入連線都消失，復原後兩者一起回來。

## Exclusions

- 不改變其他節點或連線的刪除規則。
- 不改動完成檢測、判定或報告輸出。
- 不新增「刪除結果會影響判定」的說明文字或確認流程。

## Comments

2026-11-27：由使用者回報結果節點刪除按鈕不可按建立；現行停用條件是「有連入連線的結果節點不可刪除」。

## Result

2026-11-27：前端已放寬結果節點刪除條件，合併票 15 的後端連帶移除契約後完成驗證；狀態留給上層標為 resolved。

### 實作

- `frontend/src/pages/InspectionWorkCanvas.tsx`：結果節點刪除按鈕只受 `data.blocked` 控制，不再因 `referenced` 停用。移除 `ResultData.referenced` 欄位與只用於計算它的 `incomingCounts`。
- `frontend/src/i18n/zh-TW.ts`：刪除已無使用的 `inspectionWork.canvas.resultReferenced` 訊息。
- 未新增確認對話框；刪除請求在點擊後直接送出。
- 其他節點與連線的刪除規則不變。

### 測試

紅燈已在票 15 合併前記錄於前一版 Result：元件測試與 Playwright 都停在刪除按鈕 disabled。

轉綠後實際執行：

```
npx vitest run src/pages/ProjectInspectionWorkCanvas.test.tsx
# 34 passed
npx tsc --noEmit
# 通過
pnpm build
# 通過
npx playwright test e2e/formal-inspection-tracer.spec.ts -g "已連線的結果節點"
# 1 passed
```

- 元件測試涵蓋已連線結果節點按鈕可用、DELETE 直接送出、節點與連入連線移除、按一次復原同時還原節點與兩條連線。
- 正式瀏覽器流程涵蓋刪除後結果節點與連入連線消失、復原後兩者一起回來，並確認未出現額外確認對話框。
- 同一檔案先前另有一次在既有「操作節點直接編輯多行文字」測試發生 15 秒逾時；單獨重跑該測試通過，完整檔案重跑 34 passed。

未重跑後端測試：本次未變更後端；票 15 合併內容已自帶後端測試結果。
