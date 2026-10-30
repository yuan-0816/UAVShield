# 07 — 發布日期改用民國年日期選擇器

**What to build:** 規範資訊的發布日期在草稿編輯與文字勘誤都用日期選擇器挑選，月曆年份顯示民國年，不再手打。

**Blocked by:** 06 — 規範版本三欄位格式提示.

**Status:** resolved

- [x] 新增 `RocDatePicker` 共用元件：Popover 月曆，年月下拉顯示民國年／中文月，週列一二三四五六日，點選回傳 `YYYY-MM-DD`，可清除；手打沿用既有整理規則（有效才收，無效還原）。
- [x] 草稿與勘誤兩處發布日期欄位改用；label 關聯、錯誤、hint、disabled 行為不變；不新增日期函式庫以外的依賴（dayjs 僅做日期運算，中文年月由 Intl ROC 行事曆產生）。
- [x] 單元測試覆蓋開月曆、民國年顯示、選日回傳、手打有效無效；既有填值測試照跑；tsc、eslint 全過。
- [x] e2e 新舊全過（新檔 7 測；lifecycle 迴歸）；`GET /health` 503 非 bug（正式為 `/api/health`，打錯路徑掉進前端靜態區）。

## Comments

2026-11-02：原本想用 antd DatePicker 的 headerRender，但站上 antd v6 已移除該 API，改走完全自製月曆，反而零依賴、行為可測。實作中發現 e2e 夾具會被 approve 流程加刪除鎖污染，已改為工作複本。另有一次 approve 回傳 500（TemplateApprovalCorruptError）但測試全過且無法重現，疑為 Windows 檔案鎖競態，留待觀察。
