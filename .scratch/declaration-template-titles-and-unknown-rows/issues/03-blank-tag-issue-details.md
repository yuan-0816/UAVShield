# 03: 空白 Tag 在問題區顯示附近文字與標題

**What to build:** 維護者看到「空白 Tag、控制項 2 個」時，可以直接在問題項目看到每個控制項附近的可見文字與它的標題，回到 Word 就能馬上找到那兩個漏填 Tag 的控制項。

**Blocked by:** 01 掃描讀取內容控制項標題並顯示於主表格.

**Status:** resolved

- [x] 空白 Tag 的問題項目帶有每個實際控制項的補充資訊，至少包含附近可見文字與標題。
- [x] 問題區顯示附近可見文字與標題；擷取不到附近可見文字時直接省略該部分，不顯示「找不到」之類提示。
- [x] 標題多個時全部列出；全部為空時不顯示標題區塊。
- [x] 空白 Tag 仍不產生主表格列，仍為阻擋確認的錯誤。
- [x] 問題項目的資料形狀改動不影響其他問題種類的既有顯示。
- [x] 後端測試覆蓋空白 Tag 帶出附近文字與標題、無附近文字時省略；前端測試覆蓋兩者顯示。

## Comments

2026-11-04：

- 第 1 至 3 項、第 5 至 6 項：後端 `test_blank_tag_issue_carries_nearby_text_and_titles`、`test_blank_tag_issue_keeps_empty_nearby_and_title_as_missing`、`test_other_issue_kinds_carry_no_blank_controls`；掃描 API 已保存每個控制項的標題與附近文字，此為當時已完成的歷史行為，保留 `[x]`。
- 第 4 項：後端 `test_blank_tag_produces_no_main_table_row` 證明掃描 API 仍不產生原始列；顯示層「問題區」與「不進主表格」已被後續決策取代，見下。
- 現行收合列只顯示全部標題與第一筆非空附近文字，逐一展開定位的缺口未完成，另列於 `.scratch/declaration-template-control-details/issues/01-expand-blank-tag-control-details.md`，不在本票描述為已完成。

2026-11-04（後續取代）：

- 原本空白 Tag 留在問題區、不進主表格的行為，已由 `.scratch/editor-ux-and-template-status/issues/02-scan-status-reasons-and-filter.md` 取代。
- 現行行為是空白 Tag 進入主要清單並維持為阻擋確認的錯誤，不另設表格下方的重複問題區。
- 現行逐一展開每個控制項仍未完成，由 `.scratch/declaration-template-control-details/issues/01-expand-blank-tag-control-details.md` 追蹤。

2026-11-04（第二次 code-review 補證）：

- 原始前端測試檔案為 `frontend/src/components/ScanIssueItem.test.tsx`，由 commit `92d25c1`（空白 Tag 問題帶附近文字與標題，票券 03）新增，`describe("ScanIssueItem 空白 Tag 補充資訊")` 下含 `it("顯示每個控制項的附近文字與標題")`、`it("缺漏時省略該部分且全空標題不顯示標題區塊")`、`it("其他問題種類不受影響")`。
- 該測試檔至今仍存在；`ScanIssueItem` 現由 `frontend/src/pages/ProjectWorkspaceDeclaration.tsx:383`（客戶自我宣告表匯入預覽）使用，`DeclarationTemplateTab` 已不再匯入（editor-ux 移除了表格下方 `<ul>` 問題明細）。原始「問題區」模板頁顯示層已被移除，上述測試現覆蓋客戶匯入預覽路徑，不再證明模板頁問題區。
- 現行主要清單空白 Tag 列的前端測試為 `frontend/src/pages/DeclarationTemplateTab.test.tsx` 的 `it("狀態欄顯示原因並補齊空白、歷史、停用與非文字欄位 Tag 列")`：以 `blank_tag` issue（含兩個 controls）驗證收合列顯示「未定」、數量 `2`、標題彙總與第一筆附近文字、以及「錯誤：空白 Tag，控制項 2 個」，並斷言掃描結果區無 `<list>`（無重複問題明細）。
- 原始「問題區逐項顯示每個控制項」與現行「主要清單收合列」分開描述；逐一展開每個控制項仍未完成，由 `.scratch/declaration-template-control-details/issues/01-expand-blank-tag-control-details.md` 追蹤，不在本票描述為已完成。
