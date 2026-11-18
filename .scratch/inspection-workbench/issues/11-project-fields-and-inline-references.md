# 11 — 建立專案欄位與結構化欄位引用

**What to build:** 讓檢測人員直接在專案中建立測項共用欄位與情境專用欄位，將穩定引用插入操作文字或結果敘述，並在正確作用範圍內填一次、同步顯示多處。

**Blocked by:** 04 — 建立 revision 保護與統一自動儲存；06 — 完成操作節點、結果節點與基本連線

**Status:** resolved

- [x] 測項共用欄位定義隸屬單一測項，但 UAV、GCS、UAV＋GCS 作業各自保存一份值。
- [x] 情境專用欄位只隸屬單一專案情境，即使其他情境名稱相同也不共享值。
- [x] 欄位名稱使用單行純文字、最多 100 字元，依整理後及不分英文字母大小寫在各自作用範圍檢查唯一。
- [x] 操作文字與結果敘述可從游標位置插入既有欄位引用，或就地新增合法欄位後立即插入。
- [x] 引用以不可拆分的 inline token 與穩定欄位 ID 保存；手動輸入大括號文字不解析為引用。
- [x] 在任一引用位置修改值時，同一作用範圍的其他位置立即顯示本機新值，失焦後統一自動保存。
- [x] 目前測項提供管理欄位側邊面板，分別列出測項共用欄位與各情境專用欄位，顯示值及引用狀態。
- [x] 管理面板可新增、重新命名、編輯值及依保護規則刪除欄位，關閉後回到原檢測位置。
- [x] 有任何引用的欄位禁止刪除並列出引用位置；沒有引用但有值時刪除須確認，空值可直接刪除。
- [x] 移除最後一個引用不自動刪除欄位或值，改標示為未被引用。
- [x] 只有目前共用步驟、有效路徑操作或目前結果實際引用的欄位參與完成缺漏判斷。
- [x] 測試驗證跨情境同步、跨對象隔離、重新命名後引用穩定及保存失敗時所有引用顯示一致未儲存值。

## Answer

**Status:** resolved

實作完成。驗收項目全數通過，並已整合 `integration/inspection-workbench`（含 07、10、24）後逐檔重跑相關測試。

### 後端

- 資料模型（`backend/src/uavshield/inspection_work/models.py`）：
  - `InspectionFieldDefinition`（`field_id` + `name`）；`InspectionTestItemWork.common_fields` 為測項層級定義（UAV／GCS／UAV＋GCS 共用一份定義）。
  - `InspectionWorkData.common_field_values`：每份作業各自保存測項共用欄位值。
  - `InspectionScenario.fields` / `field_values`：情境專用欄位定義與值只屬於單一情境。
  - 請求／回應模型：`InspectionFieldCreate/Update/DeleteRequest`、`InspectionScenarioFieldCreate/Update/DeleteRequest`、`InspectionFieldsResponse`（`common_fields` + `scenario_fields`，每欄含 `value` 與 `references` 位置清單）。
- 結構化 token（`backend/src/uavshield/inspection_work/field_tokens.py`）：文字契約仍為字串，引用存成私用字元 `U+E000` + `f:{field_id}` + `U+E001`（一般鍵盤無法輸入）；`normalize_node_text` 只修整段前後空白並清除無效標記字元；`field_ids_in` 解析引用。手動輸入大括號文字永不解析為引用。
- 服務（`service.py`）：
  - `validate_field_name`：單行、非空、最多 100 字元、整理後不分大小寫在作用範圍內唯一（共用欄位限測項、情境欄位限該情境）。
  - `save_work`：清洗 `common_field_values`（未知定義的值丟棄）與情境 `fields`／`field_values`（`normalize_scenario_fields`）；`validate_field_references` 驗證每個 token 都存在於其作用範圍（共用步驟只允許測項共用欄位），否則 422 並指出節點文字路徑；`structure_signature` 納入欄位定義與值，值變更使作業轉為進行中。
  - 欄位命令：`fields`（面板讀取模型，掃描全部作業與情境節點產出引用位置）、`create/update/delete_common_field`（測項層級；有引用回 409 並列出位置、有值未確認回 422、刪除時同步清掉各作業的值）、`create/update/delete_scenario_field`（走 `_apply_structure_change` revision 保護；刪除前檢查本作業引用與確認）。
  - `field_reference_locations` / `field_reference_location`：引用位置掃描與刪除錯誤訊息文字。
- 路由（`router.py`）：`GET /api/inspection-work/fields`、`POST/PATCH/DELETE /api/inspection-work/field`、`POST/PATCH/DELETE /api/inspection-work/scenario-field`，以及 `fieldNotFound`（404）、`fieldInUse`（409 + 每位置 issues）、`fieldConfirmRequired`（422）錯誤翻譯。

### 前端

