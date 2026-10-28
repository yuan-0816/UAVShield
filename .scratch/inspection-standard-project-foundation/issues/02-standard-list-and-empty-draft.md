# 02 — 建立檢測規範清單與空白草稿

**What to build:** 讓維護者從檢測規範清單辨識不同規範及版本，建立空白草稿，並在離開後重新開啟仍可繼續編輯規範身分資料。

**Blocked by:** 01 — 建立可執行的本機應用程式骨架.

**Status:** resolved

- [x] 清單依 `standard_id` 分組，版本列顯示名稱、版本、草稿／啟用／停用狀態、結構鎖定狀態及最近勘誤時間。
- [x] 維護者可建立空白規範草稿，並編輯名稱、`standard_id` 與由數字段落及句點組成的版本值。
- [x] 新草稿允許暫時不完整，儲存後會以獨立完整 JSON 文件保存，重新進入仍保有相同身分與內容。
- [x] 版本排序依數字段落比較，而不是一般字串排序。
- [x] 格式或寫入失敗會顯示可定位的繁體中文錯誤，既有規範文件不被部分覆寫。

## Comments

2026-10-28：

- 後端新增 `standards` 模組：Pydantic 文件模型、身分驗證、原子 JSON 寫入與清單／建立／讀取／更新 API。草稿存於 `<data-dir>/inspection-standards/drafts/<standard_version_id>.json`，改身分不需搬檔。
- 資料目錄由 `UAVSHIELD_DATA_DIR` 指定，預設 `backend/shared-data`；測試以 `create_app(data_dir=...)` 注入暫存目錄。
- 同一 `standard_id` 與 `version` 的組合不得重複；衝突回 409 並定位到版本欄位。可解析但身分格式錯誤的檔案會回穩定的 `standard_corrupt`，不會以未處理例外中斷清單。
- 前端新增規範清單與規範資訊編輯器；身分欄位失焦即存並顯示未儲存／儲存中／已儲存／儲存失敗，未儲存時重新載入會警告。
- 驗證：38 個 pytest、11 個 Vitest、3 個 Playwright 測試通過，Ruff、Prettier、ESLint、Pyright、TypeScript 皆通過。
