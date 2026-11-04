# 05: 所有編輯頁補頁內導覽的未儲存離開提醒

**What to build:** 所有編輯頁面在還有未儲存變更時，只要使用者以頁內導覽離開（例如點左上角回首頁、切換到其他工作區、按瀏覽器上一頁），就先跳出同一個提醒；使用者可以繼續編輯，或放棄變更並離開。重新載入與關閉分頁的既有警告保留。

**Blocked by:** None (can start immediately).

**Status:** done (verified 2026-11-04, merged to integration)

- [x] 前端路由從 `BrowserRouter` 改為 `createBrowserRouter` 加 `RouterProvider`，路由表抽成可共用的 `routes` 設定；`App` 改為含頁首與 `<Outlet />` 的版面元件。
- [x] 新增 `UnsavedChangesProvider` 與 `useUnsavedChanges(dirty, discard?)`：每個編輯頁面以 `dirty` 註冊自己的未儲存狀態；可選的 `discard` 回呼負責在離開前清除暫存檔或重設草稿。
- [x] `useUnsavedChanges` 仍負責在 `dirty` 時掛上 `beforeunload`，保留重新載入與關閉分頁的警告。
- [x] 多個頁面元件同時註冊時（例如專案資訊頁與其下的自我宣告表範本頁籤），只要任一為 dirty 就視為需要提醒。
- [x] 新增 `NavigationGuard`，使用 React Router 的 `useBlocker` 攔截頁內路由變更，包括 `<Link>`、`navigate()` 與瀏覽器上一頁。
- [x] 被攔截時顯示同一個 Modal：標題「尚有未儲存的變更」、內容說明離開會遺失未儲存的變更、「繼續編輯」取消導覽並留在原頁、「放棄變更並離開」先依序執行所有 dirty 註冊者的 `discard` 回呼，成功後才放行導覽。
- [x] `discard` 失敗時留在原頁，錯誤訊息顯示在同一個 Modal 內，不可只顯示在會被遮住的頁面。
- [x] 套用到所有編輯頁面：`ProjectCreatePage`、`ProjectInformationPage`（含 `DeclarationTemplateTab` 的路徑草稿）、`ProjectWorkspacePage`、`StandardEditorPage`、`StandardErrataEditor`。
- [x] 同一頁面內切換頁籤（專案資訊／檢測範圍、欄位與分組／自我宣告表範本）不觸發提醒，因為變更仍在記憶體中且沒有離開目前工作區。
- [x] 沒有未儲存變更時不顯示 Modal，也不阻擋導覽。
- [x] 所有新增文案放入 `zh-TW.ts`，不得寫死在元件中。
- [x] 前端測試覆蓋：乾淨狀態不擋、dirty 狀態擋頁內導覽、繼續編輯留在原頁、放棄變更後導覽、discard 失敗顯示 Modal 內錯誤、重新載入仍觸發 `beforeunload`。
- [x] E2E 覆蓋：專案資訊頁與專案工作區修改後點頁內連結，出現未儲存 Modal；繼續編輯留在原頁，放棄變更後離開。
- [x] 以既有 `ProjectInformationPage.test.tsx`、`ProjectWorkspacePage.test.tsx`、`StandardEditorPage.test.tsx`、`App.test.tsx` 與 `project-atomic-save.spec.ts` 為先例，逐檔執行測試。

**完成備註（2026-11-04）：**
- 合併後修正 `useUnsavedChanges` 依賴整個 context 造成的無窮迴圈，改為依賴穩定的 `register`、`unregister`。
