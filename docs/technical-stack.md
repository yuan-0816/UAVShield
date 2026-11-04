# 技術基線

本文件記錄 UAVShield 已確認的實作技術。尚未進入對應里程碑的技術選擇不得因列在未決清單中而提前加入相依套件。

## 執行環境

- 最小版本只支援 Windows、單一操作者及單機執行。
- 使用者透過一般瀏覽器操作，不使用 Electron 或 Tauri 封裝。
- 本機後端只監聽 `127.0.0.1`。
- 開發環境分別啟動 Vite 與 FastAPI；正式環境由 FastAPI 提供 Vite 建置後的靜態前端資產，使前後端使用同一來源。

## 前端

- Node.js 24 LTS；修補版本可更新，不自行跨越主版本。
- pnpm；提交 `pnpm-lock.yaml`，不得混用其他套件管理工具的鎖定檔。
- React、TypeScript、Vite。
- Ant Design 作為基礎元件庫，但使用專案自己的主題與版面配置，避免大量卡片及制式後台外觀。
- React Router Data Mode（`createBrowserRouter` 與 `RouterProvider`）負責前端路由，並以 `useBlocker` 統一攔截具有未儲存變更的頁內導覽。
- TanStack Query 只管理後端伺服器狀態；尚未儲存的表單與編輯器內容不得放入 Query 快取。
- 一般編輯狀態先使用 React state、context 與 reducer；目前不加入 Redux、Zustand 等全域狀態庫。
- i18next 與 react-i18next 管理介面文字。第一版只提供繁體中文，但所有使用者可見文字都須來自語系資源，不得寫死在 HTML、JavaScript 或 JSX 中。
- Ant Design 日期元件沿用 Day.js，不另外加入另一套日期函式庫。
- ESLint、Prettier 與 TypeScript strict mode 負責靜態檢查及格式一致性。
- Vitest 與 React Testing Library 負責元件及前端邏輯測試。
- Playwright 只涵蓋建立、儲存、開啟專案及匯入 Word 等重要完整流程。

## 後端

- Python 3.14；修補版本可更新，不自行跨越次要版本。
- uv 管理 Python、專案內 `.venv` 及相依套件。
- `pyproject.toml` 是相依宣告來源，提交 `uv.lock`；不另以手動維護的 `requirements.txt` 作為主要來源。
- FastAPI 提供本機 API，Pydantic 定義輸入、輸出與持久化資料模型。
- pytest 負責單元、整合及檔案系統測試；檔案測試使用隔離的暫存目錄。
- Ruff 同時負責 Python lint 與格式化，Pyright 負責靜態型別檢查。
- 使用 Python 標準 `logging` 及輪替文字日誌；不得記錄自我宣告表或專案敏感資料的完整內容。
- 日期時間使用標準 `datetime` 與 `zoneinfo`，固定時區 `Asia/Taipei`；JSON 使用含時區偏移的 ISO 8601 格式。

## 前後端契約

- FastAPI 產生的 OpenAPI 是 API 契約的唯一來源。
- 前端使用 openapi-typescript 從 OpenAPI 產生 TypeScript 型別，不手動維護另一份相同結構。
- API 錯誤使用一致結構，至少包含穩定錯誤代碼、可翻譯的訊息鍵、欄位路徑及必要參數。
- 後端不得將寫死的中文介面句子當作錯誤契約；前端依訊息鍵從語系資源顯示文字。

## 檔案與圖片

