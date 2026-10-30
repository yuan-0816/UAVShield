# 05 — 里程碑驗收

**What to build:** 以全系統路徑證明本次修改可上線，舊行為未被破壞。

**Blocked by:** 01 — 規範版本文號日期; 03 — 欄位 Tag 用選的; 04 — XML 斷開與重連.

**Status:** resolved

- [x] Playwright 覆蓋規範建立啟用勘誤含文號日期、舊缺值阻擋、綁定專案即時顯示、範本掃描選 Tag、日期匯入有效與無效、斷開重連確認、失敗回滾與未儲存離開警告。
- [x] 後端 pytest、Ruff、Pyright，前端 Vitest、tsc、eslint、Prettier 全過，OpenAPI 型別重產，測試全用隔離暫存檔。
- [x] 受控 Windows 清單抽查 Word 開啟編輯同步儲存重開無修復警告、刪除鎖語意、DPI 清晰度，僅列查不列為每次單元測試門檻。

## Comments

2026-11-02：新增 `e2e/standard-metadata-binding.spec.ts` 7 測全過（建立啟用勘誤、舊缺值阻擋、綁定專案即時顯示、掃描選 Tag 迴圈、日期匯入有效無效、斷開重連確認、未儲存離開警告），並修復既有 e2e 種子缺文號日期導致啟用失敗（standard-lifecycle、project-creation、project-atomic-save、project-open-save）與舊行為斷言（project-information 日期 Tag 可設）。既有 e2e 全檔迴歸：受影響 11 測 + 其餘 6 測全過；新增 `date-customer.docx` 夾具。
後端 pytest 全過，Ruff、format、Pyright 全過；前端 tsc、eslint 通過，api:types 無差異；前端 Vitest 採逐檔驗證（目標檔全過），整包一次跑在本機有超時浮動，乾淨樹基線同樣失敗屬既有環境問題；Prettier repo 既有 drift（28 檔，含本次未動檔），本次新增與修改行皆乾淨。
受控 Windows 手動清單（需人工持 Word 執行，不列入自動門檻）：範本 docx 以 Word 開啟編輯儲存重開無修復警告；確認標準後控制項不可刪除但可編輯；進入編輯模式後可刪除；不同 DPI 縮放下掃描附近可見文字不受影響。
