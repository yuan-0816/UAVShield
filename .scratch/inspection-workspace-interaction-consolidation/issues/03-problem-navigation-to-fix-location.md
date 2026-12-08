# 03: 檢測作業問題導向修正位置

**What to build:** 讓檢測人員點擊檢測作業問題後，直接前往畫布、欄位頁籤或其他頁籤中的實際修正位置，不必自行判斷問題屬於哪個區域。

**Blocked by:** 01 右側「欄位」頁籤、02 統一檢測作業問題清單

**Status:** resolved

- [x] 節點、連線與圖組問題沿用既有畫布定位，定位後關閉 Popover，且目前畫布視角只依既有定位規則變化。
- [x] 欄位問題會切換至「欄位」頁籤，將對應欄位捲入可見範圍並把焦點移到可修正控制。
- [x] 工具問題會切換至「其他」頁籤，將工具區段捲入可見範圍並聚焦相關控制。
- [x] 工作層級與情境層級判定問題會切換至「其他」頁籤，將判定區段捲入可見範圍並聚焦相關控制。
- [x] 期間問題會切換至「其他」頁籤，將期間區段捲入可見範圍並聚焦相關控制。
- [x] 沒有可修正目標的問題仍能閱讀，不會因缺少目標而拋出錯誤或切換到錯誤區域。
- [x] 導向使用穩定的區段與控制語意，不以使用者可見文字或偶然 DOM 順序推測目標。
- [x] 使用正式瀏覽器流程分別驗證畫布、欄位、工具、判定與期間導向，以及 Popover 關閉、捲動與鍵盤焦點結果。
- [x] 新增或改寫的斷言在修正前已看見預期紅燈並記錄證據，受影響測試逐檔通過。

## Comments

- 實作 `6f0e6c7`、導向測試 `a7b14df`、情境畫布定位修正 `2caeda9`、期間輸入聚焦 `5e3ddca`；合併 `04925a0`。後續 code review 修正 `3103e4b`、`9799329`。
- 紅燈：`workProblemTarget`／`fieldNavigationScope` 尚未存在（9 failed）；欄位列不是可按項目；判定與期間焦點停在 Popover 按鈕；情境框被排除於畫布定位；`period_invalid` 未聚焦日期輸入。
- 綠燈：mapping 18、content 3、Completion 15、Tab 16、Fields 17、Period 4、Flow 8、Toolbar 21、SidePanel 8；E2E `project-inspection-work-problem-navigation.spec.ts` 3 passed、`project-inspection-work-problems.spec.ts` 1 passed、tracer 欄位案例 1 passed。
- Code review 後改為：找不到欄位或區段控制時不切頁籤、不關 Popover；成功聚焦後清除待導向請求，不以 250ms 計時器補焦點。
- 完整證據：`C:\Users\user\AppData\Local\Temp\opencode\spec-notes\inspection-workspace\handoff-03.md`、`handoff-06.md`。
