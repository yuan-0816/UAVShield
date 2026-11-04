---
status: accepted
---

# 路徑選擇改用 Windows 原生對話框

目前範圍狀態：DOCX 使用 `GetOpenFileNameW` 的決策仍有效；資料夾使用 `SHBrowseForFolderW` 的部分已由 [ADR-0034](0034-use-ifiledialog-for-folder-picking.md) 的 `IFileDialog` 取代。

原本的資料夾與 DOCX 選擇器為了隔離 tkinter，每次開啟都啟動一個新的 Python 子程序，依序付出 spawn、tkinter 匯入與 Tk 初始化的成本；實測 spawn 約 0.42 秒、tkinter 匯入約 0.21 秒、Tk 初始化約 0.42 秒，對話框還沒出現就先等了一秒多。這個成本與使用者選檔的頻率相乘，成為日常操作中最明顯的延遲。

因此改為直接以 `ctypes` 呼叫 Win32 原生對話框：資料夾使用 `SHBrowseForFolderW`，DOCX 使用 `GetOpenFileNameW`。FastAPI 的 picker 端點是同步函式，會線上程池執行，原生對話框直接在該執行緒開啟即可，不需要再為每次選擇啟動子程序。原本的忙碌鎖、注入式 runner 與選取後路徑重新驗證都保留，測試仍可在不開真實對話框的情況下驗證服務行為。

這個決策讓後端明確依賴 Windows 桌面環境；本產品本來就只支援 Windows 本機執行，因此不另做跨平台抽象。舊的 tkinter 子程序路徑直接移除，不保留相容分支。

本 ADR 取代 [ADR-0013](0013-backend-opens-the-native-folder-picker.md) 的 tkinter、spawn 子程序與 Pipe 實作。資料夾對話框部分後續由 [ADR-0034](0034-use-ifiledialog-for-folder-picking.md) 取代；DOCX 使用 `GetOpenFileNameW` 的決策仍有效。
