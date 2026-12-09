# 02: 統一檢測作業問題清單

**What to build:** 讓檢測人員在畫布工具列的單一 Popover 掌握所有檢測作業問題，包括可即時識別的流程結構問題與最近一次完成檢測回傳的其他缺漏，不必到畫布與右欄多處搜尋。

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] 工具列按鈕顯示「作業問題 N」，Popover、可存取對話名稱及完整說明使用「檢測作業問題」。
- [x] 清單同時包含目前即時流程問題與最近一次完成檢測的其他缺漏，並以穩定問題身分排除前後端重複項目。
- [x] Badge 顯示去重後總數並保留零值狀態；即時問題更新不自動展開，完成檢測因完整性問題失敗時自動展開。
- [x] 原有畫布節點、連線、欄位引用與圖組問題定位仍可使用，點擊定位後 Popover 關閉。
- [x] 任一變更成功保存後清除上次完成檢測缺漏，但即時流程問題持續重新計算；再次完成檢測時以新結果取代舊結果。
- [x] 判斷答案保存成功、revision conflict 後重新取得資料及其他成功保存路徑採用一致的過期缺漏清除規則。
- [x] 網路、伺服器、revision conflict、儲存失敗與一般輸入格式錯誤不加入檢測作業問題清單，並沿用各自的就地錯誤呈現。
- [x] 畫布下方、工具、判定與期間區塊不再重複顯示完整的完成檢測缺漏；必要的即時控制提示仍可保留。
- [x] Popover 保留點擊、Enter、Esc、再次點擊及點擊外部的既有開關行為、最大高度限制與 ARIA 展開狀態。
- [x] 使用正式瀏覽器流程驗證即時問題、完成缺漏、去重計數、自動展開、保存後清除、再次完成與錯誤邊界；相關既有元件測試改寫後逐檔通過。
- [x] 所有新增或修改的可見文字、提示、空狀態及無障礙名稱皆由 i18n 提供，新增或改寫的斷言在修正前已看見預期紅燈並記錄證據。

## Comments

- 實作 `226b081`、tracer 與整合調整 `1479856`；合併 `9abe42e`。後續 code review 修正 `3103e4b`。
- 紅燈：新 `inspectionWorkProblems` 模組不存在；舊畫面只有「流程問題 N」，找不到「作業問題 1」；完成失敗未自動展開時 `aria-expanded=false`；保存後缺漏未清除的計數斷言失敗。
- 綠燈：unit（problems 9、flow 8、completion 8、toolbar 21、side panel 8 等）逐檔通過；E2E `project-inspection-work-problems.spec.ts`、layout 3、tracer 15 通過。
- 完整證據：`C:\Users\user\AppData\Local\Temp\opencode\spec-notes\inspection-workspace\handoff-02.md`。
