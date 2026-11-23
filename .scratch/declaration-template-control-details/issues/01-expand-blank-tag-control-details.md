# 01 — 展開查看空白 Tag 的個別控制項

**Status:** resolved

**What to build:** 在自我宣告表範本掃描主要清單中，讓維護者展開空白 Tag 錯誤列，逐一查看每個實際控制項的標題與附近可見文字，以便在 Word 中定位每一個漏填 Tag 的控制項。

**Blocked by:** None (can start immediately).

- [x] 空白 Tag 主要清單列可展開，展開內容依文件順序列出每個實際控制項。
- [x] 每個控制項分別顯示存在的標題與附近可見文字；缺少任一資料時省略該欄，不顯示「找不到」、「無」或其他替代文字。
- [x] 收合列仍保留目前的錯誤原因、控制項總數與摘要，不恢復表格下方的重複問題清單。
- [x] 空白 Tag 仍為阻擋確認標準的錯誤；展開功能不得改變掃描、確認或 XML 同步規則。
- [x] 前端直接使用掃描 API 已提供的 `issue.controls`，不新增重複的後端資料形狀或相容層。
- [x] 所有新增介面文字來自繁中語系資源，操作失敗時在目前工作區內顯示錯誤。
- [x] 前端逐檔測試涵蓋多個控制項、缺少標題、缺少附近文字、展開順序，以及不出現替代文字。
- [x] Playwright 使用工作複本驗證至少兩個空白 Tag 控制項皆可從展開內容定位，不直接改寫共用 DOCX 夾具。

## Comments

2026-11-04：

- 由 `.scratch/tracker-and-doc-reconciliation/issues/01-reconcile-resolved-tickets-and-docs.md` 稽核發現。
- `GLOSSARY.md` 要求維護者可展開查看每個實際控制項；現行前端只彙總標題並顯示第一筆非空附近文字，掃描 API 則已保留完整 `controls` 資料。

2026-11-05（實作完成）：

- 修改內容：`frontend/src/pages/DeclarationTemplateTab.tsx` 新增 `ScanTableRow.blankControls`（透傳掃描 `issue.controls`，`flatMap` 保留 API 文件順序不排序），Table 加 `expandable`（`rowExpandable` 僅空白列且有控制項時可展開，`expandedRowRender` 逐項顯示存在的標題與附近文字，缺值省略，兩欄皆缺時僅留具名空列不崩潰）；`frontend/src/i18n/zh-TW.ts` 新增 `blankControlList`（個別控制項）、`blankControlItem`（控制項 {{index}}），其餘沿用 `issueBlankTitle`/`issueBlankNearby`；新增夾具 `frontend/e2e/fixtures/blank-controls-template.docx`（已知 1 個＋空白 2 個，showingPlcHdr 差異已註明）；新增 E2E `frontend/e2e/declaration-template-blank-controls.spec.ts`（工作複本流程）。
- 測試名稱與結果：
  - `DeclarationTemplateTab.test.tsx` 逐檔 23/23 通過，含新增「空白 Tag 列可展開並依 API 順序顯示兩個控制項」、「空白 Tag 缺值時省略欄位且不顯示替代文字」、「空白 Tag 收合列保留摘要且正常列無展開」。
  - E2E `declaration-template-blank-controls.spec.ts` 1/1 通過；`declaration-template-titles.spec.ts` 1/1 通過（無回歸）。
  - `pnpm --filter uavshield-frontend typecheck` 通過；`eslint` 通過；`git diff --check` 通過；Prettier check 僅既有 CRLF 基線警告（未修改檔案亦同），新增區塊已對齊專案風格，未執行全檔格式化。
- code-review（固定點 4a899d8，排除使用者 Word 檔）：Standards 無 hard 違反，兩項 judgement call（trim 判空重複可抽 helper、blankControls 匿名型別可立名）評估為可接受不改，避免多餘抽象；Spec 14 項全對應、無 scope creep、無疑似錯誤（兩欄皆缺的具名空列可接受）。無 actionable findings，未改碼。
