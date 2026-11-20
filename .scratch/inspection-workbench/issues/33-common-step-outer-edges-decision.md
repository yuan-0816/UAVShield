# 33 — 確認共用步驟外層線由系統管理（裁決：系統畫）

**What to build:** 規格衝突已裁決（2026-11-20 使用者）：**以 spec 為準，共用步驟與情境間的外層線由系統依情境順序產生，不保留 Prototype 的手動連線**。本票做三件事：

1. 確認現行實作符合裁決：`canConnect` 與後端結構驗證封鎖「共用步驟 → 情境第一節點」的手動跨情境連線，外層線只由系統產生（spec.md:286、US71）。
2. 補上缺少的測試鎖定此行為（前端 canConnect 單元測試 + 後端驗證測試，若已有則確認涵蓋「手動連外層線被拒絕」案例）。
3. 更新記錄：在本票 `## Answer` 寫明裁決與依據；於 `.scratch/inspection-workbench/ui-review-vs-prototype.md` 票 G 段落補註「已裁決：系統管理為準」（validation handoff 的舊驗證記錄不再適用，不修改 temp 內的 handoff 原檔）。

**驗收標準:**

- [x] 測試證明手動建立共用步驟→情境外層線會被拒絕
- [x] 測試證明系統依情境順序產生外層線、情境增刪時正確重算
- [x] 偏離報告票 G 段落有裁決記錄
- [x] `pnpm typecheck` 與相關測試通過

**Blocked by:** None — can start immediately.

**Status:** resolved

## Answer

**裁決（2026-11-20 使用者）：以 spec 為準。** 共用步驟與情境間的外層線由系統依情境順序產生，不保留 Prototype 的手動連線能力。依據 `spec.md:286`（起始點、情境框及最終作業結果是系統元素；共用步驟與情境間的外層線由系統依目前情境順序產生，不能由使用者刪除或改接）。

**驗證結果：現行實作已符合裁決，未修改任何產品行為。**

1. 前端拒絕手動外層線：`frontend/src/pages/inspectionConnections.ts` 的 `canConnect` 要求來源與目標都必須是同一情境內存在的節點。共用步驟不屬於任何情境、情境框識別碼也不是情境內節點，兩者皆直接回傳 `false`。`InspectionWorkCanvas.tsx` 的 `isValidConnection` 與 `handleReconnect` 都走這條檢查，`handleConnect` 另外以 `scenarioOfNode` 攔下非情境節點來源。外層線本身由 `buildCanvasEdges` 產生且標記 `deletable: false`。
2. 後端拒絕手動外層線：`backend/src/uavshield/inspection_work/service.py` 的 `_validate_connections` 對每個端點查 `node_by_id`，來源或目標不在情境節點清單即回傳 `connectionEndpointInvalid`（422），驗證在 `_apply_structure_change` 內執行，連線命令與整份儲存都會經過。
3. 系統外層線依情境順序重算：`buildCanvasEdges` 依 `participatingScenarios` 目前順序輸出「共用步驟鏈 → 各情境 → 作業結果」。

**新增測試（先寫測試、執行全綠，行為原本即正確）：**

- `frontend/src/pages/inspectionConnections.test.ts`：新增「拒絕手動建立共用步驟與情境間的外層線」，涵蓋共用步驟 → 情境第一節點、共用步驟 → 情境框、情境內節點 → 情境框、情境框 → 最終作業結果四種手動嘗試皆被拒絕。
- `frontend/src/pages/inspectionCanvasLayout.test.ts`：新增「情境重排、新增與刪除時外層線依目前情境順序重算」，鎖定重排後順序跟著變、新增情境多出對應外層線、刪除情境移除其外層線。
- `backend/tests/test_inspection_work_canvas.py`：新增 `test_manual_common_step_outer_edge_connection_is_rejected`，以連線命令（共用步驟為來源、情境框為目標）與整份儲存兩條路徑驗證皆回 422 `connectionEndpointInvalid`，且拒絕後 revision 與連線清單未被寫入。

**驗收：** 上述測試與 `tests/test_inspection_work_canvas.py`、`tests/test_inspection_work_nodes.py` 全數通過；`pnpm typecheck` 通過。偏離報告票 G 段落已補註裁決記錄。
