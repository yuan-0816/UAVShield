# 01: 掃描讀取內容控制項標題並顯示於主表格

**What to build:** 維護者在自我宣告表範本頁按下掃描後，主表格多一欄顯示每個內容控制項在 Word 中填寫的標題，讓他不必開 Word 就能辨認控制項。標題只用於辨認，欄位對應仍以 Tag 為準。

**Blocked by:** None (can start immediately).

**Status:** resolved

- [x] 掃描結果的每個控制項資料帶有標題，來源為 Word 內容控制項標題屬性，未填標題時為空值；標題不參與欄位對應。
- [x] 主表格新增「標題」欄並以繁中語系文字顯示欄名；沒有標題的列顯示空白，不顯示替代文字。
- [x] 同一 Tag 對到多個控制項且標題不同時，標題欄列出所有相異非空白標題；全部為空時為空白。
- [x] 欄位已定義但文件中找不到控制項的缺漏列，標題欄為空白。
- [x] 圖片、Rich Text、核取方塊、下拉等不支援型別仍完全不產生列與問題。
- [x] 後端測試使用真實 Word 輸出形狀的 DOCX 夾具；若夾具與 Word 行為有差異須在夾具旁註明。
- [x] 前端測試覆蓋標題欄顯示、空標題、同 Tag 多標題三種情況。

## Comments

2026-11-04：

- 第 1 項：後端 `test_row_carries_content_control_title`、`test_title_never_participates_in_mapping`、`test_exact_tag_match_without_trim_or_case_folding`。
- 第 2 至 3 項：後端 `test_row_title_is_blank_when_control_has_no_title`、`test_whitespace_only_title_counts_as_blank`、`test_row_lists_distinct_non_blank_titles_for_one_tag`；前端 `DeclarationTemplateTab.test.tsx` 的 `it("同 Tag 多標題全部列出，沒有標題時標題欄留空")`、`it("載入已儲存路徑後自動掃描並顯示逐欄結果")`。
- 第 4 項：後端 `test_missing_row_title_is_blank`。
- 第 5 項：後端 `test_unsupported_control_types_are_ignored`、`test_textbox_and_header_controls_are_outside_contract`、`test_nested_controls_are_structural_errors`。
- 第 6 項：後端 `test_word_style_placeholder_flag_in_sdtpr_is_empty` 以真實 Word 輸出形狀驗證標題屬性位置，並在測試旁註明手工夾具與 Word 行為的差異點；其餘掃描測試沿用同系列真實形狀 DOCX 夾具。
- 第 7 項：前端 `it("同 Tag 多標題全部列出，沒有標題時標題欄留空")` 覆蓋三種情況；未把自動測試當成人工驗收證據。
