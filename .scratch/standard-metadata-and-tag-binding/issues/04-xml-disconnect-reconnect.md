# 04 — XML 斷開與重連

**What to build:** 讓重複 Tag 在同步欄位旁斷開或重連，Tag 保留但各寫各的。

**Blocked by:** 02 — 日期綁定與型別相符檢查.

**Status:** resolved

- [x] 後端新增逐 Tag 斷開操作，只移除該 Tag 全部控制項的資料綁定並保留 Tag 與文字，不刪控制項，不動未知 Tag 與非系統 XML，僅系統擁有結構可改，重複執行冪等，失敗不留半成品。
- [x] 主要清單該 Tag 的 XML 同步欄位旁提供斷開或重連，僅重複 Tag 顯示，單個不顯示，限編輯模式操作，斷完重掃確認。
- [x] 斷開後該 Tag 視為未同步，掃描列錯誤並阻擋確認，確認前須重連或改 Tag；匯入同 Tag 多值視為衝突需選一，空白忽略。
- [x] 未知套件部件、未知控制項、未管理 Custom XML 原樣保留，衝突值停止同步不代選。

## Comments

2026-11-02：已在整合分支完成（subagent 實作、人工驗收）。新增 `POST /api/declaration-template/sync-disconnect`，僅移除系統 `storeItemID` 綁定；斷開後既有 `count_mismatch` 阻擋確認，重連走既有全域 sync-apply。後端全測、ruff、format、pyright 全過；前端 DeclarationTemplateTab 13 測、tsc、eslint 通過（ProjectInformationPage 偶發超時為機器負載浮動，隔離重跑 11/11 通過）。
