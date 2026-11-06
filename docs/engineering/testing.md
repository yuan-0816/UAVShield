# 測試與驗證

修改後端驗證、E2E、OOXML 測試夾具，或執行本機測試驗收時，使用本文件。

## 本機環境

- 本機 shell 是 Windows PowerShell。
- 搜尋檔案與內容時使用 `rg` 或專用讀取工具；命令應符合 Windows PowerShell 環境。

## 後端與 E2E

- 新增後端必填驗證時，同步補齊 E2E 種子資料，確保啟用類流程提供完整資料，而不會直接回傳 422。
- 測試會改寫檔案的後端操作，例如範本同步或確認標準時，先將共用夾具複製為工作複本，再對工作複本操作。

## OOXML 夾具

- OOXML 測試夾具以真實 Microsoft Word 輸出的 XML 為準。
- 必須手工建立夾具時，註明它與 Word 實際輸出的差異。例如真正的空白旗標 `w:showingPlcHdr` 位於 `w:sdtPr`，而不是 `w:sdtContent`。

## Vitest 驗收

- 本機完整執行 Vitest 會因負載產生逾時浮動；目前以逐檔執行受影響測試作為驗收依據。
- 詳細重現、證據與重新開啟條件記錄於 `.scratch/test-infra-flake/issues/01-vitest-full-suite-timeout.md`，不在本文件重複維護。
- 驗證結果應列出實際執行的測試範圍與結果，只將確實完成的範圍記為通過。

## 完成條件

測試資料應滿足目前後端契約，共用夾具應保持不變，OOXML 行為應有 Word 輸出或差異註記作為依據，驗證紀錄應準確反映實際執行範圍。
