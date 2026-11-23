# 編輯器 UX 與自我宣告表狀態修正

Status: resolved

## Problem Statement

五個獨立但同屬日常編輯流程的問題：

1. 專案資訊欄位建立後只能留在原分組，維護者想把欄位搬到另一個分組時，沒有直接的操作方式，只能刪除後在新分組重建，會損失欄位 ID、Tag 歷史與既有專案值的關聯。
2. 自我宣告表範本掃描結果的主表格只顯示「正確／錯誤」，看不出錯誤原因；完整原因放在表格下方的問題明細，同一件事重複顯示兩次，而且無法只篩出有問題的列。
3. 客戶填寫的自我宣告表若使用台灣曆日期控制項，Word 顯示文字是「115年11月4日」這類民國年格式，匯入時卻拿顯示文字去套 `YYYY-MM-DD`，導致 `declaration.date` 這類日期欄位直接跳出「日期格式不正確，請使用 YYYY-MM-DD」。
4. 路徑選擇器每次開啟都要先啟動一個新的 Python 子程序、載入 tkinter、初始化 Tk 視窗，實測約一秒才看到對話框，使用者每次選檔都要等。
5. 編輯頁目前只在瀏覽器重新載入或關閉分頁時警告未儲存變更；使用頁內導覽（例如點左上角回首頁、切換到其他工作區）時，未儲存內容會直接消失，沒有任何提醒。

## Solution

1. 每個欄位列旁新增「分組」下拉選單，選取其他分組後直接把該欄位移到目標分組最後，欄位物件（ID、Tag、歷史 Tag、照片槽位）原樣保留；變更仍先留在畫面，按「儲存設定」才寫入全域設定。
2. 掃描主表格成為唯一顯示掃描結果的地方：每一列的狀態欄直接寫出錯誤原因（例如「錯誤：未同步」），表格上方可依「正確／錯誤」過濾；表格下方的問題明細整串移除。沒有對應列的空白 Tag、歷史 Tag、停用 Tag 與非文字欄位 Tag 也補成表格列；巢狀控制項這種整份文件層級的錯誤留在表格上方提示。
3. 日期匯入改讀 Word 日期控制項的 `w:date/@w:fullDate` ISO 機器值，顯示文字只當備援；台灣曆、民國年或其他自訂顯示格式都不再影響匯入。修正後不做舊資料遷移，重新匯入即可。
4. 路徑選擇改用 Windows 原生對話框，直接以 Win32 API 開啟資料夾與 DOCX 檔案選擇器，不再載入 tkinter，也不再為每次選擇啟動新的 Python 子程序。
5. 所有編輯頁面註冊統一的未儲存變更守門員；頁內路由跳轉、瀏覽器上一頁、重新載入與關閉分頁都會先跳出同一個提醒，由使用者選擇繼續編輯或放棄變更並離開。

## User Stories

1. As a 維護者, I want to move a field to another group from a dropdown next to the field, so that I can reorganise the catalog without deleting and recreating the field.
2. As a 維護者, I want the moved field to appear at the end of the target group, so that I can predict where it went.
3. As a 維護者, I want the move to stay unsaved until I press 儲存設定, so that I can undo it by leaving without saving.
4. As a 維護者, I want to see the reason for every error directly in the scan table status column, so that I do not have to cross-reference a second list.
5. As a 維護者, I want to filter the scan table by 正確 or 錯誤, so that I can focus on the rows that block approval.
6. As a 維護者, I want blank-Tag, historical-Tag, deactivated-Tag and unsupported-field-type controls to appear as table rows, so that the table really contains every problem.
7. As a 維護者, I want document-level nested-control errors to stay visible above the table, so that structural failures are not hidden.
8. As a 維護者, I want Taiwan-calendar date controls to import as `YYYY-MM-DD` values, so that I can use the same declaration template without changing its display format.
9. As a 維護者, I want invalid dates to remain type errors that do not block other valid fields, so that one bad control does not stop the whole import.
10. As a 使用者, I want the folder and DOCX pickers to open immediately, so that choosing a path does not cost a second every time.
11. As a 使用者, I want to be warned before any in-page navigation that would discard unsaved edits, so that I do not lose work by clicking the app logo or another workspace.
12. As a 使用者, I want the warning to offer 繼續編輯 and 放棄變更並離開, so that I can cancel the navigation without losing my place.
13. As a 使用者, I want the same warning on every edit page, so that the protection does not depend on which page I am editing.
14. As a 使用者, I want tab switches inside the same workspace not to warn, so that moving between related views does not interrupt me.

