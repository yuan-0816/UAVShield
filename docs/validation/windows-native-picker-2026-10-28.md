# Windows 原生檔案與資料夾選擇器驗證

> 本文件保存 2026-10-28 的 tkinter 技術 spike 結果，不代表目前正式實作。正式實作已依 [ADR-0031](../adr/0031-use-windows-native-dialogs-for-path-picking.md) 改為 Win32 原生對話框，資料夾選擇器再依 [ADR-0034](../adr/0034-use-ifiledialog-for-folder-picking.md) 改為 `IFileDialog`。

2026-10-28 完成 Python、FastAPI 與 Windows 原生選擇視窗技術 spike。人工情境與 7 個不操作 UI 的自動測試均通過，確認 `tkinter.filedialog` 可滿足 UAVShield 最小版本需求，但 Tk 必須與 FastAPI 主程序隔離。

## 採用方案

1. FastAPI 主程序持有一個跨所有選擇 route 共用的 Picker Service、busy 鎖與 active process。
2. 每次選擇請求以 Windows `spawn` 建立短生命週期子程序，Tk 對話框只在該子程序主執行緒執行。
3. 子程序在建立任何 HWND 前啟用 Per-Monitor DPI Awareness V2，再透過 Pipe 回傳 `selected`、`canceled` 或 `error`。
4. FastAPI handler 在工作執行緒等待同步 IPC，因此事件迴圈仍可處理健康檢查與其他請求。
5. 同一時間第二個選擇請求不開啟視窗，直接回傳 HTTP 409、`picker_busy`。
6. 不論完成、取消、錯誤或異常退出，都在清理階段釋放 Pipe、process 與 busy 狀態。
7. 主程序重新驗證選擇結果；資料夾須存在、可列舉且確實為資料夾，DOCX 須存在、可讀、為一般檔案且副檔名為 `.docx`。
8. 正式啟動器使用 loopback、單 worker、無 reload 與有限的優雅關閉期限；關閉時終止 active picker 子程序。

## 驗證結果

- 一般資料夾、包含中文與空白的路徑、DOCX 選取及取消均正確回傳。
- DOCX 對話框能篩選非 DOCX，但正式後端仍執行獨立驗證。
- 對話框開啟期間健康檢查維持 HTTP 200。
- 對話框開啟期間第二個請求回傳 HTTP 409，沒有開啟第二個視窗。
- 完成及取消後都能再次開啟。
- 初版未設定 DPI awareness 時視窗模糊；啟用 Per-Monitor DPI Awareness V2 後，使用者人工確認清晰。
- 初版只依賴 FastAPI lifespan 時，Uvicorn 會先等待 pending request；設定有限優雅關閉期限後，單次停止訊號可關閉對話框，主程序與子程序皆無殘留。

## 已知限制

- Windows 不保證程序一定能搶到前景焦點。正式前端須提示使用者查看工作列，不使用滑鼠或鍵盤自動化補救。
- 瀏覽器中止 pending 請求不代表選擇器立即關閉；busy 狀態維持到使用者完成、取消或服務關閉。
- 服務關閉中的 HTTP 請求可能只看到連線中斷或非 JSON 回應，前端不可假設所有失敗都具有正常 API 錯誤本文。
- 尚未覆蓋多螢幕不同 DPI、遠端桌面、瀏覽器最小化及提升權限執行等環境；正式封裝驗收時須再次檢查 DPI、可見性與關閉行為。
- 現階段不採用 Windows COM `IFileDialog`；只有正式封裝驗證發現 Tk 無法滿足需求時才重新評估，不預先建立備援實作。

## 原型證據

- 完整報告：`C:\Users\user\Documents\Codex\2026-10-28\uavshield-windows-picker-prototype\outputs\windows-native-picker-validation.md`
- FastAPI 原型：`C:\Users\user\Documents\Codex\2026-10-28\uavshield-windows-picker-prototype\work\app.py`
- 啟動腳本：`C:\Users\user\Documents\Codex\2026-10-28\uavshield-windows-picker-prototype\work\start.ps1`
- 人工測試頁：`C:\Users\user\Documents\Codex\2026-10-28\uavshield-windows-picker-prototype\work\static\index.html`
