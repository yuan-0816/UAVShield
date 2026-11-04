---
status: superseded by ADR-0031
---

# 由本機後端開啟原生資料夾選擇視窗

一般瀏覽器不負責取得可供後端直接存取的任意 Windows 資料夾路徑。使用者在前端要求選擇專案儲存位置時，由同一台電腦上的後端開啟 Windows 原生資料夾選擇視窗、取得並驗證路徑，再將選擇結果回傳前端顯示；前端可保留路徑文字框供查看或手動輸入。

Windows 原生資料夾與 DOCX 檔案選擇器採用已通過人工及自動驗證的 Python `tkinter.filedialog`，每次請求在短生命週期的 Windows `spawn` 子程序主執行緒執行，不得在 FastAPI 事件迴圈或長生命週期主程序的任意請求執行緒建立 Tk 視窗。FastAPI 主程序持有跨所有選擇 route 共用的單一 busy 鎖及 active process，以 Pipe IPC 取得結果，並在工作執行緒等待 IPC，使其他 API 保持可回應；同一時間只允許一個選擇器，第二個請求回傳忙碌狀態而不得再開視窗。

子程序必須在建立任何 Windows 視窗前啟用 Per-Monitor DPI Awareness V2。主程序收到選擇結果後仍須重新解析並驗證絕對路徑、存在性、檔案或資料夾類型、可讀性，以及 DOCX 副檔名；對話框篩選不得取代後端驗證。唯一正式啟動器固定使用 loopback、單一 Uvicorn worker、無 reload 與有限的優雅關閉期限，並在服務關閉時終止仍存在的選擇器子程序，避免未完成請求使服務無限等待或留下孤立程序。

由本機後端開啟選擇視窗並重新驗證路徑的系統邊界仍保留；本 ADR 的 tkinter、spawn 子程序與 Pipe 實作機制已由 [ADR-0031](0031-use-windows-native-dialogs-for-path-picking.md) 取代。
