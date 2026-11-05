# 受控 Windows 手動清單（第一里程碑驗收）

執行狀態：自動化部分已驗證通過（見下）；以下人工項目已由實際操作者於
2026-11-05 完成。核取表示實際操作通過，未勾選即未執行，不偽造勾選。

自動化測試已覆蓋：OOXML 掃描／同步計畫／套用／重複執行／未知部件保留
（`backend/tests/test_declaration_template.py`、
`backend/tests/test_template_sync_approval.py`、
`backend/tests/test_projects_declaration_import.py`）、
選擇器服務的選取／取消／忙碌／錯誤、共用鎖與路徑重新驗證
（`backend/tests/test_picker.py`，使用注入式 runner 與 Win32 wrapper 測試，不開啟原生 UI，
另經 picker 服務介面注入確定性實作覆蓋選取／取消路徑）、
專案儲存交易的錯誤注入與回滾（`backend/tests/test_projects_atomic_save.py`），
以及真實 React＋真實 FastAPI 的隔離端對端流程
（`frontend/e2e/project-atomic-save.spec.ts`，經 picker 服務 HTTP 介面
`POST /api/picker/docx` 注入確定性路徑樁，不開啟原生對話框）。

以下項目需在 Windows 實機以人工執行，不阻塞自動化驗證。

## Word 往返

- [x] 以 Microsoft Word 開啟 `frontend/e2e/fixtures/atomic-template.docx`，
      確認可正常開啟且無修復警告。
- [x] 在重複 Tag 控制項其中一處輸入值並儲存，重新開啟後確認所有同 Tag
      控制項同步為同一值（已套用 XML 同步的範本）。
- [x] 在空白範本控制項填入範例值後執行掃描，確認回報「空白範本含實際值」錯誤。
- [x] 巢狀控制項文件匯入時，確認整份阻擋且不產生待套用檔案或值。

## XML 同步與刪除鎖

- [x] 重複 Tag 執行同步計畫→套用同步後，以 Word 開啟確認刪除鎖定生效：
      已核准控制項可編輯但不可刪除。
- [x] 進入範本編輯模式解除鎖定後，確認控制項可刪除，且結構變更後需重新同步並確認。
- [x] 含衝突實際值的重複控制項執行同步，確認系統停止同步且不代選其一。

## 原生選擇器

- [x] 專案建立頁選擇資料夾：對話框正常顯示、DPI 清晰、可置頂操作。
- [x] 客戶 DOCX 選擇：對話框正常顯示，僅顯示 DOCX 過濾（過濾僅為便利，後端仍重新驗證）。
- [x] 取消選擇：前端顯示已取消，不產生任何暫存。
- [x] 連續開啟兩次選擇器：第二次回傳 409 `picker_busy`，完成或取消後可再次使用。
- [x] 選擇器開啟期間關閉後端：關閉或取消原生對話框後，服務可完成結束且不留下殘留視窗；現行實作不使用選擇器子行程。

## 儲存交易（可與自動化交叉確認）

- [x] 儲存中磁碟滿或檔案被 Word 鎖定：前端顯示儲存失敗並保留所有未儲存選擇，
      正式專案設定、照片、宣告表皆維持儲存前狀態。
- [x] 放棄變更：只清除本次暫存檔，已儲存原檔與封存不受影響。
