# 本機後端使用 Python

最小版本的本機後端使用 Python，並以 FastAPI 提供只監聽本機回環位址的 API；前端仍透過本機 API 存取專案、JSON、圖片與 DOCX，不直接操作檔案系統。選擇 Python 是產品開發者的技術偏好；由於系統需要處理 Word 內容控制項、Custom XML、XML Mapping 與後續報告結構複製，正式展開功能前須先以實際 Word 文件完成 OOXML 往返技術驗證，Word 專用功能不得只建立在一般段落與表格函式庫的能力假設上。

後端固定使用 Python 3.14，並由 uv 管理 Python 版本、專案內 `.venv` 與相依套件；直接以 `pyproject.toml` 宣告需求並提交 `uv.lock` 鎖定完整解析結果，不另外把手動維護的 `requirements.txt` 當成主要相依來源。Python 3.14 的修補版本可隨安全及錯誤修正版更新，但不得在未驗證相依套件與 Word 技術驗證的情況下自行升級至新的次要版本。

第一個技術驗證至少涵蓋：掃描內文及表格內的內容控制項 Tag 與型別、辨識空白及重複 Tag、建立或更新 Custom XML、將相同 Tag 的控制項綁定至同一資料節點、設定內容控制項鎖定，以及經 Microsoft Word 開啟並儲存後仍保持文件與同步功能正常。驗證失敗時應調整 Python 的 OOXML 實作或套件選擇，不以降低既定產品需求作為預設解法。
