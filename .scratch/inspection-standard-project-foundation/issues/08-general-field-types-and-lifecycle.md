# 08 — 完成一般欄位型別與生命週期

**What to build:** 讓維護者為一般專案資訊欄位設定完整型別、必填時機與自我宣告表 Tag，並能安全停用、重新啟用或變更非照片欄位型別。

**Blocked by:** 07 — 管理專案資訊分組與文字欄位.

**Status:** resolved

- [x] 一般欄位支援單行文字、多行文字、日期、台北時區且精確到小時的日期時間，以及名稱／文字清單。
- [x] 每個一般欄位可設為建立時必填、正式報告前必填或選填，設定結果由全域目錄管理。
- [x] 只有單行與多行文字欄位可設定目前自我宣告表 Tag；目前及歷史 Tag 均全域唯一且永久保留，不得改配其他欄位。
- [x] 欄位採停用而非永久刪除；重新啟用保留相同 ID、歷史 Tag 及既有專案值的可解讀性。
- [x] 非照片欄位可直接變更為其他非照片型別，不先掃描所有專案；整份目錄仍須通過驗證後才原子保存。

## Comments

2026-10-28：

- 後端 `project_information` 擴充五型別（`single_line_text`、`multi_line_text`、`date`、`datetime_hour`、`name_list`）、三態必填（`required_on_create`、`required_before_report`、`optional`）、`declaration_tag`、`declaration_tag_history`、`is_active`；舊 JSON 以預設值相容讀取。
- `validation.py` 驗證型別、必填、Tag 格式（拒空白及前後空白）、唯文字欄可設目前 Tag、目前＋歷史全域唯一（同欄位重用允許、跨欄位阻擋）、欄位永久刪除阻擋（`fieldDeleted`）。
- `repository.py` 以 `_merge_history` 自動保留舊 Tag（更換時舊目前值併入歷史，歷史僅排除目前值），讀舊檔合併後驗證，整份原子寫入；損毀舊檔視為無舊檔以利復原。
- 前端目錄編輯器支援五型別、必填三態、Tag 輸入（非文字型停用並自動清空）、歷史 Tag 以標籤顯示、停用／重新啟用（未存欄位以取消移除，刪除分組維持僅空分組可刪）；`新增文字欄位` 更名為 `新增欄位`。
- i18n 新增型別、必填、Tag、停用及五項後端錯誤鍵；`fieldTypeInvalid` 更新為五型別說明。
- 驗證：後端 94 passed（`test_project_information.py` 17）、前端 61 passed（`ProjectInformationPage.test.tsx` 5）、E2E 9 passed（`--workers=1`，含新增 `e2e/project-information.spec.ts`）；`pnpm lint`、`pnpm typecheck` 全過；`pnpm api:types` 已重產 `generated.ts`。
- Code review：Standards 指出的硬編碼 `：`／`、`、`seen_tags` 死碼已修（歷史改以 Tag 元件呈現）；`except OSError, ...` 經查為合法 tuple 省括號寫法，測試、Ruff、Pyright 皆過，維持現狀。
