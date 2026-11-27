# 15: 結果節點刪除的後端連帶移除契約

**Type:** task

**What to build:** 讓後端接受仍有連入連線的結果節點刪除請求，並在同一次結構變更中移除該節點與所有連入／連出連線。維持既有刪除端點與請求形狀，不新增欄位。

**Blocked by:** None

**Status:** ready-for-agent

- [x] 契約決定：結果節點刪除隱含連帶移除連入與連出連線；不新增 cascade／force 欄位，OpenAPI 不變。
- [ ] 後端移除 `resultReferenced` 的 422 拒絕，允許刪除仍有連入線的結果節點。
- [ ] 同一次結構變更移除節點、所有連入與連出連線，以及該節點相關的判斷答案。
- [ ] 回應仍是單一 revision 與完整結構，前端可用既有單一復原命令還原。
- [ ] 保留入口節點不可刪除、非結果節點既有刪除規則與跨情境保護。
- [ ] 改寫 `test_delete_result_node_requires_no_incoming_and_entry_is_protected`：已連線結果節點可刪且連線一併移除，入口保護仍成立。
- [ ] 通知票 13 以合併後的整合分支重跑元件測試與 Playwright 流程。

## Why

票 13 要求已連線的結果節點刪除按鈕可用，刪除時一併移除連入連線，且一次復原即可還原。現行後端明確拒絕這個請求：

- `backend/src/uavshield/inspection_work/service.py:800` 的 `remove_scenario_node` 在結果節點仍有連入連線時回傳 422 `errors.inspectionWork.resultReferenced`。
- `InspectionScenarioNodeDeleteRequest` 沒有 cascade／force 欄位。
- `backend/tests/test_inspection_work_nodes.py:737` 固定此拒絕行為。

前端若只放寬停用條件，按鈕會可用但請求失敗。元件測試的 mock 會連帶移除連線，因此單靠元件測試看不到這個契約缺口；正式瀏覽器流程已證實 DELETE 回應非 2xx。

## Exclusions

- 不改變其他節點或連線的刪除規則。
- 不改動完成檢測、判定或報告輸出。
- 不新增使用者可見的確認對話框或說明文字。
- 不新增請求欄位，也不變更 OpenAPI 型別。

## Comments

2026-11-27：由票 13 實作時發現並建立。使用者已確認「已連線結果節點可直接刪、連線自動移除、不跳確認」，因此採隱含連帶移除契約。
