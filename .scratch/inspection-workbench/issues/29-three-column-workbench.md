# 29 — 建立三欄工作台骨架與測項導覽清單

**What to build:** 依偏離報告 `.scratch/inspection-workbench/ui-review-vs-prototype.md` 偏離 1、2、3、4、7 與票 C 規格，把檢測作業頁從「直向堆疊」改回已驗證的 A 方案三欄工作台：

1. **三欄 grid**：左「測項導覽欄」｜中央「畫布（可伸縮主體）」｜右「素材與作業面板」（右欄的完整內容由票 30 做，本票先立骨架與佔位）。CONTEXT.md:38-40、`InspectionWorkbenchPrototype.css:447-452` 為參考；現況是 `styles.css:548-557` 兩欄 + `ProjectInspectionWorkTab.tsx:360-441` 直向堆疊。
2. **測項導覽清單**：依章節分組、有層級與對象狀態標籤（UAV/GCS/進行中等三態），取代現在三個相連 span 的裸文字（`ProjectInspectionWorkTab.tsx:388-398`，即截圖「6.2.1 身分鑑別6.2.1GCS 進行中」）。規則依 spec「工作區與導覽」：依陣列順序、不重排、首次只展開所在章節（US9-12）。
3. **畫布改可伸縮主體**：移除 `styles.css:723-728` 寫死的 480px 高度，畫布隨視窗伸縮。
4. 專案主導覽預設收合、測項導覽展開的既有行為（票 02）保留。

**驗收標準:**

- [ ] 檢測作業頁呈現三欄：測項導覽｜畫布｜右欄面板
- [ ] 測項列顯示章節層級與對象狀態標籤，不再是重複編號的裸文字
- [ ] 畫布為可伸縮主體，無固定 480px 限制
- [ ] 章節分組、首次只展開所在章節等導覽規則符合 spec
- [ ] 受影響 Vitest 逐檔通過、`pnpm typecheck` 通過

**Blocked by:** 27 — 修復畫布視覺缺陷（畫布尺寸模型需先改為實際量測）

**Status:** ready-for-agent
