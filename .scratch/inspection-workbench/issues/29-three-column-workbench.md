# 29 — 建立三欄工作台骨架與測項導覽清單

**What to build:** 依偏離報告 `.scratch/inspection-workbench/ui-review-vs-prototype.md` 偏離 1、2、3、4、7 與票 C 規格，把檢測作業頁從「直向堆疊」改回已驗證的 A 方案三欄工作台：

1. **三欄 grid**：左「測項導覽欄」｜中央「畫布（可伸縮主體）」｜右「素材與作業面板」（右欄的完整內容由票 30 做，本票先立骨架與佔位）。GLOSSARY.md:38-40、`InspectionWorkbenchPrototype.css:447-452` 為參考；現況是 `styles.css:548-557` 兩欄 + `ProjectInspectionWorkTab.tsx:360-441` 直向堆疊。
2. **測項導覽清單**：依章節分組、有層級與對象狀態標籤（UAV/GCS/進行中等三態），取代現在三個相連 span 的裸文字（`ProjectInspectionWorkTab.tsx:388-398`，即截圖「6.2.1 身分鑑別6.2.1GCS 進行中」）。規則依 spec「工作區與導覽」：依陣列順序、不重排、首次只展開所在章節（US9-12）。
3. **畫布改可伸縮主體**：移除 `styles.css:723-728` 寫死的 480px 高度，畫布隨視窗伸縮。
4. 專案主導覽預設收合、測項導覽展開的既有行為（票 02）保留。

**驗收標準:**

- [x] 檢測作業頁呈現三欄：測項導覽｜畫布｜右欄面板
- [x] 測項列顯示章節層級與對象狀態標籤，不再是重複編號的裸文字
- [x] 畫布為可伸縮主體，無固定 480px 限制
- [x] 章節分組、首次只展開所在章節等導覽規則符合 spec
- [x] 受影響 Vitest 逐檔通過、`pnpm typecheck` 通過

**Blocked by:** 27 — 修復畫布視覺缺陷（畫布尺寸模型需先改為實際量測）

**Status:** resolved

## Answer

- **三欄骨架**：`ProjectInspectionWorkTab` 外層改為 `.inspection-workbench` grid（`ProjectInspectionWorkTab.tsx`）：測項導覽 `nav`｜作業主體 `div`｜右欄 `aside` 佔位（i18n `inspectionWork.sidePanelLabel`／`sidePanelHint`，票 30 補右欄內容）。欄寬參考 Prototype A（184px／1fr／330px），1100px 以下右欄移到下方、720px 以下退化為單欄，避免三欄最小寬度把畫布與工具列擠出視野。
- **測項列**：改為編號 `__id`、名稱 `__name`、狀態區 `__statuses` 分段結構，狀態標籤依三態上色（`__status--in_progress`／`--completed`）；整列以 `aria-label`（編號、名稱、各對象狀態）提供可及名稱，狀態文字仍屬整列點擊（US13、CONTEXT:46）。章節分組、陣列順序、首次只展開所在章節與票 02 專案主導覽收合行為皆維持原狀。
- **畫布**：`.inspection-work-canvas__flow` 由固定 `height: 480px` 改為 `height: clamp(440px, calc(100vh - 320px), 960px)`，高度隨視窗伸縮。
- **附帶修正**：三欄使畫布變窄後，fitView 的內容會壓到左下角圖例浮層，e2e 點擊被攔截；圖例純供顯示，改為 `pointer-events: none`（與既有 `.inspection-work-canvas__hint` 一致）。
- **測試**：`ProjectInspectionWorkTabNavigation.test.tsx` 新增三欄結構（landmark 順序）與測項列分段、可及名稱斷言；`styles.test.ts` 新增三欄格線與畫布高度合約（對修改前的 CSS 會紅：缺選擇器、`480px` 不含 clamp）。逐檔通過：TabNavigation 8、Tab 15、styles 4、Canvas 18、CanvasToolbar 12、TextInput 6、Mode 6、Copy 5、Completion 4、Decision 6、Fields 11、Figures 6、FlowProblems 6、ImageEditor 8、Judgment 4、Period 4（首輪 2 failed、其後三輪全綠，屬已知負載浮動）、ScenarioLifecycle 7、WorkspaceNavigation 7、WorkspacePage 12；`pnpm typecheck` 與 `eslint` 通過。E2E 未跑全套，單檔驗證 formal-inspection-tracer 2/2、external-batch-upload 1/1、unsaved-navigation-guard 2/2 通過；全程未調整任何 e2e selector。
- **整合**：`integration/inspection-workbench`（0cc1244）與本分支基準相同，merge 結果 already up to date，無衝突。

## Addendum — code review 2 修正（第 2 項）

- **測項列編號不再出現兩次**：規範資料的測項名稱自帶編號（moda 規範的「6.2.1 身分鑑別」同型），而列上另有 `__id` span 與 `aria-label` 開頭的編號，直接使用 `item.name` 會呈現「6.2.1 身分鑑別6.2.1」。新增 `stripLeadingTestId`：顯示名稱去掉前導 `"<test_item_id> "`（名稱恰等於編號時退為空字串），`rowLabel` 組裝時過濾空段；章節標題的 `"<chapter_id> <name>"` 維持原狀。
- **測試**：`ProjectInspectionWorkTabNavigation.test.tsx` 新增 fixture `6.1.3 6.1.3 身分鑑別` 與案例：`within(row)` 的編號 span 存在、`queryByText("6.1.3 身分鑑別")` 為空、可及名稱為「6.1.3 身分鑑別 UAV 未開始」、`textContent` 中 `6.1.3` 只出現一次；修正前為紅，修正後連同既有 9 例全綠。

## Addendum — 2026-11-24 視覺規格覆蓋

- 本票記錄的是先前實作結果。其「專案主導覽保留」以及 1100px 以下把右欄移到畫布下方、720px 以下退為單欄的布局決策，已由 `spec.md` 與票 35 覆蓋。
- 新規格不渲染左側專案主導覽；窄畫面改用畫布內覆蓋面板，測項導覽與素材工具區不得移到畫布下方。
