# 04: 欄位設定以標題選取顯示名稱並自動帶入 Tag

**What to build:** 維護者在專案資訊設定新增或編輯欄位時，顯示名稱可以從目前範本全部控制項標題中挑選，選到有 Tag 的控制項就自動帶入該 Tag，同一個標題對到多個 Tag 時由他手動選，選到沒有 Tag 的只帶名稱；已被佔用的 Tag 不再列出（正在編輯的欄位自己的目前 Tag 除外）；其所有關聯 Tag 都被別的欄位佔用時隱藏該標題，無 Tag 標題永遠顯示。

**Blocked by:** 01 掃描讀取內容控制項標題並顯示於主表格; 02 未知 Tag 進入掃描主表格並顯示未定.

**Status:** resolved

- [x] 顯示名稱輸入提供標題候選，來源為目前範本所有可綁定控制項的標題，含已知與未知、含重複，去重後排序；沒有 Tag 的控制項標題也在候選中；其所有關聯 Tag 都被別的欄位佔用時隱藏該標題，正在編輯的欄位自己的目前 Tag 視為可用。
- [x] 選取標題後仍可自由編輯顯示名稱，兩者非連動。
- [x] 標題只對應一個 Tag 時自動帶入該 Tag；對應多個相異 Tag 時跳出選擇，選項同時顯示標題與 Tag。
- [x] 標題對應的 Tag 為空時只帶入顯示名稱，Tag 保持空白待使用者填寫。
- [x] Tag 候選來源改為目前範本所有可綁定控制項，不再只列未知 Tag；已存在於目錄的目前 Tag 與歷程 Tag 直接隱藏不再列出，正在編輯的欄位自己的目前 Tag 保留顯示；後端整體驗證保留作為寫入前的安全網。
- [x] Tag 候選維持依欄位型別過濾：單行與多行文字只列純文字控制項，日期只列日期選擇控制項，混用型別不列入。
- [x] 沒有範本或掃描失敗時，兩種候選皆不可用並退回純手動輸入，不影響其他驗證。
- [x] 候選載入或掃描失敗的錯誤顯示在觸發操作的彈出視窗內。
- [x] 前端測試覆蓋標題候選、自動帶 Tag、同標題多 Tag 選擇、無 Tag 只帶名稱、被佔用 Tag 與標題隱藏、自己的目前 Tag 保留、無範本退回手動；後端測試覆蓋候選資料來源。

## Comments

2026-11-04：

- 第 1 項：後端 `test_single_scan_exposes_all_picker_candidate_sources`；前端 `it("列出全部控制項標題，單一 Tag 標題自動帶入顯示名稱與 Tag")`、`it("標題候選可用關鍵字依標題或 Tag 即時過濾")`、`it("同標題多 Tag 剩下未被佔用的照常進第二步")`、`it("正在編輯的欄位自己的目前 Tag 在標題候選中保留")`。
- 第 2 項：前端 `it("選取後顯示名稱仍可自由編輯且不連動 Tag")`。
- 第 3 項：前端 `it("同標題多 Tag 跳出選擇，選項同時顯示標題與 Tag")`、`it("同標題多 Tag 第二步可用關鍵字過濾 Tag")`、`it("標題與 Tag 二選選項經由 i18n 组合")`。
- 第 4 項：前端 `it("無 Tag 標題只帶入顯示名稱，Tag 保持空白")`。
- 第 5 項：後端 `test_single_scan_exposes_all_picker_candidate_sources`、`test_historical_tag_reports_current_tag`、`test_changing_tag_preserves_old_tag_in_history`、`test_declaration_tags_must_be_globally_unique`；前端 `it("隱藏已被佔用的 Tag，只列出未佔用候選並可整份儲存")`、`it("被佔用的歷程 Tag 不再列出，只顯示未佔用候選")`、`it("正在編輯的欄位自己的目前 Tag 仍保留顯示")`、`it("全部關聯 Tag 被佔用的標題隱藏，無 Tag 標題永遠顯示")`。
- 第 6 項：後端 `test_tag_with_mismatched_control_type_is_a_type_error`、`test_unknown_tag_reports_date_control_type_for_candidates`、`test_unknown_tag_with_mixed_controls_reports_mixed_for_candidates`；前端 `it("日期欄位只列出日期選擇控制項的未知 Tag")`。
- 第 7 項：前端 `it("尚未選擇範本時顯示提示且維持手動輸入")`、`it("尚未選擇範本時顯示提示並退回純手動輸入")`、`it("日期欄位也有從標題選取按鈕並可開啟標題選取器")`。
- 第 8 項：前端 `it("掃描失敗時錯誤顯示於彈出視窗內且不影響手動輸入")`；無範本與掃描失敗都只在目前選擇視窗顯示錯誤，手動輸入仍可使用。
- 第 9 項為上述測試的彙總，無獨立測試；未把自動測試當成人工驗收證據。
