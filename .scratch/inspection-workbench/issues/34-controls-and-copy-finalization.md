# 34 — 控件與文案收尾

**What to build:** 依偏離報告 `.scratch/inspection-workbench/ui-review-vs-prototype.md` 偏離 14、15 與票 H 規格：

1. 測項畫面的檢測方式切換改為明確的**二態滑桿**，兩端完整顯示「UAV 與 GCS 分開檢測」與「UAV＋GCS 共同檢測」，取代現在的 Segmented（CONTEXT.md:126、spec「工作區與導覽」滑桿條款、US18）。
2. 測項列狀態標籤視覺（三態清晰、非僅文字），配合票 29 的清單結構。
3. 測項導覽首次進入只展開所在章節（US11）等導覽細節確認與修正。

**驗收標準:**

- [ ] 雙對象測項顯示二態滑桿，兩端為完整方式名稱（非開關語意）
- [ ] 單一對象測項不顯示滑桿（US14/17）
- [ ] 測項列狀態以標籤視覺呈現三態
- [ ] 首次進入只展開所在章節
- [ ] 受影響 Vitest 逐檔通過、`pnpm typecheck` 通過、i18n 全繁體中文

**Blocked by:** 29 — 建立三欄工作台骨架與測項導覽清單

**Status:** ready-for-agent
