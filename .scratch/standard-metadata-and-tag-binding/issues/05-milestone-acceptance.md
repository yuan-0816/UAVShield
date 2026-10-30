# 05 — 里程碑驗收

**What to build:** 以全系統路徑證明本次修改可上線，舊行為未被破壞。

**Blocked by:** 01 — 規範版本文號日期; 03 — 欄位 Tag 用選的; 04 — XML 斷開與重連.

**Status:** ready-for-agent

- [ ] Playwright 覆蓋規範建立啟用勘誤含文號日期、舊缺值阻擋、綁定專案即時顯示、範本掃描選 Tag、日期匯入有效與無效、斷開重連確認、失敗回滾與未儲存離開警告。
- [ ] 後端 pytest、Ruff、Pyright，前端 Vitest、tsc、eslint、Prettier 全過，OpenAPI 型別重產，測試全用隔離暫存檔。
- [ ] 受控 Windows 清單抽查 Word 開啟編輯同步儲存重開無修復警告、刪除鎖語意、DPI 清晰度，僅列查不列為每次單元測試門檻。

## Comments
