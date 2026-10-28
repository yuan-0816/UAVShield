# 16 — 匯入客戶自我宣告表

**What to build:** 讓檢測人員在既有專案中掃描客戶填寫的自我宣告表，逐欄檢視與選擇變更，把選定值及原始 DOCX 暫存為尚未儲存的專案變更。

**Blocked by:** 11 — 開啟、編輯及儲存專案資訊與檢測範圍; 15 — 建立 XML 同步並確認範本標準.

**Status:** resolved

- [x] 匯入只能從已開啟專案開始，所選客戶 DOCX 以唯讀方式掃描；巢狀內容控制項等整份阻擋錯誤不得產生任何待套用檔案或值。
- [x] 目前及歷史 Tag 都以穩定欄位 ID 對應，但只有目前型別相容的文字欄位可產生可套用值；未知、停用及不相容內容列為警告或未套用項目。
- [x] 比對基準包含畫面上尚未儲存的人工編輯值；正規化後相同或空白的文件值不列入變更，也不得清除目前專案值。
- [x] 匯入清單逐欄顯示目前值與文件值，允許全選、全不選或個別選擇；只有選擇套用的重複值衝突才要求使用者決定。
- [x] 確認匯入只把選定值放入前端未儲存狀態，並把未修改的原始 DOCX 暫存為待提交檔案；在「儲存專案」前不得改動正式專案資料。
- [x] 同一時間只允許一份已確認但未儲存的匯入；更換、取消或放棄時只清除待提交檔案，不清除原有專案值或目前正式自我宣告表。
- [x] 移除目前自我宣告表也是待儲存變更，只解除文件關聯，不自動清除已匯入的專案資訊值。

## Comments

2026-10-29（ticket 16，分支 `feat/16-import-customer-self-declaration`，worktree `C:/Users/user/Documents/UAVShield-16-import`，基線 `4213ba1`）：

- 後端新增 `projects/declarations.py`（唯讀預覽掃描＋`.pending-declaration/` 暫存）：沿用 14/15 的 OOXML 掃描規則（正文段落與表格純文字控制項、`w:showingPlcHdr` 判空、Title 不參與對應、未知套件與未管理 Custom XML 原樣保留），目前＋歷史 Tag 以穩定欄位 ID 對應，只有目前型別相容文字欄位可產生可套用值；未知、空白、非文字、非純文字控制項列為警告，未套用；停用文字欄位可套用並標示警告；placeholder 與空值忽略，正規化後相同或空白不列入變更；重複值正規化相等合併，衝突僅在套用該欄時要求選擇；巢狀整份阻擋 422 `declaration_nested`，不產生待套用檔案或值，不修改原始 DOCX。
- `POST /api/projects/declaration/preview`（`path`＋`source_path`＋`current_values` 未儲存前端值，正規化比對）、`POST /api/projects/declaration/stage`（伺服器端唯讀複製 `source_path` 至 `.pending-declaration/<staged_id>.docx`，單一暫存，更換自動清除舊檔，巢狀拒絕）、`POST /api/projects/declaration/discard`；`ProjectOpenResponse` 新增 `declaration`（目前檔名與確認時間唯讀露出，儲存原樣保留），`save` 交易未動，為 17 預留提升／封存／移除的暫存結構（確認後值可隨現有儲存寫入，DOCX 與移除意圖維持待提交）。
- 前端新增 `api/declarations.ts`＋`ProjectWorkspaceDeclaration.tsx`（picker/docx 共用選擇器＋手動路徑、預覽、全選／全不選／個別、衝突單選、確認僅寫入未儲存值＋暫存、單一待提交、更換／取消／放棄僅清暫存檔、移除僅解除關聯），整合至工作區資訊頁籤，未儲存／儲存中／已儲存／失敗顏色加文字，`beforeunload` 沿用；i18n 補 `projectWorkspace.declaration.*` 與 `errors.declaration.*` 繁中。
- 驗證：後端 pytest 217 passed（含 8 項新預覽／暫存／巢狀／合併／衝突／單一暫存／open 宣告測試）、Ruff、Pyright（`src`）全過；前端 7 項新元件測試通過，工作區相關 29 項通過，typecheck、ESLint 全過；E2E 抽查 5 項通過（範本掃描、同步確認、開啟儲存、照片、無效資料夾）。
