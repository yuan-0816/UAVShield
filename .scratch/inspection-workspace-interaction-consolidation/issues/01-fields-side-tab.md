# 01: 右側「欄位」頁籤

**What to build:** 讓檢測人員直接從右側工作區的第三個「欄位」頁籤管理目前作業的測項共用欄位與情境專用欄位，不必再從頁首「更多」開啟另一層覆蓋面板。

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] 右側頁籤依序顯示「素材／其他／欄位」，並具有正確的 tablist、tab、tabpanel、選取及鍵盤語意。
- [x] 「欄位」頁籤直接呈現目前作業的測項共用欄位與情境專用欄位，且兩種作用域仍清楚分組。
- [x] 頁首「更多」不再顯示「管理欄位」，欄位管理不再使用外層 modal dialog、關閉按鈕或關閉後焦點還原。
- [x] 新增、改名與刪除欄位的既有確認 Modal、鎖定規則、錯誤處理及欄位值編輯維持可用。
- [x] 切換測項或檢測對象後仍停留在「欄位」頁籤，但內容改為新作業資料，不殘留上一個作業的草稿或對話狀態。
- [x] 每次進入「欄位」頁籤都重新取得最新欄位引用狀態。
- [x] 「素材／其他／欄位」共用同一個 240 至 560px 面板寬度、預設值、重設操作及持久化結果。
- [x] 使用正式瀏覽器流程驗證入口、頁籤切換、作業切換、欄位內容與確認 Modal；相關既有元件測試改寫後逐檔通過。
- [x] 所有新增或修改的可見文字、提示及無障礙名稱皆由 i18n 提供，新增或改寫的斷言在修正前已看見預期紅燈並記錄證據。

## Comments

- 實作 `cae8971`、契約測試 `47aa1d2`、Modal 與作業切換測試 `b49b9ba`、tracer 入口 `37e7812`；合併 `b469a8e`、`78e44bf`。
- 紅燈：`ProjectInspectionWorkFields.test.tsx` 找不到 role=tab「欄位」（9 failed／47）；右側頁籤只有 2 個而 E2E 期望 3 個；舊 tracer 等待已移除的「作業更多操作」而 timeout。
- 綠燈：Fields 17、SidePanel 8、Tab 16、TabNavigation 11、Copy 5；E2E `project-inspection-work-fields.spec.ts` 2 passed、layout 3 passed、tracer 欄位案例 1 passed。
- 完整證據：`C:\Users\user\AppData\Local\Temp\opencode\spec-notes\inspection-workspace\handoff-01.md`。
