# OOXML 與 Microsoft Word 往返驗證

2026-10-28 完成 Python OOXML 技術 spike，驗證標準 `zipfile` 與 `lxml` 可在不重建整份 DOCX 的前提下，掃描及定點修改 Word 內容控制項、Custom XML、XML Mapping、套件關聯與刪除鎖定。

## 驗證結果

- 掃描可辨識正文及表格儲存格中的 Tag、Title、型別、內容、預留文字、重複 Tag、空白 Tag、不支援型別及巢狀結構。
- 使用固定系統命名空間及不可變專案資訊欄位 ID 建立 Custom XML 與 XPath 後，相同 Tag 的兩個控制項可綁定到同一資料節點。
- 在 Microsoft Word 中修改第一個重複控制項後，第二個控制項及 Custom XML 均同步為相同值。
- `w:lock w:val="sdtLocked"` 經 Word 儲存後仍保留，控制項不可刪除但內容可編輯。
- 修改後文件可由 Word 開啟、儲存及重新開啟，沒有出現文件修復警告。
- 原型修改前後只新增系統管理的三個 Custom XML parts；沒有移除任何既有 part，未管理 Custom XML 的資料語意及未知控制項 Mapping 均保留。
- 更新相同同步設定具有冪等性；重複控制項存在不同實際值時會停止，不會自行覆蓋或選擇其中一值。
- 巢狀內容控制項可被可靠偵測，嚴格匯入閘門會拒絕整份文件。

## 正式實作限制

- 第一里程碑仍只支援正文一般段落與表格儲存格中的純文字內容控制項。
- 頁首、頁尾、文字方塊、註腳、富文字、核取方塊及日期控制項不屬於自我宣告表匯入範圍。
- Word 儲存可能正規化 XML 與套件中繼資料，因此原型修改前可對非目標 part 進行位元組雜湊比較；Word 往返後則應驗證結構與資料語意，不要求整個 DOCX 位元組完全相同。
- Custom XML Mapping 的同步行為必須由桌面版 Microsoft Word 驗證；LibreOffice 或單純 XML 檢查不能取代此測試。

## 原型證據

- 結論：`C:\Users\user\Documents\Codex\2026-10-28\uavshield-ooxml-prototype\outputs\uavshield-ooxml-spike-conclusion.md`
- Word 往返文件：`C:\Users\user\Documents\Codex\2026-10-28\uavshield-ooxml-prototype\outputs\uavshield-word-roundtrip.docx`
- 往返結構證據：`C:\Users\user\Documents\Codex\2026-10-28\uavshield-ooxml-prototype\outputs\roundtrip-verification.json`
- 套件差異：`C:\Users\user\Documents\Codex\2026-10-28\uavshield-ooxml-prototype\outputs\package-diff.json`
- 可重跑原型與測試：`C:\Users\user\Documents\Codex\2026-10-28\uavshield-ooxml-prototype\work\spike.py`、`test_spike.py`
