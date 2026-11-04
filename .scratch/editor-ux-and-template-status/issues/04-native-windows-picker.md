# 04: 路徑選擇改用 Windows 原生對話框

**What to build:** 資料夾與 DOCX 路徑選擇器改用 Windows 原生對話框，直接以 Win32 API 開啟，不再載入 tkinter，也不再為每次選擇啟動新的 Python 子程序；API 形狀、錯誤碼與前端呼叫方式維持不變。

**Blocked by:** None (can start immediately).

**Status:** ready-for-agent

- [ ] 新增 `backend/src/uavshield/picker/native.py`，以 `ctypes` 直接呼叫 Win32 API。
- [ ] 資料夾對話框使用 `SHBrowseForFolderW`，搭配 `BIF_RETURNONLYFSDIRS` 與 `BIF_NEWDIALOGSTYLE`；必要時在執行緒內初始化 COM apartment，選取後以 `SHGetPathFromIDListW` 取得路徑並釋放 PIDL。
- [ ] DOCX 對話框使用 `GetOpenFileNameW`，搭配 `OFN_FILEMUSTEXIST | OFN_PATHMUSTEXIST | OFN_NOCHANGEDIR`，檔案篩選器為 Word 文件 `*.docx`。
- [ ] 兩種對話框都以目前前景視窗作為 owner，並在程序內一次性設定 DPI 感知；取消回傳 `canceled`，Win32 錯誤回傳 `error` 與訊息。
- [ ] `PickerService` 直接呼叫原生函式，不再使用 `multiprocessing`、`tkinter`、`_pick_via_subprocess`、`_active_process` 或 `shutdown`。
- [ ] 保留既有的忙碌鎖、注入式 `dialog_runner`／`docx_dialog_runner` 測試 seam，以及選取後的路徑重新驗證。
- [ ] `main.py` 移除只為關閉子程序而存在的 lifespan shutdown；若 lifespan 已無其他用途則一併移除。
- [ ] 既有 API 形狀、錯誤碼與前端呼叫方式不變。
- [ ] 後端測試覆蓋：注入式 runner 的選取／取消／錯誤／忙碌行為不變；picker 模組不匯入 `tkinter` 或 `multiprocessing`；長時間對話框期間健康檢查仍可回應。
- [ ] 刪除只測試子程序生命週期的舊測試，不保留舊子程序路徑的相容分支。
- [ ] 以既有 `test_picker.py` 與 `test_projects.py` 為先例，逐檔執行測試；另外在主機上手動確認點擊選檔後對話框立即出現，不再有約一秒延遲。
