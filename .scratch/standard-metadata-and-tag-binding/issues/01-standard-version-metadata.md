# 01 — 規範版本文號日期

**What to build:** 讓每個規範版本保存發布日期、數位韌性字號、交航字號，啟用前必填，鎖定後只能勘誤並即時顯示。

**Blocked by:**

**Status:** resolved

- [x] 規範 JSON、Pydantic、OpenAPI 新增 `release_date`（YYYY-MM-DD）、`doc_moda_no`、`doc_motc_no`，文號為完整單行文字並套單行整理，空白視為未填。
- [x] 草稿可暫存缺值，啟用驗證三者必填且格式正確，舊資料缺值顯示空白並在啟用時阻擋，鎖定後只能勘誤，勘誤即時顯示不改 `project.json`，已輸出報告不回溯。
- [x] 管理清單與規範資訊檢視顯示完整三者，建立專案與工作區維持名稱加版本，版本號不帶 `V` 顯示。
- [x] `standard_id` 維持同一套共用，正式身分仍為 `standard_id` 加 `version`，三者不參與身分與結構鎖定。

## Comments

2026-10-30：已在整合分支完成，後端 pytest 全過，前端目標三檔 46 測全過，tsc 與 eslint 通過；其餘專案種子夾具同步補上三欄位。
