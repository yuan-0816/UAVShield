# 以資料路由阻斷器統一未儲存離開提醒

原本各編輯頁只在 `beforeunload` 掛警告，這只能攔截重新載入與關閉分頁；使用者點頁內連結回首頁、切換到其他工作區或按瀏覽器上一頁時，React Router 直接換頁，未儲存內容無聲消失。每一頁各自攔截連結也不可靠，因為導覽來源分散在頁首、首頁入口與各工作區，很容易漏掉。

因此把前端路由從 `BrowserRouter` 改為 `createBrowserRouter` 加 `RouterProvider`，讓所有頁面共用同一個資料路由。新增 `UnsavedChangesProvider` 收集各編輯頁註冊的 dirty 狀態與可選的 discard 回呼；`NavigationGuard` 以 `useBlocker` 攔截所有頁內導覽，顯示同一個 Modal，確認離開時先執行 discard 回呼，成功後才放行。`beforeunload` 仍由同一個 hook 掛上，涵蓋重新載入與關閉分頁。

這個決策把「離開提醒」從各頁各自實作提升為路由層的共同能力；代價是測試 harness 也要改用 `createMemoryRouter`，但換來的是所有現在與未來的編輯頁只要註冊 dirty 狀態就自動受到保護。同一頁面內的頁籤切換不算離開，不觸發提醒。
