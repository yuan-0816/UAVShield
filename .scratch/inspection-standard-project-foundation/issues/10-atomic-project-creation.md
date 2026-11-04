# 10 — 原子建立檢測專案

**What to build:** 讓檢測人員選擇儲存位置、啟用規範版本、檢測章節及專案資訊，安全建立一個具有永久識別碼與完整初始結構的專案。

**Blocked by:** 05 — 管理規範版本生命週期; 09 — 管理固定照片組與照片槽位.

**Status:** resolved

- [x] 使用 Windows 原生資料夾選擇器選取父資料夾；取消、忙碌、無效路徑與後端中斷皆有明確結果，且選擇器不阻塞其他健康檢查請求。
- [x] 建立畫面顯示所有啟用專案資訊欄位、預計建立的資料夾、可用的啟用規範版本，以及只由所選規範產生的章節核取方塊。
- [x] 切換規範會清除原章節選擇；建立前要求合法 Windows 專案名稱、未衝突的目標、至少一章、明確規範版本、有效輸入及所有建立時必填值。
- [x] 第一次使用尚未鎖定的規範時先警告；成功建立專案與永久鎖定該規範結構必須是同一操作，任一步失敗都不得留下半成品或錯誤鎖定。
- [x] 專案取得不可修改的識別碼，初始資料夾包含設定、UAV／GCS／ENV 基本照片區、自我宣告表區、照片垃圾區及空白報告結構，但不建立尚未納入里程碑的測項證據區。
- [x] 既有目標資料夾及其內容永不覆寫；建立成功後立即開啟新專案工作區。

## Comments

- 後端新增 `POST /api/picker/folder`（spawn 子程序 Tk 對話框、busy 鎖 409 `picker_busy`、取消／選擇明確回傳、無效路徑 422、子程序錯誤 500、DPI Awareness V2、Pipe IPC、工作執行緒等待使健康檢查保持回應、關閉時終止 active 子程序、測試以 `picker_dialog_runner` 注入）與 `POST /api/projects`（Windows 名稱驗證不修剪、父路徑絕對存在可列舉、目標存在 409 永不覆寫、僅啟用規範可用、章節非空未知重複驗證並依規範順序儲存、一般欄位值正規化單行／多行／日期／台北整點／清單、建立時必填阻擋、目錄缺固定照片組阻擋、先建專案檔後鎖定、鎖失敗刪專案、寫失敗不假鎖）。
- 專案結構：`project.json`（uuid、名稱、standard_id／version／version_id、chapter_ids、values、photos 三空組、declaration 空）、`project-information/UAV|GCS|ENV/`、`documents/declarations/archive/`、`trash/project-information/UAV|GCS|ENV/`、`reports/drafts|final|recovery/`＋`reports/index.json={"reports":[]}`，不建測項證據區；`standards.lock_for_first_use` 僅鎖定啟用未鎖定版本。
- 前端新增 `/projects/new` 建立頁（picker＋手動路徑、預計資料夾、啟用規範無預選、章節僅所選規範、切換清除、未鎖定 Modal 警告、成功導向 `/projects/workspace` 佔位顯示 ID／路徑／規範）與 i18n（projectCreate、projectWorkspace、picker、errors.picker／projects）；`generated.ts` 已重產。
- 建立畫面僅顯示一般啟用欄位，照片槽上傳留待票券 13；工作區完整編輯留待票券 11；建立與鎖定採先建後鎖降低不可逆誤鎖，崩潰窗留待票券 17 交易計畫收斂。
- 驗證：後端 pytest 141 passed、Ruff、Pyright 全過；前端 71 passed、lint、typecheck、format 全過；E2E 11 passed（含新增 2 項建立與不覆寫）。

2026-11-04（後續取代）：

- 上述 picker 的 spawn、Tk、Pipe 與 active 子程序是本票完成當時的歷史實作；現行實作見 [ADR-0031](../../../docs/adr/0031-use-windows-native-dialogs-for-path-picking.md) 與 [ADR-0034](../../../docs/adr/0034-use-ifiledialog-for-folder-picking.md)。
