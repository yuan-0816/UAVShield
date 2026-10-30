# 07 — 發布日期改用民國年日期選擇器

**What to build:** 規範資訊的發布日期在草稿編輯與文字勘誤都用日期選擇器挑選，月曆年份顯示民國年，不再手打。

**Blocked by:** 06 — 規範版本三欄位格式提示.

**Status:** resolved

- [x] 新增 `RocDatePicker` 共用元件：Popover 月曆，年月下拉顯示民國年（Intl ROC 行事曆，不寫死文字），週一開頭；點選回傳 `YYYY-MM-DD`，可清除；手打沿用既有整理規則（有效才收，無效還原）。
- [x] 草稿與勘誤兩處發布日期欄位改用；輸入框維持 `YYYY-MM-DD`；label 關聯、錯誤、hint、disabled 不變；不新增日期函式庫以外的依賴（dayjs 僅做日期運算）。
- [x] 單元測試覆蓋開關月曆、民國年顯示、選日回傳、手打有效無效；既有填值測試照跑；tsc、eslint 全過。
- [x] e2e 新檔 7 測全過；修月曆閃退（Popover 觸發與自有開關打架，只留 antd 觸發）；`GET /health` 503 確認為打錯路徑，非 bug。

## Comments

2026-11-02：原本想用 antd DatePicker 的 headerRender，但站上 antd v6 已移除該 API，dayjs 也無民國曆，評估後自製月曆（比接自訂 generateConfig 更少程式碼、更好測）。另修 e2e 夾具污染（approve 會加刪除鎖，改用工作複本）與 seed撞號問題。