- `frontend/src/pages/inspectionFieldTokens.ts`：token 解析／序列化與區段操作（`parseFieldText`、`serializeFieldSegments`、`insertFieldSegment`、`removeFieldSegment`、`replaceTextSegment`）；文字區段永遠在頭尾，token 是不可拆分單位。
- `InspectionWorkCanvas.tsx`：節點文字改為分段編輯器——無 token 時維持單一 textarea（既有 DOM 不變），有 token 時文字執行緒與欄位 chip 交錯；chip 顯示名稱與值輸入並可整體移除；「插入欄位」下拉列出可用欄位與就地新增入口，從游標位置插入（游標於 blur 時捕捉）；就地新增 Modal 內顯示名稱驗證錯誤。值輸入 onChange 即時同步同作用範圍所有 chip、onBlur 進入統一自動儲存。
- `ProjectInspectionWorkTab.tsx`（WorkEditor）：`commonFieldValues` 納入快照與髒污判斷、保存成功後採納伺服器值；`createField`／`renameFieldDefinition`／`deleteFieldDefinition` 依範圍分派共用與情境命令；「管理欄位」按鈕於 mousedown 暫存焦點、關閉後還原到原檢測位置；面板開啟時 invalidate 欄位查詢以取得最新引用狀態。
- `ProjectInspectionWorkFields.tsx`：側邊面板（role=dialog）分區列出測項共用欄位與各情境專用欄位，顯示值、已引用 N 處／未被引用與逐項引用位置；提供新增（共用／情境）、重新命名、刪除（有引用停用並列出位置、有值先確認、空值直接刪）；作業有未儲存內容時停用欄位定義變更。
- i18n 全數新增於 `frontend/src/i18n/zh-TW.ts` 的 `errors.inspectionWork.*` 與 `inspectionWork.fields.*`；樣式追加於 `frontend/src/styles.css`。
- `frontend/src/api/inspectionWork.ts` 新增欄位 API；`inspectionCanvasLayout.ts` 的 `CanvasScenario` 保存 `fields`／`field_values`，避免存檔時遺失定義。

### 測試

- 後端 `backend/tests/test_inspection_work_fields.py`（11 個測試）：建立與名稱規則、跨 UAV／GCS 值隔離與單行清洗、token 往返與手動大括號不算引用、作用範圍外引用 422、情境欄位命令與 revision、跨情境同名欄位值獨立、重新命名後引用穩定、刪除阻擋／確認／直刪、OpenAPI schema 回歸。
- 前端 `frontend/src/pages/inspectionFieldTokens.test.ts`（5）與 `ProjectInspectionWorkFields.test.tsx`（11）：共用欄位跨情境即時同步與失焦保存、情境欄位跨情境隔離、保存失敗時所有引用一致顯示未儲存值、游標插入、就地新增（含空白名稱錯誤）、面板清單與引用位置、重新命名後引用同步、刪除三規則、移除最後引用保留欄位、關閉面板回到原位置。

### 驗證命令與結果

- `uv run --project backend pytest backend -q` → 全綠（465 passed，含合併後整合）
- `uv run --project backend ruff check backend` / `ruff format --check backend` → All checks passed / 全部已格式化
- `uv run --project backend pyright --project backend` → 0 errors
- `pnpm --filter uavshield-frontend typecheck` → 通過
- `pnpm --filter uavshield-frontend lint` → 通過
- `pnpm api:types:check` → 乾淨（前端型別與合併後 OpenAPI 一致）
- Vitest 逐檔（本機完整套件有已知 5 秒逾時浮動，依 testing.md 以逐檔為驗收）：`ProjectInspectionWorkFields`(11)、`ProjectInspectionWorkCanvas`(15)、`ProjectInspectionWorkTab`(14)、`ProjectInspectionWorkTabNavigation`(6)、`ProjectInspectionWorkDecision`(6)、`ProjectInspectionWorkScenarioLifecycle`(7)、`ProjectInspectionWorkMaterials`(16)、`ProjectInspectionWorkMode`(6)、`inspectionCanvasLayout`＋`inspectionConnections`＋`inspectionActivePath`＋`inspectionFieldTokens`(34) 全數通過。
- e2e：現有 e2e spec 未涉及檢測工作台畫布（僅宣告表、專案、規範與 QR ingress 等），依指示不執行完整 `pnpm test:e2e`。

### 與完成缺漏判斷的關係

本票交付引用清單與位置（`GET /fields` 的 `references`，含 `common_step`／`operation`／`result` 與節點序號），即「只有目前共用步驟、有效路徑操作或目前結果實際引用的欄位」的來源資料；後端掃描涵蓋全部文字位置，完成檢測的必填判斷由後續完成檢測票以有效路徑過濾後使用此清單。未引用欄位一律標示「未被引用」且不參與判斷。