## Implementation Decisions

### 欄位換組

- 在 `ProjectInformationPage` 的每個欄位列新增一個「分組」下拉選單，選項為目前目錄中除了欄位目前所屬分組以外的所有分組，選項文字使用分組顯示名稱。
- 選取目標分組後，從來源分組的 `fields` 陣列移除該欄位物件，附加到目標分組 `fields` 陣列最後；欄位物件本身不重建，`id`、`display_name`、`field_type`、`requirement`、`declaration_tag`、`declaration_tag_history`、`photo_slots`、`is_active` 全部原樣保留。
- 換組只修改前端草稿並標記為未儲存，不立即呼叫後端；既有「儲存設定」仍是唯一寫入點。
- 換組後把左側導覽的目前分組切到目標分組，並將畫面定位到剛搬移的欄位，讓使用者看到欄位真的出現在目標分組最後。
- 目標分組中的顯示名稱重複驗證照現行規則執行；換組後若與目標分組既有欄位同名，儲存時在該欄位顯示錯誤並阻擋整次寫入。
- 三個固定照片組欄位也可換組；照片槽位跟著欄位移動，不跨照片組。
- 「尚未分組」不是可選目標；該區只容納尚未完成分組的三個固定照片組。

### 掃描表狀態與原因

- 後端把「同一 Tag 有多個控制項且尚未 XML 同步」的 issue kind 從 `count_mismatch` 改為 `unsynced`，前端語系文字為「未同步」。這是狀態欄要顯示的原因，不再另外重複顯示數量不符。
- 掃描主表格的資料來源改為兩部分：
  - `scanResult.rows` 的既有列。
  - 由 `scanResult.issues` 推導、尚未有對應列的補充列：`blank_tag`、`historical_tag`、`deactivated_tag`、`unsupported_field_type`。補充列的欄位名稱顯示「未定」，Tag、實際數量、控制項型別、標題與附近文字取自 issue；沒有資料的欄位顯示「-」。
- `nested_control` 不產生表格列，改在表格上方以警示顯示「巢狀控制項」，因為它不屬於任何 Tag。
- 狀態欄顯示規則：
  - `valid`：綠色「正確」。
  - `error`：紅色「錯誤：」加上該列所有 issue 的原因文字，以固定分隔符連接；沒有可顯示原因時只顯示「錯誤」。
  - 原因文字沿用 `scanIssueText` 的既有語系對應，例如「缺少控制項」「未同步」「未知 Tag，出現 2 次」「歷史 Tag，應改用 X，出現 2 次」「已停用欄位 Tag，出現 2 次」「非文字欄位 Tag，出現 2 次」「空白 Tag，控制項 2 個」。
- 狀態欄使用 Ant Design Table 的欄位過濾器，選項只有「正確」與「錯誤」，可單選或清除；不使用另外的工具列下拉選單。
- 移除表格下方的 `<ul>` 問題明細，`DeclarationTemplateTab` 不再匯入 `ScanIssueItem`；`ScanIssueItem` 仍保留給客戶自我宣告表匯入預覽使用。
- 掃描層級的請求失敗、範本不存在等錯誤仍顯示在表格上方，不併入列狀態。
- 表格狀態欄寬度加大，總寬度與水平捲動範圍同步調整，避免原因文字被截斷。

### 日期匯入

- 在 `declarations.py` 新增讀取 `w:sdtPr/w:date/@w:fullDate` 的輔助函式；`_Entry` 同時保存顯示文字與日期機器值。
- 日期欄位正規化時，候選值依序為：
  1. `w:fullDate` 機器值，允許 ISO 8601 日期或日期時間；有時區或 `Z` 時只取日期部分。
  2. 控制項顯示文字，僅接受嚴格 `YYYY-MM-DD`。
