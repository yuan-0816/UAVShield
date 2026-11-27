# 13: 已連線的結果節點可直接刪除

**What to build:** 結果節點即使已有連入連線，刪除按鈕仍可用；刪除時一併移除所有連入該結果節點的連線，不跳確認對話框，並以同一個復原命令還原節點與連線。

**Blocked by:** 15

**Status:** ready-for-agent

- [ ] 有連入連線的結果節點，刪除按鈕不再停用。
- [ ] 刪除結果節點時自動移除所有連入連線，不留孤兒連線。
- [ ] 不顯示額外確認對話框。
- [ ] 節點與連線的移除屬於同一個復原命令，Ctrl+Z 一次還原。
- [ ] 沒有連入連線的結果節點刪除行為不變。
- [x] 若既有後端刪除命令已支援連帶移除連線，只放寬前端停用條件；若後端會拒絕，先記錄並另開票處理資料契約，不自行變更 API。
- [ ] 元件測試涵蓋已連線結果節點的按鈕可用、連線移除與單次復原，並先看到紅燈。
- [ ] 正式瀏覽器流程驗證刪除後結果節點與連入連線都消失，復原後兩者一起回來。

## Exclusions

- 不改變其他節點或連線的刪除規則。
- 不改動完成檢測、判定或報告輸出。
- 不新增「刪除結果會影響判定」的說明文字或確認流程。

## Comments

2026-11-27：由使用者回報結果節點刪除按鈕不可按建立；現行停用條件是「有連入連線的結果節點不可刪除」。

## Result

2026-11-27：未實作前端放寬，於確認後端契約時停止；未標為 resolved。

### 阻擋原因

既有刪除命令不會連帶移除連入連線，而是明確拒絕：

- `backend/src/uavshield/inspection_work/service.py:800`：結果節點仍有連入連線時丟出 `InspectionWorkInvalidError`，訊息鍵為 `errors.inspectionWork.resultReferenced`。
- `backend/src/uavshield/inspection_work/models.py:573`：`InspectionScenarioNodeDeleteRequest` 沒有 `cascade`、`confirm` 或等價欄位。
- `backend/tests/test_inspection_work_nodes.py:737`：`test_delete_result_node_requires_no_incoming_and_entry_is_protected` 固定要求此請求回傳 422 與上述訊息鍵。

依本票與工作單指示，不自行變更 API 或資料契約，因此另開票 15 決定契約。

### 前端與後端契約不一致的證據

暫時把結果節點刪除按鈕的停用條件由 `data.blocked || data.referenced` 改為 `data.blocked` 後：

- 元件測試通過。原因是測試 mock 的 `applyNodeDeletion` 對所有節點都連帶移除連線，並未重現後端的結果節點拒絕規則；元件測試不能單獨證明此票可用。
- 正式瀏覽器流程的 `DELETE /api/inspection-work/scenario-node` 回應非 2xx（後端為 422 `resultReferenced`），節點因此未刪除。
- 診斷用的 production 變更已還原，提交內容不含放寬停用條件的程式碼。

### 紅燈（保留在分支，後端契約修正後應轉綠）

元件測試：`frontend/src/pages/ProjectInspectionWorkCanvas.test.tsx`

```
npx vitest run src/pages/ProjectInspectionWorkCanvas.test.tsx
```

結果：`Tests 1 failed | 33 passed (34)`。

```
Error: expect(element).toBeEnabled()
Received element is not enabled:
<button ... disabled="" ... />
❯ src/pages/ProjectInspectionWorkCanvas.test.tsx:957:26
```

正式瀏覽器流程：`frontend/e2e/formal-inspection-tracer.spec.ts` 的「已連線的結果節點可直接刪除並以一次復原還原節點與連線」

```
npx playwright test e2e/formal-inspection-tracer.spec.ts -g "已連線的結果節點"
```

結果：`1 failed`。

```
Error: expect(locator).toBeEnabled() failed
Locator: ... .inspection-canvas-node--result ... getByRole('button', { name: '刪除節點' })
Expected: enabled
Received: disabled
❯ e2e/formal-inspection-tracer.spec.ts（測試名稱如上；合併 base 後行號會位移）
```

### 已完成的驗證

- `npx tsc --noEmit`（`frontend`）：通過。
- `pnpm build`（worktree 根目錄）：通過。
- `uv run --project backend pytest backend/tests/test_inspection_work_nodes.py::test_delete_result_node_requires_no_incoming_and_entry_is_protected -q`：1 passed，確認後端目前以 422 拒絕。

### 解除阻擋後的做法

票 15 完成後，只需把結果節點的停用條件改為只受 `data.blocked` 控制，並讓上述兩條紅燈轉綠；其他節點與連線的刪除規則不變。若票 15 決定新增欄位或改變拒絕規則，需同步更新 OpenAPI 型別與後端測試。

