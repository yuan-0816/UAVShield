# 21 — 完成跨檢測對象流程複製與完全覆蓋

**What to build:** 讓檢測人員在 UAV、GCS 與 UAV＋GCS 作業間明確複製可重新執行的流程結構，並在目的已有內容時透過再次確認的完全覆蓋取代，而不冒用來源實際檢測資料。

**Blocked by:** 03 — 支援分開檢測與 UAV＋GCS 共同檢測；10 — 完成情境排序、移出、恢復與永久刪除；11 — 建立專案欄位與結構化欄位引用；13 — 完成專案工具清單與作業工具選擇；17 — 建立報告圖組、素材使用與圖號引用

**Status:** resolved

- [x] 共同切換到分開方式後，可分別把共同作業結構複製到 UAV 或 GCS。
- [x] 分開切換到共同方式後，只能選 UAV 或 GCS 其中一份作為單一來源，不自動合併兩份。
- [x] 可複製內容包含共用步驟、情境名稱與順序、節點、選項、連線、操作及結果文字、空圖組位置、欄位定義與結構化引用。
- [x] 測項共用欄位在目的作業準備自己的空白值；情境專用欄位建立新的獨立定義及空白值。
- [x] 不複製判斷答案、有效路徑選擇、欄位值、照片、檔案、素材使用、圖片編輯、工具選擇、實際結果、期間覆寫、完成狀態或正式判定。
- [x] 目的作業完全空白時可直接接收複製；複製完成後來源與目的使用不同實例 ID 且不再同步。
- [x] 目的已有內容時，一般複製不能靜默取代，只提供明確完全覆蓋操作。
- [x] 完全覆蓋前列出將移除的流程、欄位值、工具、答案、結果、使用關聯及完成狀態並再次確認。
- [x] 覆蓋後原始照片與 Raw data 保留在目的素材區，不移入 trash；原照片引用解除後改為未使用。
- [x] 覆蓋後目的作業回到未開始；單純複製流程結構本身不使作業進入進行中。
- [x] 複製與覆蓋為原子命令，任一步驟失敗時目的作業及素材使用狀態維持操作前內容。
- [x] 測試涵蓋兩個方向、空白目的、已有內容、素材保留、欄位 ID 重建及失敗回復。

## Answer

以「兩個明確方向的結構複製命令」完成跨檢測對象流程複製與完全覆蓋：複製只搬可再次執行的結構，只有明確的完全覆蓋才會清除目的作業既有執行資料，素材原檔一律保留。

### 後端（`backend/src/uavshield/inspection_work/`）

- `POST /api/inspection-work/structure-copy`（`models.InspectionStructureCopyRequest`、`service.InspectionWorkService.structure_copy`、`router.copy_structure`）：來源與目的都由呼叫端明確指定，只有四個合法方向（共同→UAV、共同→GCS、UAV→共同、GCS→共同），其餘組合回 422 `inspection_copy_pair_invalid`（`field_path: source_target`）；兩個工作都要存在，停用中的工作也可作為來源或目的（`_copy_works` 不檢查啟用狀態），缺工作回 404 `inspection_work_not_found`。
- 複製內容（模組級 `copy_work_structure`）：共用步驟、情境名稱與順序（含 `excluded`）、節點、判斷選項、連線、操作與結果文字、報告圖組位置（`usages` 清空成空圖組）、情境欄位定義與結構化引用。所有實例 ID（scenario／node／option／connection／group／情境欄位）以 `uuid4` 重新鑄造；文字 token 由 `field_tokens.remap_tokens` 重新指向：測項共用欄位沿用同一 `field_id`（定義由測項共用，目的自動有空白值），情境專用欄位與圖組改指新 ID。
- 不複製：判斷答案、有效路徑、欄位值、素材使用、工具選擇、判定輸入、完成狀態、作業備註與期間覆寫。複製後目的作業 `status = not_started`、`revision + 1`、`tools_state = unconfirmed`、`tool_ids`／`condition_values`／`common_field_values` 清空，情境 `answers`／`field_values` 清空；單純複製不會讓作業進入進行中。
- 完全覆蓋：目的有任何內容（結構、備註、期間覆寫、工具、欄位值、判定輸入或非未開始狀態）即視為非空白，`overwrite: false` 回 409 `inspection_copy_target_occupied`（`field_path: overwrite`），只有 `overwrite: true` 才取代。
- `GET /api/inspection-work/structure-copy-impact`（`models.InspectionStructureCopyImpact`、`service.structure_copy_impact`）：回傳將被清除的共用步驟／情境／節點／連線／欄位值／工具（含工具狀態）／判斷答案／結果節點／判定輸入／素材使用關聯數量、目的完成狀態與 `empty`，供確認對話框列出。
- 原子性：整份文件只在最後一次 `write_json`（`_persist`）寫入；`_replace_work` 依新結構重推素材使用關聯，因此覆蓋會清空目的素材的 `usage_ids`（照片改為未使用）但不動實體檔案、不進 trash；寫入失敗回 500 `inspection_work_write_failed`，`project.json` 與操作前逐位元一致（fault injection 測試驗證）。
- `field_tokens.py` 新增 `remap_tokens`；其餘既有資料路徑未改動。

