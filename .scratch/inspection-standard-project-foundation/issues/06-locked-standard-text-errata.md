# 06 — 對已鎖定規範執行文字勘誤

**What to build:** 讓維護者只修正已鎖定規範中的核准文字欄位，先檢視完整差異，再以不改動結構的原子操作保存勘誤。

**Blocked by:** 05 — 管理規範版本生命週期.

**Status:** resolved

- [x] 已鎖定版本提供獨立勘誤模式，只允許修改核准的文字欄位；ID、適用對象、順序、狀態、判定邏輯及結構維持唯讀。
- [x] 左側目錄以文字與顏色標示已修改測項及其所屬章節，未變更內容不建立多餘修補資料。
- [x] 確認畫面依章節與測項列出每個舊值及新值，使用者確認前不改動目前版本。
- [x] 儲存時先完整封存修正前 JSON，再原子更新目前版本；封存或更新任一步失敗時兩者都維持原狀。
- [x] 既有專案重新載入規範文字時可看到勘誤後內容，不需重寫專案設定或更換規範版本。

## Comments

- 後端新增 `PATCH /api/standards/{id}/errata`，請求為稀疏修補，每個文字變更都帶舊值；未鎖定版本回 409 `standard_not_locked`，無實際變更回 422 `standard_errata_empty`，範圍或舊值不符回 422 `standard_errata_invalid` 並附 `issues`。
- 勘誤規則集中於 `standards/errata.py`：只接受規範名稱、章節名稱、測項名稱、檢測目的、檢測方法與判定標準文字；單行文字整理連續空白，多行文字僅去除前後空白，整理後空白一律拒絕。
- 修正前文件封存至 `inspection-standards/archive/{standard_id}-{version}-{YYYYMMDDTHHMMSSmmm}.json`，同名時遞增後綴；封存成功後才原子替換目前版本，更新失敗會刪除新封存。勘誤時間以 `ZoneInfo("Asia/Taipei")` 寫入（含 `tzdata` 相依，解決 Windows 缺 tzdata 問題）。
- 前端以本地草稿產生稀疏差異，切換章節與測項不寫入後端；目錄以「已修改」與「包含修改」標示變更，確認視窗列出各章節與測項的舊值、新值，可返回編輯或放棄勘誤。未儲存勘誤會在重新載入頁面時警告。
- 驗證結果：`pnpm test`（後端 75 passed、前端 56 passed）、`pnpm test:e2e` 8 passed、`pnpm lint`、`pnpm typecheck` 全數通過；`pnpm api:types` 已重新產生（`generated.ts` 較 HEAD 增加 128 行，屬本次新增 errata API 的預期差異）。
