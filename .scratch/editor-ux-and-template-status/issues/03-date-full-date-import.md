# 03: 日期匯入改讀 Word 日期控制項的機器值

**What to build:** 客戶填寫的自我宣告表若使用台灣曆日期控制項，匯入專案時不再跳出「日期格式不正確，請使用 YYYY-MM-DD」；系統改讀 `w:date/@w:fullDate` 的 ISO 機器值，顯示文字只當備援，台灣曆顯示格式不影響匯入。

**Blocked by:** None (can start immediately).

**Status:** done (verified 2026-11-04)

- [x] 在 `declarations.py` 新增讀取 `w:sdtPr/w:date/@w:fullDate` 的輔助函式；`_Entry` 同時保存顯示文字與日期機器值。
- [x] 日期欄位正規化時，候選值依序為：`w:fullDate` 機器值（允許 ISO 8601 日期或日期時間，有時區或 `Z` 時只取日期部分），再來是控制項顯示文字（僅接受嚴格 `YYYY-MM-DD`）。
- [x] `w:showingPlcHdr` 預留位置優先於任何值；預留或空白控制項一律忽略，不清除既有專案值。
- [x] 機器值無效時退回顯示文字；兩者都無效才產生 `invalid_date` 問題，其他有效欄位仍可繼續預覽與套用。
- [x] 不在前端或後端加入民國年字串解析；台灣曆的顯示文字不需要被理解。
- [x] 不做舊資料遷移；先前匯入失敗的日期欄位沒有寫入值，修正後重新匯入即可。
- [x] 後端測試覆蓋：`w:fullDate` 優先、台灣曆顯示文字不影響、機器值無效時退回顯示文字、兩者都無效時只該欄列錯誤、其他欄位照常套用。
- [x] 更新 E2E 日期夾具：`date-customer.docx` 的有效日期控制項帶 `w:fullDate="2026-03-01T00:00:00Z"` 與台灣曆顯示文字，無效日期控制項維持無機器值；既有日期匯入 E2E 仍斷言有效日期顯示 `2026-03-01`、無效日期列錯誤。
- [x] DOCX 夾具須以真實 Word 輸出形狀為準；手工夾具與 Word 行為不同處須在夾具旁註明。
- [x] 以既有 `test_date_binding.py` 與 `standard-metadata-binding.spec.ts` 為先例，逐檔執行測試。