- `w:showingPlcHdr` 預留位置優先於任何值；預留或空白控制項一律忽略，不清除既有專案值。
- 機器值無效時退回顯示文字；兩者都無效才產生 `invalid_date` 問題，其他有效欄位仍可繼續預覽與套用。
- 不在前端或後端加入民國年字串解析；台灣曆的顯示文字不需要被理解，因為真正的日期在機器值裡。
- 不做舊資料遷移；先前匯入失敗的日期欄位沒有寫入值，修正後重新匯入即可。

### 路徑選擇器

- 新增 `backend/src/uavshield/picker/native.py`，以 `ctypes` 直接呼叫 Win32 API：
  - 資料夾：`SHBrowseForFolderW`，使用 `BIF_RETURNONLYFSDIRS` 與 `BIF_NEWDIALOGSTYLE`，必要時在執行緒內初始化 COM apartment，選取後以 `SHGetPathFromIDListW` 取得路徑並釋放 PIDL。
  - DOCX：`GetOpenFileNameW`，使用 `OFN_FILEMUSTEXIST | OFN_PATHMUSTEXIST | OFN_NOCHANGEDIR`，檔案篩選器為 Word 文件 `*.docx`。
  - 兩種對話框都以目前前景視窗作為 owner，並在程序內一次性設定 DPI 感知；取消回傳 `canceled`，Win32 錯誤回傳 `error` 與訊息。
- `PickerService` 直接呼叫原生函式，不再使用 `multiprocessing`、`tkinter`、`_pick_via_subprocess`、`_active_process` 或 `shutdown`；保留既有的忙碌鎖、注入式 `dialog_runner`／`docx_dialog_runner` 測試 seam，以及選取後的路徑重新驗證。
- FastAPI 的 picker 端點是同步函式，會線上程池執行，原生對話框直接在該執行緒開啟即可，不阻塞事件迴圈。
- `main.py` 移除只為關閉子程序而存在的 lifespan shutdown；若 lifespan 已無其他用途則一併移除。
- 既有 API 形狀、錯誤碼與前端呼叫方式不變。

### 未儲存變更離開提醒

- 前端路由從 `BrowserRouter` 改為 `createBrowserRouter` 加 `RouterProvider`，路由表抽成可共用的 `routes` 設定；`App` 改為含頁首與 `<Outlet />` 的版面元件。
- 新增 `UnsavedChangesProvider` 與 `useUnsavedChanges(dirty, discard?)`：
  - 每個編輯頁面以 `dirty` 註冊自己的未儲存狀態；可選的 `discard` 回呼負責在離開前清除暫存檔或重設草稿。
  - `useUnsavedChanges` 仍負責在 `dirty` 時掛上 `beforeunload`，保留重新載入與關閉分頁的警告。
  - 多個頁面元件同時註冊時（例如專案資訊頁與其下的自我宣告表範本頁籤），只要任一為 dirty 就視為需要提醒。
- 新增 `NavigationGuard`，使用 React Router 的 `useBlocker` 攔截頁內路由變更，包括 `<Link>`、`navigate()` 與瀏覽器上一頁。被攔截時顯示同一個 Modal：
  - 標題「尚有未儲存的變更」。
  - 內容說明離開會遺失未儲存的變更。
  - 「繼續編輯」取消導覽並留在原頁。
  - 「放棄變更並離開」先依序執行所有 dirty 註冊者的 `discard` 回呼，成功後才放行導覽；`discard` 失敗時留在原頁，錯誤訊息顯示在同一個 Modal 內。
- 套用到所有編輯頁面：`ProjectCreatePage`、`ProjectInformationPage`（含 `DeclarationTemplateTab` 的路徑草稿）、`ProjectWorkspacePage`、`StandardEditorPage`、`StandardErrataEditor`。
- 同一頁面內切換頁籤（專案資訊／檢測範圍、欄位與分組／自我宣告表範本）不觸發提醒，因為變更仍在記憶體中且沒有離開目前工作區。
- 沒有未儲存變更時不顯示 Modal，也不阻擋導覽。
- 所有新增文案放入 `zh-TW.ts`，不得寫死在元件中。

### 語系與文件

- 所有新增按鈕、標籤、提示、錯誤與 Modal 文案都使用繁中語系資源。
- `GLOSSARY.md` 已同步更新「未儲存變更離開提醒」「路徑選擇對話框」「專案資訊分組」「專案資訊欄位型別」「自我宣告表內容控制項製作」。
- 新增 ADR 記錄原生對話框、日期機器值與資料路由阻斷器三個決策。

