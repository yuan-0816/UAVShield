# 16 — 完成素材 trash、還原及跨對象複製

**What to build:** 讓檢測人員透過系統安全刪除、查找、還原或永久刪除素材，並在需要跨檢測對象使用時建立獨立複本。

**Blocked by:** 15 — 完成大型批次上傳與檔案室同步

**Status:** resolved

- [x] 每個測項的每個檢測對象都有自己的 trash，並在其中依刪除日期及照片／檔案分類。
- [x] 刪除未被引用素材時，以原子操作移動原檔與中繼資料；不同對象不能共用 trash。
- [x] 仍被任何圖組引用的照片禁止刪除並列出全部引用位置。
- [x] 同一天後續刪除沿用日期目錄；同名碰撞只替新移入檔加入日期、時間與短 ID，既有檔案不覆蓋。
- [x] trash 畫面以原始檔名與顯示名稱查找，不以防撞後實體名稱取代。
- [x] 可將個別素材還原到原照片區或檔案室；目的同名時由系統自動產生唯一實體名稱。
- [x] 還原照片後為未使用，不恢復舊圖組引用；還原檔案不建立任何報告關聯。
- [x] trash 不自動依天數清理；永久刪除只能從系統操作並再次確認。
- [x] 永久刪除以同一操作移除實體檔與回收中繼資料，失敗時不留下半成品。
- [x] 跨檢測對象使用素材必須執行明確複製，目標建立新的素材 ID、原檔及中繼資料。
- [x] 複製後來源與目標的使用狀態、編輯、刪除及 trash 生命週期彼此獨立。
- [x] 測試覆蓋同日同名刪除、還原碰撞、被引用保護、永久刪除失敗與跨對象隔離。

## Answer

### 後端（所有路徑由 `material_storage` 擁有）

- 資料模型 `backend/src/uavshield/inspection_work/models.py`：新增 `MaterialTrashRecord`（保留原始顯示名稱、原始檔名、刪除時間 `deleted_at`、`deleted_date`、原位置 `original_relative_path`、碰撞後實體名稱），`TargetMaterials` 增加 `trash` bucket；新增請求／回應模型 `InspectionMaterialDeleteRequest`、`InspectionMaterialRestoreRequest`、`InspectionMaterialPurgeRequest`（`confirm` 預設 false）、`InspectionMaterialCopyRequest`、`InspectionMaterialTrashListResponse`。
- 實體路徑與操作 `backend/src/uavshield/inspection_work/material_storage/storage.py`：`trash_dir()`／`trash_relative_path()`（`inspection-materials/<測項>/<對象>/trash/<YYYY-MM-DD>/<photos|files>/<名稱>`，每個對象獨立）、`move_file()`、`clone_file()`。
- 命名規則 `backend/src/uavshield/inspection_work/material_storage/trash.py`：`trash_entry_name()`（目錄內無同名時保留原始檔名；碰撞才加 `_<YYYYMMDD-HHMMSS>-<8位短ID>` 後綴，絕不覆蓋既有檔）、`restore_entry_name()`（以原始檔名為基底，衝突時自動編號 `名稱_1.副檔名`）。
- 領域服務 `backend/src/uavshield/inspection_work/service.py`：`delete_material()`（引用檢查 → 移檔 → 寫中繼資料，寫入失敗把檔案移回）、`list_material_trash()`（依刪除日期由新到舊，再分照片／檔案）、`restore_material()`（還原 `usage_ids=[]`、presence 依實體是否存在回正、寫入失敗移回）、`purge_material()`（先改墓碑檔名 → 提交中繼資料 → 才刪檔；任一步失敗全部回復，兩側同步）、`copy_material()`（來源與目標同對象回 422、目標不合法／停用沿用 `_locate` 的 404／409、複本新 ID＋新實體檔＋`usage_ids=[]`，中繼資料失敗移除複本）。其餘改動 `TargetMaterials` 的路徑一律改用 `materials.model_copy(...)` 以保留 trash bucket。
- 路由 `backend/src/uavshield/inspection_work/router.py`：`GET /api/inspection-work/materials/trash`、`POST /api/inspection-work/materials/delete|restore|purge|copy`；錯誤轉譯 `material_in_use`（409，`params.usages` 串接全部引用位置，並以 `issues` 逐項列出 `errors.inspectionWork.materialInUseLocation`）、`material_purge_confirm_required`／`material_copy_same_target`／`material_copy_source_missing`（422）。

