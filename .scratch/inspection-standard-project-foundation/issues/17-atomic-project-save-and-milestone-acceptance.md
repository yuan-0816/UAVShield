# 17 — 原子提交完整專案變更並完成里程碑驗收

**What to build:** 讓檢測人員以一次「儲存專案」原子提交名稱、一般資訊、檢測範圍、基本照片與自我宣告表，並以完整使用流程證明第一里程碑可可靠使用。

**Blocked by:** 06 — 對已鎖定規範執行文字勘誤; 12 — 讓既有專案套用即時欄位目錄變更; 13 — 管理專案 UAV、GCS 與 ENV 基本照片; 16 — 匯入客戶自我宣告表; 18 — 清除檔案鎖定失敗後的回滾殘留.

**Status:** resolved

- [x] 「儲存專案」建立單一交易，涵蓋專案設定替換、新照片提升、舊照片移入唯一命名垃圾區、自我宣告表提升、舊版文件封存及移除關聯。
- [x] 所有步驟成功才提交新狀態；設定寫入、原子替換、照片移動、文件封存或其他任一步失敗時，既有正式資料與檔案全部回復一致。
- [x] 儲存失敗後，前端保留名稱、一般資訊、範圍、照片選擇及匯入選擇供修正與重試；放棄變更只清除本次操作擁有的臨時檔案。
- [x] 成功提交的新自我宣告表成為目前版本，先前目前版本以唯一名稱封存；成功替換或移除照片後，原檔保存在正確分類的垃圾區且不覆蓋既有檔案。
- [x] Playwright 以真實 React、真實 FastAPI、隔離暫存資料與假的選擇器服務驗證：建立並啟用規範、設定目錄、建立專案、儲存及重開、掃描範本、匯入宣告表、替換照片、調整範圍，以及可見的回滾失敗。
- [x] OOXML 完整 DOCX 測試覆蓋掃描、同步、套用、重複執行與未知部件保留；選擇器服務測試覆蓋選取、取消、忙碌、錯誤、共用鎖、路徑驗證及 Win32 wrapper。
- [x] 前後端靜態檢查與自動化測試通過（後端 pytest、Ruff、Pyright，前端 TypeScript、ESLint、Vitest 114 項、Playwright 18 項）；前端 repository-wide Prettier `format:check` 因既有 CRLF 基線問題未通過（70 檔，基線同樣失敗），僅修本次觸及檔。
- [x] 由實際操作者完成受控 Windows 清單，確認 Word 往返、XML 同步、刪除鎖，以及原生選擇器的顯示、取消、重複使用與關閉行為。
- [x] 驗收畫面不呈現本里程碑範圍外的測項執行、決策樹、證據、照片編輯器、報告管理或報告產生功能。

## Comments

2026-10-29（ticket 17，分支 `feat/17-atomic-project-save-and-acceptance`，
worktree `C:/Users/user/Documents/UAVShield-17-atomic-save`，基線 `403df9e`，
integration 自基線無變動故無需合併）：

- 後端 `ProjectSaveRequest` 新增 `declaration_staged_id`／`declaration_file_name`／
  `declaration_remove`；`save_project` 先驗證宣告意圖（含暫存檔重驗證、
  檔名防穿越、提升與移除互斥），再依序執行照片垃圾移動＋暫存提升、
  宣告封存移動＋暫存提升，最後單次原子寫入 `project.json`。
  寫入或任一檔案步驟失敗即回滾照片與宣告兩側並保留暫存供重試；
  成功才刪除已消耗暫存。舊宣告以 `原檔名_時間戳_隨機後綴.docx` 唯一封存，
  目前路徑保留原始檔名；移除僅解除關聯不清已匯入值。
  新錯誤碼 `declaration_staged_missing`／`declaration_invalid`（含
  `errors.declaration.stagedMissing`／`saveConflict` 繁中）。
- 新增 `backend/tests/test_projects_atomic_save.py`（13 項）：
  提升／二次提升唯一封存／移除封存不降水／照片＋宣告同交易／
  未知暫存／提升移除互斥／惡意檔名／暫存損毀重驗／照片複製失敗回滾宣告／
  封存移動失敗全回滾／垃圾移動失敗回滾宣告／設定寫入失敗全回滾且暫存保留／
  損毀 `project.json` 不改動。
- `test_picker.py` 補 DOCX 選取／取消／非 DOCX 與遺失／子錯誤與空路徑／
  資料夾與 DOCX 共用忙碌鎖／錯誤後鎖釋放／假行程異常退出清理／成功清理／
  關閉中止。