## Testing Decisions

- 好測試只驗證外部行為：畫面看得到的欄位、狀態文字、過濾結果、儲存後的 JSON 結構、匯入後的專案值、路由是否被阻擋，不驗證內部函式呼叫。
- 後端以既有 `test_project_information.py`、`test_date_binding.py`、`test_picker.py`、`test_declaration_template.py` 為先例，逐檔執行。
- 前端以既有 `ProjectInformationPage.test.tsx`、`DeclarationTemplateTab.test.tsx`、`StandardEditorPage.test.tsx` 為先例，逐檔執行。
- 覆蓋：
  - 欄位換組：移到目標分組最後、欄位 ID 與 Tag 不變、未儲存狀態、儲存後 JSON 位置正確、目標分組同名驗證、照片組換組時槽位跟著移動。
  - 掃描表：狀態欄顯示原因、空白 Tag／歷史 Tag／停用 Tag／非文字欄位 Tag 補列、巢狀控制項留在上方警示、依正確／錯誤過濾、表格下方不再有問題明細、`unsynced` issue kind 與「未同步」文字。
  - 日期：`w:fullDate` 優先、台灣曆顯示文字不影響、機器值無效時退回顯示文字、兩者都無效時只該欄列錯誤、其他欄位照常套用。
  - 路徑選擇：注入式 runner 的選取／取消／錯誤／忙碌行為不變；picker 模組不匯入 `tkinter` 或 `multiprocessing`；長時間對話框期間健康檢查仍可回應。
  - 未儲存提醒：乾淨狀態不擋、dirty 狀態擋頁內導覽、繼續編輯留在原頁、放棄變更後導覽、discard 失敗顯示 Modal 內錯誤、重新載入仍觸發 `beforeunload`。
- E2E 以既有 `project-information.spec.ts`、`declaration-template.spec.ts`、`standard-metadata-binding.spec.ts`、`project-atomic-save.spec.ts` 為先例：
  - 專案資訊設定換組並儲存，重新載入後欄位在目標分組最後。
  - 掃描含未同步重複控制項的範本，表格看到「錯誤：未同步」，過濾錯誤只剩問題列，表格下方沒有重複明細。
  - 台灣曆日期範本匯入後日期欄位顯示 `YYYY-MM-DD`。
  - 專案資訊頁與專案工作區修改後點頁內連結，出現未儲存 Modal；繼續編輯留在原頁，放棄變更後離開。
- E2E 需要寫入範本檔時，先複製夾具為工作複本再操作，不直接改寫共用夾具。
- 新增或修改 DOCX 夾具時，須以真實 Word 輸出形狀為準；手工夾具與 Word 行為不同處須在夾具旁註明。
- 整包 Vitest 在本機一次跑完會超時浮動，驗收以逐檔跑為準。

## Out of Scope

- 日期舊資料遷移或回填。
- 變更掃描檢查標準的預期控制項數量規則。
- 自製資料夾對話框的外觀調整或跨平台支援。
- 多瀏覽器分頁同步編輯。
- 同一頁面內頁籤切換的未儲存提醒。
- 報告里程碑、Word 報告產生與測項證據。

## Further Notes

- 此規格取代「空白 Tag 只留在文件問題區域」與「表格下方另列問題明細」的舊行為，不保留相容分支。
- 此規格取代「picker 以 spawn 子程序隔離 tkinter」的舊實作，不保留舊子程序路徑；現行實作見 [ADR-0031](../../docs/adr/0031-use-windows-native-dialogs-for-path-picking.md) 與 [ADR-0034](../../docs/adr/0034-use-ifiledialog-for-folder-picking.md)。
- 本規格最初採用的 `SHBrowseForFolderW` 已由 ADR-0034 的 `IFileDialog` 取代；DOCX 選擇器仍使用 `GetOpenFileNameW`。
- 日期欄位仍以 `YYYY-MM-DD` 保存；改變的只有讀取 Word 值的來源。
- 未儲存提醒只處理「離開目前編輯頁面」；頁籤內切換與同一工作區內的操作不算離開。
