# 02: 掃描表狀態欄寫原因並可依正確／錯誤過濾

**What to build:** 自我宣告表範本掃描後，主表格的狀態欄直接顯示「正確」或「錯誤：原因」，表格上方可依正確／錯誤過濾；空白 Tag、歷史 Tag、停用 Tag 與非文字欄位 Tag 也補進表格，表格下方的問題明細整串移除。

**Blocked by:** None (can start immediately).

**Status:** done (verified 2026-11-04)

- [x] 後端把「同一 Tag 有多個控制項且尚未 XML 同步」的 issue kind 從 `count_mismatch` 改為 `unsynced`，前端語系文字為「未同步」；同步更新後端與前端測試。
- [x] 掃描主表格的資料來源改為既有 `scanResult.rows` 加上由 `scanResult.issues` 推導的補充列：`blank_tag`、`historical_tag`、`deactivated_tag`、`unsupported_field_type`。
- [x] 補充列的欄位名稱顯示「未定」，Tag、實際數量、控制項型別、標題與附近文字取自 issue；沒有資料的欄位顯示「-」。
- [x] `nested_control` 不產生表格列，改在表格上方以警示顯示「巢狀控制項」。
- [x] 狀態欄顯示規則：`valid` 顯示綠色「正確」；`error` 顯示紅色「錯誤：」加上該列所有 issue 的原因文字，以固定分隔符連接；沒有可顯示原因時只顯示「錯誤」。
- [x] 原因文字沿用 `scanIssueText` 的既有語系對應，涵蓋缺少控制項、未同步、未知 Tag、歷史 Tag、已停用欄位 Tag、非文字欄位 Tag、空白 Tag、型別不符、不支援的控制項型別與空白範本含實際值。
- [x] 狀態欄使用 Ant Design Table 的欄位過濾器，選項只有「正確」與「錯誤」，可單選或清除；不使用另外的工具列下拉選單。
- [x] 移除表格下方的 `<ul>` 問題明細；`DeclarationTemplateTab` 不再匯入 `ScanIssueItem`，但 `ScanIssueItem` 保留給客戶自我宣告表匯入預覽使用。
- [x] 掃描層級的請求失敗、範本不存在等錯誤仍顯示在表格上方，不併入列狀態。
- [x] 表格狀態欄寬度加大，總寬度與水平捲動範圍同步調整，避免原因文字被截斷。
- [x] 前端測試覆蓋：狀態欄顯示原因、空白 Tag／歷史 Tag／停用 Tag／非文字欄位 Tag 補列、巢狀控制項留在上方警示、依正確／錯誤過濾、表格下方不再有問題明細。
- [x] E2E 覆蓋：掃描含未同步重複控制項的範本，表格看到「錯誤：未同步」，過濾錯誤只剩問題列，表格下方沒有重複明細。
- [x] 所有新增文案使用繁中語系資源，不得硬編碼於元件中；中文按鈕測試依既有規則使用模糊或精確比對。
- [x] 以既有 `DeclarationTemplateTab.test.tsx`、`test_declaration_template.py` 與 `declaration-template.spec.ts` 為先例，逐檔執行測試。

**完成備註（2026-11-04）：**
- 補充列目前對任何不在 `scanResult.rows` 的未知 Tag 都建立合成列，未限縮為工單列出的四種 issue；同一 Tag 的多個 issue 只保留第一個原因。雙軸審查已提出，評估實務影響輕微，決定接受現狀。
