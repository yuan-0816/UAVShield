# 將 Word 套件操作集中於 OOXML 模組

內容控制項、Custom XML、XML Mapping、套件關聯及控制項鎖定集中在單一 Python OOXML 模組，採用已通過 Microsoft Word 往返驗證的標準 `zipfile` 與 `lxml` 定點編修方案；不得把原始 XML、XPath 或套件關聯操作散落在 API 或專案服務中。系統管理的 Custom XML 固定使用命名空間 `urn:uavshield:project-fields:v1`，資料節點及 XPath 以永久不可變的專案資訊欄位 ID 辨識，不以可變的 Word Tag 作為內部身分；同一 Tag 的目標控制項共用相同 `storeItemID` 與欄位 XPath。控制項使用 `w:lock w:val="sdtLocked"` 防止被刪除，同時保持內容可編輯。

寫入時只新增或改寫系統管理的 Custom XML parts、必要關聯及目標 `w:sdt`，不得重建整份文件或改寫未知 Custom XML。正式模組至少分離唯讀掃描與驗證、同步計畫生成、套件定點套用，以及套件完整性與 Word 往返驗證；任何寫入失敗都不得部分覆寫原始 DOCX。`python-docx`不得用於內容控制項或 XML Mapping，只能處理其明確支援且經往返測試證實不會破壞既有結構的高階文件操作。