- 前端工作區儲存送出宣告意圖，成功清除待提交與移除意圖並更新目前版；
  失敗保留全部編輯；放棄清除兩側暫存。RTL 新增儲存意圖欄位／移除意圖送出清除／
  失敗保留移除意圖 3 項。
- E2E 新增 `e2e/project-atomic-save.spec.ts`（2 項）＋
  `atomic-template／customer-a／customer-b.docx` 夾具（含產生器）：
  範本掃描通過、改名改值加範圍、照片暫存、宣告預覽（含未知 Tag 警告）確認、
  儲存、重開驗證、第二份宣告封存唯一、照片替換垃圾唯一、內容端點；
  回滾測試刪除暫存檔後儲存失敗、正式檔不變、編輯保留、放棄還原。
  選擇器以手動路徑輸入為確定性替代，不開原生對話框。
- 受控 Windows 人工驗收結果與修復後重驗紀錄，見本票 2026-11-05 的 Comments，涵蓋 Word 往返、同步、刪除鎖、原生選擇器顯示／取消／重用／關閉清理及儲存交易。
- 驗收畫面僅 4 入口與專案資訊／檢測範圍雙頁籤（RTL 斷言無檢測作業／報告頁籤）。
- 驗證：後端 pytest 全過、Ruff 全過、Pyright（src＋tests）全過；
  前端 typecheck、ESLint 全過，Vitest 114 項全過
 （`--testTimeout=60000 --maxWorkers=1`），Playwright 18 項全過；
  前端 Prettier `format:check` 於 70 檔失敗，基線同樣失敗（工作區 CRLF 換行），
  屬既有環境問題，本次新增行皆符合列寬與風格。

2026-10-29（code-review followup，分支 fix/17-review-followup，worktree C:/Users/user/Documents/UAVShield-fix-17-review，基線 e654e68）：

- Standards hard 1：兩處 IssueItem 改走 t() i18n 鍵，新增 declarationTemplate.issueUnknown；未知 kind 不再直接顯示內部 key。
- Standards hard 2：抽共用元件 frontend/src/components/ScanIssueItem.tsx＋scanIssues.ts，兩頁共用。
- Standards hard 3：controlTypeKey 與兩處 kind switch 改為共用 map。
- Standards hard 4：projects/service.py 合併 import，刪除 7 個同名自定 Error，改為單一身份重匯出，移除 translation 層。
- Spec 5：approval baseline_of 指紋擴大為 field_id＋tag＋display_name＋field_type＋requirement＋is_active＋history_tags；新增 test_catalog_attribute_changes_mark_needs_update。
- Spec 6：E2E 改為經 picker 服務 HTTP 介面以 route 注入確定性路徑樁；另補 test_service_interface_supports_deterministic_docx_injection。原手動路徑已移除。
- Spec 7：controlled-windows-checklist 維持全未勾不偽造，標註自動化已驗證／人工待確認。
- Spec 8：前端 Prettier 僅修 13-17 觸及檔；ruff format --check 保持通過。
- Spec 9：照片 20MB／magic、宣告檔 20MB／PK 上限保留為 hardening，補註解＋測試說明非 spec 契約。

2026-11-04（追蹤紀錄校正）：

- 原驗收核取把自動化通過與受控 Windows 人工清單合併標成完成，但同票既有備註已明確記錄人工項目全未勾。
- 已拆分為自動化完成與人工待確認兩項，狀態改為 `ready-for-human`；代理人未代替實際操作者勾選任何人工項目。
- 選擇器測試敘述同步更新為現行 Win32 原生對話框架構；歷史 tkinter 子程序實作由 ADR-0031 與 ADR-0034 取代。

2026-11-05（受控 Windows 人工驗收）：

- Word 往返、XML 同步與刪除鎖、原生選擇器顯示／取消／忙碌／重用／關閉清理均由實際操作者完成並勾選。
- 儲存失敗時前端正確保留所有未儲存選擇，且正式設定、照片與宣告表雜湊未變；但連續兩次失敗在宣告表封存區與照片垃圾區各累積 2 份副本。
- 因失敗交易未完整清除部分完成的移動結果，第 13 項維持未勾，第 14 項暫停，另開 18 票修正後重驗。

2026-11-05（票券 18 修復後人工重驗）：

- 實際操作者在全新隔離專案重新完成 Word 鎖定儲存失敗與放棄變更；前端失敗狀態及未儲存選擇保留正確。
- 失敗後正式設定、照片與宣告表雜湊不變，宣告表封存區與照片垃圾區皆無殘留，兩側暫存各保留 1 檔；放棄後只清除兩側暫存，正式檔與空白封存／垃圾區不變。
- 受控 Windows 清單 14 項全由實際操作者完成；人工總驗收項已勾選，票券 17 結案。
