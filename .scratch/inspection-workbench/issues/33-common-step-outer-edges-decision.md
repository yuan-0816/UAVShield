# 33 — 確認共用步驟外層線由系統管理（裁決：系統畫）

**What to build:** 規格衝突已裁決（2026-11-20 使用者）：**以 spec 為準，共用步驟與情境間的外層線由系統依情境順序產生，不保留 Prototype 的手動連線**。本票做三件事：

1. 確認現行實作符合裁決：`canConnect` 與後端結構驗證封鎖「共用步驟 → 情境第一節點」的手動跨情境連線，外層線只由系統產生（spec.md:286、US71）。
2. 補上缺少的測試鎖定此行為（前端 canConnect 單元測試 + 後端驗證測試，若已有則確認涵蓋「手動連外層線被拒絕」案例）。
3. 更新記錄：在本票 `## Answer` 寫明裁決與依據；於 `.scratch/inspection-workbench/ui-review-vs-prototype.md` 票 G 段落補註「已裁決：系統管理為準」（validation handoff 的舊驗證記錄不再適用，不修改 temp 內的 handoff 原檔）。

**驗收標準:**

- [ ] 測試證明手動建立共用步驟→情境外層線會被拒絕
- [ ] 測試證明系統依情境順序產生外層線、情境增刪時正確重算
- [ ] 偏離報告票 G 段落有裁決記錄
- [ ] `pnpm typecheck` 與相關測試通過

**Blocked by:** None — can start immediately.

**Status:** ready-for-agent
