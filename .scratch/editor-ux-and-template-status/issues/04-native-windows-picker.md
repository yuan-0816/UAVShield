# 04: 路徑選擇改用 Windows 原生對話框

**What to build:** 資料夾與 DOCX 路徑選擇器改用 Windows 原生對話框，直接以 Win32 API 開啟，不再載入 tkinter，也不再為每次選擇啟動新的 Python 子程序；API 形狀、錯誤碼與前端呼叫方式維持不變。

**Blocked by:** None (can start immediately).

**Status:** ready-for-agent

- [x] 新增 `backend/src/uavshield/picker/native.py`，以 `ctypes` 直接呼叫 Win32 API。
- [x] 資料夾對話框使用 `SHBrowseForFolderW`，搭配 `BIF_RETURNONLYFSDIRS` 與 `BIF_NEWDIALOGSTYLE`；必要時在執行緒內初始化 COM apartment，選取後以 `SHGetPathFromIDListW` 取得路徑並釋放 PIDL。
- [x] DOCX 對話框使用 `GetOpenFileNameW`，搭配 `OFN_FILEMUSTEXIST | OFN_PATHMUSTEXIST | OFN_NOCHANGEDIR`，檔案篩選器為 Word 文件 `*.docx`。
- [x] 兩種對話框都以目前前景視窗作為 owner，並在程序內一次性設定 DPI 感知；取消回傳 `canceled`，Win32 錯誤回傳 `error` 與訊息。
- [x] `PickerService` 直接呼叫原生函式，不再使用 `multiprocessing`、`tkinter`、`_pick_via_subprocess`、`_active_process` 或 `shutdown`。
- [x] 保留既有的忙碌鎖、注入式 `dialog_runner`／`docx_dialog_runner` 測試 seam，以及選取後的路徑重新驗證。
- [x] `main.py` 移除只為關閉子程序而存在的 lifespan shutdown；若 lifespan 已無其他用途則一併移除。
- [x] 既有 API 形狀、錯誤碼與前端呼叫方式不變。
- [x] 後端測試覆蓋：注入式 runner 的選取／取消／錯誤／忙碌行為不變；picker 模組不匯入 `tkinter` 或 `multiprocessing`；長時間對話框期間健康檢查仍可回應。
- [x] 刪除只測試子程序生命週期的舊測試，不保留舊子程序路徑的相容分支。
- [x] 以既有 `test_picker.py` 與 `test_projects.py` 為先例，逐檔執行測試；另外在主機上手動確認點擊選檔後對話框立即出現，不再有約一秒延遲。

**完成備註（2026-11-04）：**
- 資料夾對話框旗標實作為 `BIF_RETURNONLYFSDIRS | BIF_EDITBOX`，`BIF_NEWDIALOGSTYLE` 僅在 COM 初始化成功時附加。
- DOCX 篩選器除 Word 文件外另保留「所有檔案」選項。
- DPI 感知在每次開啟對話框時設定，效果與一次性設定相同。
以上與工單字面不同，雙軸審查已提出，評估不影響功能，決定接受現狀。

**後續變更（2026-11-04）：**
- 資料夾對話框已改用新式 `IFileDialog`（`FOS_PICKFOLDERS`），詳見 ADR 0034；舊式 `SHBrowseForFolderW` 路徑已刪除。
- 使用者於 2026-11-04 確認新式資料夾對話框外觀與 DOCX 對話框一致，且開啟無明顯延遲。