- 前端不得直接讀寫 JSON、DOCX、圖片或專案資料夾，所有操作都經由後端。
- 後端採同目錄暫存檔與原子替換保存完整 JSON，避免留下半寫入檔案。
- Windows 路徑選擇器以 `ctypes` 直接呼叫 Win32：資料夾使用 COM `IFileDialog` 與 `FOS_PICKFOLDERS`，DOCX 使用 `GetOpenFileNameW`；FastAPI 同步 route 由工作執行緒開啟對話框，不使用 tkinter、multiprocessing、Pipe 或選擇器子程序。決策沿革見 [ADR-0031](adr/0031-use-windows-native-dialogs-for-path-picking.md) 與 [ADR-0034](adr/0034-use-ifiledialog-for-folder-picking.md)。
- Picker Service 以跨 folder／DOCX route 共用的單一 busy 鎖保證同一時間只有一個選擇器，保留可注入 runner、`selected`／`canceled`／`error` 結果正規化及選取後路徑驗證；第二個選擇請求回傳 HTTP 409 與穩定的 `picker_busy` 錯誤代碼。
- 兩種原生對話框在開啟前設定 Per-Monitor DPI Awareness V2，並以目前前景視窗作為 owner。正式前端在等待期間顯示可翻譯的「選擇視窗已開啟，若未看到請查看工作列」提示，不使用輸入自動化補救 Windows 無法絕對保證前景焦點的限制。
- 後端收到結果後重新解析並驗證絕對路徑、存在性、檔案或資料夾類型與可讀性；DOCX 另驗證大小寫不敏感的 `.docx` 副檔名，檔案選擇器的篩選不取代後端驗證。
- 正式啟動器固定使用 `127.0.0.1`、單一 Uvicorn worker、無 reload 及有限的 graceful shutdown timeout。前端須能將關閉中的連線中斷或非 JSON 回應視為可恢復錯誤。
- 原始圖片永久保留；需要讀取尺寸、方向或產生預覽時使用 Pillow。第一里程碑不加入完整裁切與標註編輯器。

## Word 與 OOXML

- 2026-10-28 已以真實 Microsoft Word 完成 DOCX 往返技術驗證；文件無修復警告，重複 Tag、Custom XML 同步、內容控制項刪除鎖定與未知 Custom XML 保真均通過。
- 上述結果是技術 spike 的往返證據，不代表第一里程碑的受控 Windows 人工清單已全部執行；產品驗收仍以 `docs/controlled-windows-checklist.md` 的實際勾選為準。
- 內容控制項、Custom XML、XML Mapping、套件關聯及控制項鎖定以專用 OOXML 模組集中管理，採用標準 `zipfile` 搭配 `lxml`，只定點新增或改寫目標 OOXML parts。
- 系統管理的 Custom XML 固定使用 `urn:uavshield:project-fields:v1` 命名空間；資料節點與 XPath 使用不可變的專案資訊欄位 ID，不使用可變的 Word Tag 作為內部身分。
- 同一 Tag 的受支援純文字控制項共用相同 `storeItemID` 與欄位 XPath；重複控制項存在不同實際值時停止同步，不得自行選值。
- 使用 `w:lock w:val="sdtLocked"` 防止刪除內容控制項，但不得鎖住內容編輯；使用 `w:showingPlcHdr` 判斷預留文字並將其視為空白，不比較顯示字串。
- 正式 OOXML 模組分離為唯讀掃描與驗證、同步計畫生成、套件定點套用，以及套件完整性與 Word 往返驗證；API 與專案服務只交換結構化資料，不直接持有 XPath 或原始 XML 操作。
- `python-docx`不得用於內容控制項或 XML Mapping；只用於它明確支援且經往返測試不會破壞既有 OOXML 結構的一般段落、表格或圖片操作。
- OOXML 測試分為純 XML 單元測試、DOCX 套件保真測試，以及需要桌面版 Microsoft Word 的受控 Windows 往返測試。測試須保存小型實際 DOCX fixture，並驗證必要 XML、關聯、未知 parts 保留及 Word 往返語意，不只檢查程式未拋出例外。

## 延後決定

下列選擇等進入對應里程碑才確認及安裝：

- 決策樹畫布使用 React Flow 或其他函式庫。
- 圖片標註編輯使用 Fabric.js、Konva 或其他函式庫。
- Word 報告產生的完整排版實作。
- PyInstaller、Nuitka 或其他正式封裝方案。
- Windows 安裝程式及是否內嵌 Python 執行環境。
- 一鍵啟動後端與開啟瀏覽器的啟動器。
- CI 平台及自動發布流程。
