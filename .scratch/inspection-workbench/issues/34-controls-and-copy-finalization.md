# 34 — 控件與文案收尾

**What to build:** 依偏離報告 `.scratch/inspection-workbench/ui-review-vs-prototype.md` 偏離 14、15 與票 H 規格：

1. 測項畫面的檢測方式切換改為明確的**二態滑桿**，兩端完整顯示「UAV 與 GCS 分開檢測」與「UAV＋GCS 共同檢測」，取代現在的 Segmented（GLOSSARY.md:126、spec「工作區與導覽」滑桿條款、US18）。
2. 測項列狀態標籤視覺（三態清晰、非僅文字），配合票 29 的清單結構。
3. 測項導覽首次進入只展開所在章節（US11）等導覽細節確認與修正。

**驗收標準:**

- [x] 雙對象測項顯示二態滑桿，兩端為完整方式名稱（非開關語意）
- [x] 單一對象測項不顯示滑桿（US14/17）
- [x] 測項列狀態以標籤視覺呈現三態
- [x] 首次進入只展開所在章節
- [x] 受影響 Vitest 逐檔通過、`pnpm typecheck` 通過、i18n 全繁體中文

**Blocked by:** 29 — 建立三欄工作台骨架與測項導覽清單

**Status:** resolved

## Answer

- **二態滑桿（偏離 14、US18）**：`ProjectInspectionWorkTab.tsx` 的 `ModeSwitcher` 以 `role="radiogroup"`（`aria-label` 為既有 i18n `inspectionWork.mode.label`）加兩端完整名稱的 radio 取代 AntD Segmented，外層 `.inspection-mode-slider` 用滑動拇指（`:has(...[value="joint"]:checked)` 平移）表現二態；沒有任何 `role="switch"` 或開關語意。顯示條件維持 `item.targets.length > 1`（與後端 `service.py` 的 `len(item.targets) < 2` 判定一致），單一對象測項不出現滑桿（US14/17）。
- **切換行為完全保留**：確認視窗列出將停用／將啟用作業、完成作業需二次確認、失敗留在視窗內、首次切換建立空白作業等 Mode 測試全數不變；`switchInspectionMode` 後端流程未動。
- **測項列三態標籤**：在票 29 的 `__id`／`__name`／`__statuses` 結構上，`.inspection-test-item__status--not_started`／`--in_progress`／`--completed` 三態各有獨立背景、邊框與文字色；RTL 斷言各狀態帶對應類別，`styles.test.ts` 加三態底色相異＋邊框的合約測試，防止退回單一圓點或裸文字。
- **首次進入展開規則（US11、GLOSSARY.md:42）**：`selectItem` 在首次進入測項（`selection` 為 null）時把 `expandedChapters` 設為只含所在章節，其他章節收合；後續切換測項只補展開所在章節，不重設使用者自行展開的章節。原有「章節預設收合」「切換不重設」測試持續通過。
- **測試**：受影響檔逐檔執行全綠 —— ProjectInspectionWorkMode 6、ProjectInspectionWorkTabNavigation 9、ProjectInspectionWorkTab 15、styles 6、ProjectInspectionWorkCopy 5、ProjectInspectionWorkPeriod 4、ProjectInspectionWorkImageEditor 8，另有 Canvas／CanvasToolbar／Completion／Decision／Fields／Figures／FlowProblems／Judgment／ScenarioLifecycle／TextInput 同批通過；整批平行跑曾出現已知 5 秒逾時 flake（並波及下一測試），逐檔複驗皆綠。`pnpm typecheck`（pyright＋tsc）通過、`eslint` 通過；`format:check` 在本 worktree 因 `core.autocrlf=true` 導致全倉庫檔案皆 CRLF 而全數不通過，屬既有環境問題，未以重排整檔處理。
- **E2E**：僅調整 `formal-inspection-tracer.spec.ts` 的 `segmentedOption` 為 `modeOption`（改點 `.inspection-mode-slider__option` 標籤），原因是控件刻意由 Segmented 換成滑桿、原選擇器已不存在；未跑全量 e2e，單檔執行 2/2 通過（含切換共同作業流程）。i18n 未新增任何非繁體字串（沿用既有 `inspectionWork.mode.*`）。
- **整合**：`git merge integration/inspection-workbench`（tip 71c275b，含票 32）無衝突，合併後重跑受影響測試與 `pnpm typecheck` 皆通過。

## Addendum — 2026-11-24 視覺規格覆蓋

- 二態滑桿、測項狀態標籤及章節展開規則維持有效；它們在正式畫面的位置、外層間距與色彩須依已驗收 Prototype A 及票 35 一對一調整。
