# 05 — 管理規範版本生命週期

**What to build:** 讓維護者能驗證並啟用完整規範、建立沿用內容的新版本、停用或重新啟用既有版本，並保護已被專案採用的結構。

**Blocked by:** 04 — 編輯完整檢測項目.

**Status:** resolved

- [x] 啟用會先等待最新草稿儲存完成，再一次驗證規範身分、章節、測項、適用對象、方法及判定資料，並集中顯示所有可導向欄位的錯誤。
- [x] 驗證成功後才可由人工按下啟用；同一 `standard_id` 可同時有多個啟用版本，且建立專案不會自動選擇其中一個。
- [x] 未鎖定的啟用版本可先退回草稿再修改；停用版本不供新專案選擇，但可重新啟用並繼續供既有專案使用。
- [x] 維護者可從既有版本複製同一 `standard_id` 的新草稿，新版本是獨立完整資料且後續修改不影響來源。
- [x] 只有未被使用且未鎖定的版本可在確認後刪除；已鎖定版本不得退回草稿、變更身分或結構、或刪除。

## Comments

- 後端新增 `POST /api/standards/{id}/activate`、`/deactivate`、`/return-to-draft`、`/copy` 與 `DELETE /api/standards/{id}`；啟用驗證集中在 `standards/activation.py`，錯誤以 `ApiError.issues` 回傳完整欄位清單。
- 依 ADR 0002 採雙目錄儲存：草稿位於 `inspection-standards/drafts/`，啟用後搬至 `inspection-standards/{standard_id}-{version}.json`，退回草稿時搬回。
- 前端生命週期操作按狀態顯示，非草稿或已鎖定時欄位唯讀；集中錯誤清單可點擊導向對應欄位。
- 驗證結果：`pnpm test`（後端 65 passed、前端 46 passed）、`pnpm test:e2e` 7 passed、`pnpm lint`、`pnpm typecheck` 全數通過。
