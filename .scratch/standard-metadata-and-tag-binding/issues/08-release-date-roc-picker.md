# 08 — 發布日期選擇器用民國年

**What to build:** 發布日期的日期選擇器，月曆面板的年顯示為民國年，輸入框維持 `YYYY-MM-DD`。

**Blocked by:** 07 — 發布日期改用日期選擇器.

**Status:** claimed

- [ ] 新增 dayjs 直接依賴，不用 transients。
- [ ] 共用 `RocDatePicker`：antd 外觀，面板年下拉顯示民國年，值維持 `YYYY-MM-DD` 或空字串，可清除。
- [ ] 草稿與勘誤兩處發布日期改用；label 關聯、錯誤、hint、disabled 行為不變。
- [ ] 單元與 e2e 照跑；手打仍只吃西元格式（以後要吃民國輸入再開票）。

## Comments

2026-11-02：使用者要求選擇器年份用民國。輸入框維持西元以對齊後端與既有測試，僅面板年轉民國。
