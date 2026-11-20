# 28 — 修復節點文字輸入體驗（本地輸入、注音組字防護、存檔不停用）

**What to build:** 依偏離報告 `.scratch/inspection-workbench/ui-review-vs-prototype.md` 第二節根因二與票 B 規格，修復操作節點與判斷節點的文字編輯體驗。三個疊加根因：

1. **每鍵重繪**：`ProjectInspectionWorkTab.tsx:1541-1556` 每個字元都走 `editNodeText → setStructure`，整張畫布每鍵重繪。改為節點本地狀態編輯、失焦（或組字結束後的離散時機）才提交到結構快照，走既有自動儲存排程。
2. **存檔期間 `disabled`**：`commandsBlocked = phase !== "saved"`（`ProjectInspectionWorkTab.tsx:963`）→ `disabled`（`InspectionWorkCanvas.tsx:1845、551`），失焦存檔期間點回文字框打不出字。存檔期間不得停用「編輯中」的文字控制項。
3. **無注音組字防護**：全專案 grep 不到任何 `onCompositionStart/End`，且 `onSelect → trackCursor` 在組字期間持續讀 `selectionStart`（`InspectionWorkCanvas.tsx:557、347-359`）。補組字事件防護：組字期間不中斷輸入、不重設游標、不觸發提交。

**驗收標準:**

- [ ] 注音中文連續輸入不卡頓、不中斷、游標不跳（模擬 composition 事件的測試）
- [ ] 打字過程不會每鍵重繪整張畫布（本地狀態 + 失焦提交）
- [ ] 自動儲存進行中，正在編輯的文字框仍可繼續輸入
- [ ] 失焦後仍依統一自動儲存協調器保存，四種儲存狀態顯示不變
- [ ] 受影響 Vitest 逐檔通過、`pnpm typecheck` 通過

**Blocked by:** None — can start immediately.

**Status:** ready-for-agent
