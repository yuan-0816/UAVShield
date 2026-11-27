# 15: 結果節點刪除的後端連帶移除契約

**Type:** task

**What to build:** 讓後端接受仍有連入連線的結果節點刪除請求，並在同一次結構變更中移除該節點與所有連入／連出連線。維持既有刪除端點與請求形狀，不新增欄位。

**Blocked by:** None

**Status:** resolved

- [x] 契約決定：結果節點刪除隱含連帶移除連入與連出連線；不新增 cascade／force 欄位，OpenAPI 不變。
- [x] 後端移除 `resultReferenced` 的 422 拒絕，允許刪除仍有連入線的結果節點。
- [x] 同一次結構變更移除節點、所有連入與連出連線，以及該節點相關的判斷答案。
- [x] 回應仍是單一 revision 與完整結構，前端可用既有單一復原命令還原。
- [x] 保留入口節點不可刪除、非結果節點既有刪除規則與跨情境保護。
- [x] 改寫 `test_delete_result_node_requires_no_incoming_and_entry_is_protected`：已連線結果節點可刪且連線一併移除，入口保護仍成立。
- [x] 通知票 13 以合併後的整合分支重跑元件測試與 Playwright 流程。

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

## Red-first evidence

指令：

```
uv run --project backend pytest backend/tests/test_inspection_work_nodes.py -k "delete_result_node_removes_incoming" -q
```

結果：1 failed（實作前）

```
>       assert removed.status_code == 200, removed.text
E       AssertionError: {"code":"inspection_work_invalid","message_key":"errors.inspectionWork.invalid","field_path":"node_id","params":{},"issues":[{"field_path":"node_id","message_key":"errors.inspectionWork.resultReferenced","params":{}}]}
E       assert 422 == 200
E        +  where 422 = <Response [422 Unprocessable Content]>.status_code
backend\tests\test_inspection_work_nodes.py:801: AssertionError
=========================== short test summary info ============================
FAILED backend\tests\test_inspection_work_nodes.py::test_delete_result_node_removes_incoming_connections_and_entry_is_protected
```

## Result

實作：移除 `remove_scenario_node` 中結果節點仍有連入線時的 422 `errors.inspectionWork.resultReferenced` 拒絕。既有 `remaining` 過濾已同時移除該節點的所有連入與連出連線，`answers` 過濾已移除該節點的判斷答案，因此只移除拒絕分支即達成契約；請求模型與 OpenAPI 未變動。`delete_scenario_node` 與 `remove_scenario_node` 的 docstring 補上連帶移除語意。

驗證指令與結果：

```
uv run --project backend pytest backend/tests/test_inspection_work_nodes.py -q
# 21 passed
uv run --project backend pytest backend/tests -q -k "inspection_work"
# 213 passed
uv run --project backend ruff check backend
# All checks passed!
```

未執行 `npx tsc --noEmit`：未變更產生的 API 型別或 `resultReferenced` 以外的前端程式。`frontend/src/i18n/zh-TW.ts` 的 `resultReferenced` 文字已無後端來源，保留待票 13 的前端整理一併處理。

## Comments

2026-11-27：由票 13 實作時發現並建立。使用者已確認「已連線結果節點可直接刪、連線自動移除、不跳確認」，因此採隱含連帶移除契約。

2026-11-27：已通知票 13。票 13 分支合併 `fc13fb4` 後重跑：`npx vitest run src/pages/ProjectInspectionWorkCanvas.test.tsx` 34 passed、`npx tsc --noEmit` 通過、`pnpm build` 通過、`npx playwright test e2e/formal-inspection-tracer.spec.ts -g "已連線的結果節點"` 1 passed。票 13 已移除前端 `referenced` 停用條件與無用的 `resultReferenced` i18n 訊息。

## Review fixes (2026-11-27)

- `backend/src/uavshield/inspection_work/service.py`：`reorder_scenarios` docstring 由「title-bar drag」改為標題列上下移按鈕排序（ticket 14），行為不變。
- 新增 `backend/tests/test_inspection_work_nodes.py::test_delete_decision_node_clears_its_stored_answer`：刪除有已存答案的判斷節點後，回應與重新讀取的 `answers` 皆為空，節點消失；既有測試未改動。原 `test_delete_decision_node_skips_auto_rewire_and_clears_answer` 仍在，新增案例鎖定票 15 的答案移除契約。
- `uv run --project backend pytest backend/tests/test_inspection_work_nodes.py -q` → 22 passed。
- `uv run --project backend pytest backend/tests -q -k "inspection_work"` → 214 passed。
