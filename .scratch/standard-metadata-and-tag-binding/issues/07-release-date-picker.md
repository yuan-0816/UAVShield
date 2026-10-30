# 07 — 發布日期改用日期選擇器

**What to build:** 規範資訊的發布日期在草稿編輯與文字勘誤都用日期選擇器挑選，不再手打。

**Blocked by:** 06 — 規範版本三欄位格式提示.

**Status:** resolved

- [x] `EditorField` 支援日期輸入（沿用 antd 外觀的原生日期控制，不新增依賴），值維持 `YYYY-MM-DD` 或空字串。
- [x] 草稿與勘誤兩處發布日期欄位改用日期選擇器；文號維持手打；草稿暫存與啟用／勘誤驗證規則不變。
- [x] 既有填值測試照跑（fill 照樣可用），格式提示保留。

## Comments

2026-11-02：已在整合分支完成。`EditorField` 新增 `inputType`（預設 text），發布日期兩處改 `inputType="date"`；單元 44 測、tsc、eslint 全過，新 e2e 7 測全過，舊 e2e 迴歸（lifecycle、project-information）全過。另確認 `GET /health` 503 非 bug：正式健康檢查是 `/api/health`，打錯路徑會掉進前端靜態區，無 dist 即 503。