### 前端（`frontend/src/`）

- `pages/ProjectInspectionWorkCopy.tsx`：`ProjectInspectionWorkCopy` 控制項，掛在 `pages/ProjectInspectionWorkTab.tsx` 的 `WorkPane`（對象切換下方，採插入式、最小改動）。按鈕只在存在合法來源時出現；目的為 UAV＋GCS 時以 Radio 明確選 UAV 或 GCS 其中一份作為單一來源，否則固定共同作業為來源。開啟後抓 impact：空白目的直接顯示可複製並以「複製」送出；已有目的列出全部將清除項目、素材保留說明與「作業備註／期間覆寫會保留」說明，勾選「我已了解完全覆蓋的影響」後才可用「完全覆蓋並複製」送出（`overwrite = !impact.empty`）。編輯器有未儲存變更時按鈕停用並提示先儲存。
- 成功後：`setQueryData` 更新工作快取、`copyEpoch` 重掛 `WorkEditor` 讓本地狀態從複製結果重建，並失效 workspace／fields／materials 查詢。
- `api/inspectionWork.ts` 新增 `copyInspectionStructure` 與 `fetchInspectionStructureCopyImpact`；型別由 `pnpm api:types` 重新產生（未手改 `generated.ts`）。
- `i18n/zh-TW.ts` 新增 `inspectionWork.copy.*` 與 `errors.inspectionWork.copyPairInvalid`／`copyTargetOccupied`；程式碼與回覆無表情符號、無寫死顯示字串。

### 驗證（實際執行的命令與結果）

- `uv run --project backend pytest backend/tests/test_inspection_work_copy.py -q` → **13 passed**（兩個方向、UAV 與 GCS 兩個目的、空白目的、已有內容 409、完全覆蓋重設回未開始、素材保留且不進 trash、欄位與圖組 ID 重建、來源與目的不再同步、非法方向 422、缺工作 404、寫入失敗回復、OpenAPI schema）
- `uv run --project backend pytest backend` → **521 passed**
- `pnpm lint:backend`（`ruff check` + `ruff format --check`）→ 通過
- `pnpm typecheck`（後端 `pyright` + 前端 `tsc --noEmit`）→ 0 errors
- `pnpm --filter uavshield-frontend exec vitest run src/pages/ProjectInspectionWorkCopy.test.tsx` → **5 passed**
- 相關既有檔案逐檔／小批執行（規避已知整包逾時浮動）：`ProjectInspectionWorkTab` + `TabNavigation` + `Mode` + `Materials` → 42 passed；`Fields` + `Figures` + `Decision` + `Canvas` → 38 passed；`Judgment` + `FlowProblems` + `ScenarioLifecycle` + `Period` → 21 passed；`CanvasToolbar` → passed；`Copy` → 5 passed
- `pnpm --filter uavshield-frontend lint` → 通過；`pnpm api:types:check` → 與 OpenAPI 一致
- 本機 `pnpm format:check`（整包 prettier）因 CRLF 行尾對全部 149 檔告警，屬既有環境問題；本次修改的檔案以 `prettier --check --end-of-line crlf` 驗證通過
- 未執行 `pnpm test:e2e`（依指示略過；e2e spec 未涵蓋檢測作業分頁，未受影響）
- `git merge integration/inspection-workbench --no-edit` → Already up to date（整合分支仍為 dca69d6，無需解衝突）
