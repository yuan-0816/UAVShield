---
status: accepted
---

# 資料夾選擇改用新式 IFileDialog

`SHBrowseForFolderW` 是舊式樹狀對話框，外觀與 `GetOpenFileNameW` 的現代檔案對話框不一致。
資料夾選擇因此改用 `IFileDialog` 搭配 `FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM |
FOS_NOCHANGEDIR | FOS_PATHMUSTEXIST`，以 `ctypes` 經 `CoCreateInstance(CLSID_FileOpenDialog)`
建立，在呼叫執行緒初始化 COM apartment，結束後釋放對話框與 `CoUninitialize`。
取消回傳 `canceled`，COM 錯誤回傳 `error` 與訊息；選取後的路徑重新驗證沿用既有流程。

本決策取代 [ADR-0031](0031-use-windows-native-dialogs-for-path-picking.md) 的資料夾對話框部分；DOCX 對話框仍使用 `GetOpenFileNameW`。
COM 介面 ID 以 Microsoft 官方文件（shobjidl）為準，不得憑記憶填寫；
本次即因誤記 `IID_IFileDialog` 而得到 `E_NOINTERFACE`，以後任何 COM GUID 都要對文件。
