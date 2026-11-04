# 02: 未知 Tag 進入掃描主表格並顯示未定

**What to build:** 維護者在還沒建立對應專案資訊欄位時，掃描到的未知 Tag 會像其他列一樣出現在主表格，欄位名稱顯示未定，可以核對型別、數量、同步狀態與附近文字，但仍然阻擋確認標準。

**Blocked by:** 01 掃描讀取內容控制項標題並顯示於主表格.

**Status:** resolved

- [x] 未知 Tag 除了原有問題項目外，另產生一列主表格資料，欄位名稱固定顯示「未定」，以繁中語系資源提供。
- [x] 該列顯示 Tag、控制項型別、預期數量、實際數量、XML 同步狀態、文字狀態與附近文字，其中預期數量為零。
- [x] 未知 Tag 列狀態一律為錯誤，確認標準仍被阻擋；行為與現有問題清單一致，不因進入表格而放寬。
- [x] 未知 Tag 的重複控制項仍依現行重複 Tag 規則處理，但因為沒有欄位歸屬，不提供建立或更新 XML 同步的動作。
- [x] 空白 Tag 不產生主表格列。
- [x] 後端測試覆蓋未知 Tag 產生列、欄位名稱為未定、狀態為錯誤、仍擋確認；前端測試覆蓋未定列顯示與無法操作同步。

## Comments

2026-11-04：

- 第 1 至 4 項、第 6 項：後端 `test_unknown_tag_produces_main_table_row_with_undecided_name`、`test_unknown_tag_reports_date_control_type_for_candidates`、`test_repeated_unknown_tag_reports_count`、`test_unknown_duplicate_tag_keeps_repeat_rule_but_stays_error`；前端 `DeclarationTemplateTab.test.tsx` 的 `it("未知 Tag 列顯示未定且阻擋確認")`、`it("未知重複 Tag 在編輯模式不提供同步動作")`。
- 第 5 項：後端 `test_blank_tag_produces_no_main_table_row`、`test_scan_api_reports_blank_tag_controls_without_main_rows` 證明掃描 API 仍不產生空白 Tag 原始列；此為當時已完成的歷史行為，保留 `[x]`。
- 上述第 1 至 4 項、第 6 項的未知 Tag 主表格行為現行仍有效；第 5 項的顯示層已被後續決策取代，見下。

2026-11-04（後續取代）：

- 第 1 項「除了原有問題項目外」中的獨立問題項目顯示層已被移除；該子句所指的舊問題區不復存在。第 3 項「與現有問題清單一致」中的獨立問題清單同樣已被移除。
- 仍有效的是未知 Tag 進入主要清單、欄位名稱顯示「未定」、維持錯誤並阻擋確認，以及重複未知 Tag 依重複規則處理但不提供同步動作。
- 原本空白 Tag 留在問題區、不進主表格的顯示行為，已由 `.scratch/editor-ux-and-template-status/issues/02-scan-status-reasons-and-filter.md` 取代。
- 現行行為是空白 Tag 進入主要清單：後端仍不產生原始列，前端依 `blank_tag` 問題補成主要清單錯誤列。
- 現行逐一展開每個控制項仍未完成，由 `.scratch/declaration-template-control-details/issues/01-expand-blank-tag-control-details.md` 追蹤，不在本票描述為已完成。