### 前端

- `frontend/src/api/inspectionWork.ts`：`fetchInspectionMaterialTrash`、`deleteInspectionMaterial`、`restoreInspectionMaterial`、`purgeInspectionMaterial`、`copyInspectionMaterial` 與型別（由 `pnpm api:types` 產生 `frontend/src/api/generated.ts`）。
- `frontend/src/pages/ProjectInspectionWorkMaterials.tsx`：素材列新增「移入回收區」（失敗時在該列顯示訊息與全部引用位置）與「複製」；畫面頂部「素材清單／回收區」切換；回收區以 `YYYY-MM-DD` 標題分組、其下再分照片／檔案，搜尋框依原始檔名與顯示名稱過濾；每列「還原」與「永久刪除」，永久刪除只在確認對話框內再次確認後送出 `confirm: true`，失敗訊息顯示在同一對話框內；「複製」對話框列出其他啟用對象並明確送出命令。確認對話框採本專案既有的條件掛載寫法（`{open && <Modal open …/>}`），避免 jsdom 動畫殘留。
- `frontend/src/pages/ProjectInspectionWorkTab.tsx`：把本測項其他啟用作業的對象傳入 `copyTargets`。
- `frontend/src/i18n/zh-TW.ts`：`errors.inspectionWork.materialInUse|materialInUseLocation|materialPurgeConfirmRequired|materialCopySameTarget|materialCopySourceMissing` 與 `inspectionWork.materials.*`（回收區、搜尋、還原、永久刪除確認、跨對象複製）新增鍵，無硬編碼顯示字串。

### 驗證（實際執行與結果）

- `uv run --project backend pytest backend/tests/test_inspection_work_material_trash.py -q` → 11 passed（涵蓋：移入 trash 的檔案／中繼資料、同日同名碰撞只改新檔、跨對象與跨測項 trash 隔離、被引用阻擋並列出兩處引用、還原防撞與未使用、永久刪除需確認、永久刪除中繼資料寫入失敗兩側不變、永久刪除刪檔失敗完整回復、跨對象複製與生命週期獨立、複製同對象／停用目標／未知素材拒絕、OpenAPI schema）。
- `uv run --project backend pytest backend -q` → 全部通過（含既有 14／15 罰測）。
- `uv run --project backend ruff check backend` 與 `ruff format --check backend` → All checks passed、84 files already formatted。
- `pnpm typecheck` → pyright `0 errors, 0 warnings`、tsc `--noEmit` 無錯誤。
- `pnpm --filter uavshield-frontend lint`（eslint）→ 無問題；`prettier --write` 已套用本次修改檔案（`prettier --check` 對未改動檔案亦會因 CRLF/LF 差異失敗，屬本機既有環境狀況）。
- `pnpm --filter uavshield-frontend exec vitest run src/pages/ProjectInspectionWorkMaterials.test.tsx` → 16 passed；`vitest run src/pages/ProjectInspectionWorkMaterials.test.tsx src/pages/ProjectInspectionWorkTab.test.tsx` → 30 passed。
- `pnpm api:types` 重新產生後 `frontend/src/api/generated.ts` 與已提交版本無差異。
- 完整 `vitest run` 依 `docs/engineering/testing.md` 僅作參考：失敗全為已知 5000ms 逾時浮動（App／NavigationGuard／DeclarationTemplateTab 等未接觸檔案），驗收以逐檔執行結果為準。
- E2E：e2e specs 不涵蓋素材畫面，依指示略過 `pnpm test:e2e`。
