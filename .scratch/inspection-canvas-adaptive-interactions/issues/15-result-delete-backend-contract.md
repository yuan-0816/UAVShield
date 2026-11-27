# 15: 結果節點刪除的後端連帶移除契約

**Type:** task

**What to build:** 決定並實作結果節點刪除的後端資料契約，讓票 13 可以在不留下孤兒連線的前提下，用同一個復原命令刪除仍有連入連線的結果節點。

**Blocked by:** None

**Status:** ready-for-human

- [ ] 決定契約：結果節點的刪除請求要隱含連帶移除連入連線，或新增明確的 cascade／force 欄位。
- [ ] 後端通過請求時，同一次結構變更移除節點、所有連入與連出連線，以及該節點的判斷答案。
- [ ] 回應仍是單一 revision 與完整結構，前端可用既有單一復原命令還原。
- [ ] 若新增欄位，更新 OpenAPI 產生的前端型別與請求模型。
- [ ] 後端測試改寫 `test_delete_result_node_requires_no_incoming_and_entry_is_protected`，保留入口節點不可刪除的規則。
- [ ] 通知票 13 重跑其元件測試與 Playwright 紅燈。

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

## Comments

2026-11-27：由票 13 實作時發現並建立。票 13 已保留紅燈元件測試與 Playwright 流程，等待本票決定資料契約。
