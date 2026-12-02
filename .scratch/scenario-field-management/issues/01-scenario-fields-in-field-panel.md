# 01: 管理欄位面板列出情境專用欄位

**What to build:** 「管理欄位」面板在測項共用欄位之下，依情境順序列出每個參與中情境的專用欄位；沒有欄位的情境也出現並可新增第一個欄位。每個欄位可看到名稱、值與引用位置，並可改名、改值與依既有規則刪除。已從檢測範圍移除的情境不出現。

**Blocked by:** None (can start immediately)

**Touches:** 欄位管理讀取模型（後端）、欄位面板（前端）、欄位面板測試、瀏覽器流程

**Status:** resolved

- [ ] 欄位管理回應包含每個參與中情境的專用欄位，順序與專案儲存的情境順序一致。
- [ ] 沒有欄位的情境仍會回傳一筆空清單，面板因此顯示該情境區塊與「新增情境專用欄位」。
- [ ] 已排除的情境不出現在回應或面板中。
- [ ] 每個欄位顯示目前的值，值來自該作業中該情境的欄位值。
- [ ] 每個欄位顯示該情境內引用它的步驟，沿用既有引用標籤格式。
- [ ] 面板可新增、改名、改值；沒有被引用且沒有值的欄位可直接刪除。
- [ ] 有值的欄位刪除前顯示確認；被引用的欄位不能刪除，並顯示既有原因。
- [ ] 未儲存的變更存在時，面板維持既有鎖定行為。
- [ ] 既有的測項共用欄位區塊與行為不變。
- [ ] 後端、前端與瀏覽器測試都有涵蓋；先看到紅燈再實作並記錄指令與輸出。

## Exclusions

- 不新增欄位端點，也不改動欄位資料結構。
- 不新增跨情境共用的欄位層級。
- 不改動句子中的欄位呈現、插入入口或欄位值編輯方式。
- 不改動面板版面或測項共用欄位區塊。

## Red-first evidence

後端（欄位管理讀取模型）：

```powershell
uv run --project backend pytest backend/tests/test_inspection_work_fields.py -k participating_scenario_fields -q
```

紅燈輸出（節錄）：

```text
F                                                                        [100%]
...
>       assert [entry["scenario_id"] for entry in body["scenario_fields"]] == [
            "scenario-1",
            "scenario-2",
        ]
E       AssertionError: assert [] == ['scenario-1', 'scenario-2']
E         Right contains 2 more items, first extra item: 'scenario-1'
FAILED backend\tests\test_inspection_work_fields.py::test_fields_response_lists_participating_scenario_fields_in_stored_order
```

這一個測試同時涵蓋：有欄位的情境、沒有欄位的情境、已排除情境、情境順序、欄位順序、值與引用位置。

瀏覽器（管理欄位面板）：

```powershell
git stash push -- backend/src/uavshield/inspection_work/service.py
cd frontend
$env:PLAYWRIGHT_PORT="8138"
pnpm exec playwright test e2e/formal-inspection-tracer.spec.ts -g "管理欄位面板列出情境專用欄位"
```

紅燈輸出（節錄，後端尚未回傳 `scenario_fields`）：

```text
Running 1 test using 1 worker
  x  1 [chromium] › e2e\formal-inspection-tracer.spec.ts:2468:1 › 管理欄位面板列出情境專用欄位，可改名、改值與刪除且句子引用不變 (12.5s)
...
    Error: expect(locator).toBeVisible() failed
    Locator: getByRole('dialog', { name: '管理欄位' }).locator('.inspection-field-panel__section').filter({ has: getByRole('heading', { name: '面板情境 情境專用欄位' }) })
    Expected: visible
    Error: element(s) not found
...
  1 failed
```

前端 Vitest：面板本身已能渲染情境區塊與 CRUD 操作，新增的單元測試在既有 UI 上即通過，沒有產品紅燈；真正的缺口由後端與 E2E 紅燈呈現。第一次執行僅因測試查詢把巢狀引用清單也當成欄位列而失敗（`Unable to find ... role "button" and name "重新命名"`），修正查詢方式後通過，非產品缺陷。

## Result

### 變更

- 後端 `_fields_response` 補上 `scenario_fields`：依儲存的情境順序回傳每個未排除情境，空情境也回傳空清單；欄位順序沿用建立順序；值取自該作業的 `scenario.field_values`；引用只保留該情境自身節點的引用位置，沿用既有 `InspectionFieldReference` 形狀。沒有新增端點、沒有改動資料模型。
- 後端測試新增 `test_fields_response_lists_participating_scenario_fields_in_stored_order`。
- 前端單元測試新增：空情境仍顯示區塊與新增入口、面板建立／改名／改值／確認刪除情境專用欄位、儲存失敗後建立／改名／刪除維持鎖定。
- E2E 新增「管理欄位面板列出情境專用欄位，可改名、改值與刪除且句子引用不變」，涵蓋從節點建立情境欄位、開啟面板、改名後句子引用不變、未引用欄位改值與確認刪除、重載後仍生效。
- 前端正式程式碼不需要修改；既有面板已能顯示後端補齊後的資料。

### 驗證指令與結果

```powershell
uv run --project backend pytest backend/tests/test_inspection_work_fields.py backend/tests/test_inspection_work_copy.py backend/tests/test_inspection_work_completion.py -q
# 62 passed

pnpm --filter uavshield-frontend exec vitest run src/pages/ProjectInspectionWorkFields.test.tsx
# 1 file passed, 17 tests passed

cd frontend; npx tsc --noEmit
# exit 0，無輸出

cd ..; pnpm build
# 成功，vite build 完成

pnpm lint
# ruff、eslint、prettier 全部通過

cd frontend; $env:PLAYWRIGHT_PORT="8138"; pnpm exec playwright test e2e/formal-inspection-tracer.spec.ts -g "管理欄位面板列出情境專用欄位"
# 1 passed
```

### 已知限制

- 前端單元測試沒有產品紅燈，因面板在本次之前就已實作，缺的是後端資料；以 E2E 紅燈補足整合層證據。
- E2E 只執行本次新增的案例（`-g`），未重跑整個 `formal-inspection-tracer.spec.ts` 或全部瀏覽器流程。
- 未新增跨情境共用欄位層級、欄位型別／驗證規則，也未改動句子編輯器與面板版面。

## Comments

2026-12-03：使用者確認情境專用欄位沒有管理畫面後建立。後端讀取模型目前只填 `common_fields`，前端面板已有情境區塊但永遠收不到資料。

2026-12-03：合併並驗證通過（後端 62、前端欄位面板 17、tsc、build、lint），標為 resolved。
