# 14 — 建立檢測對象素材區與單檔上傳

**What to build:** 為每個測項及檢測對象建立獨立照片區與檔案室，讓檢測人員從本機上傳素材，依實際內容分類並以一致名稱與中繼資料保存。

**Blocked by:** 03 — 支援分開檢測與 UAV＋GCS 共同檢測；04 — 建立 revision 保護與統一自動儲存

**Status:** resolved

- [x] 右側素材區固定屬於目前測項與檢測對象，照片區與檔案室分開顯示。
- [x] 素材實體目錄按需建立在目前測項及檢測對象下，不與專案基本照片或其他對象共用。
- [x] 上傳使用後端串流與合法目的地 ID，不接受前端提供任意檔案系統路徑。
- [x] 以檔案內容驗證 JPEG/JPG、PNG、WebP、HEIC/HEIF；合法圖片進入照片區並保留原檔。
- [x] 一般檔案進入檔案室，不設副檔名白名單且不自動執行內容。
- [x] 看似支援圖片但內容驗證失敗時明確回報，不靜默改存另一分類。
- [x] 照片與檔案各自取得不可編輯三位序號；顯示名稱使用固定前綴、序號與可編輯描述。
- [x] 顯示名稱不重複加入測項編號或檢測對象；原始上傳檔名、實體檔名、大小及型別另行保留。
- [x] 照片初始為未使用；檔案室不顯示已使用／未使用狀態。
- [x] 修改素材描述不改變實體檔名或既有穩定素材 ID。
- [x] 重新開啟專案後，素材清單、中繼資料與內容端點仍可正常使用。
- [x] 原子失敗測試驗證檔案與中繼資料不會只成功一半。

## Answer

**實作內容**

- 後端新增素材儲存子模組 `backend/src/uavshield/inspection_work/material_storage/`：`classification.py` 依內容頭辨識 JPEG／PNG／WebP／HEIC／HEIF（magic bytes 與 ISO BMFF brand），副檔名或 content-type 稱為支援圖片但內容不符時丟出 `ImageContentInvalidError`（422 `material_image_content_invalid`），不靜默改存檔案室；`storage.py` 擁有全部實體路徑與操作，`inspection-materials/<測項>/<檢測對象>/{photos,files}` 按需建立，`.pending/<隨機>.part` 以 1 MiB 分塊串流寫入並 fsync，成功後 `os.replace` 提升為 `<素材ID><副檔名>`，`resolve` 只接受專案內相對路徑且目的地段落先做格式驗證。
- `inspection_work/models.py`：`InspectionWorkDocument.materials`（測項 → 檢測對象 → `TargetMaterials{photos, files}`）保存 `MaterialRecordData`（material_id、serial、description、display_name、原始檔名、實體檔名、專案相對路徑、大小、content type、presence、usage_ids）；API 模型為 `InspectionMaterialRecord`、`InspectionMaterialListResponse`、`InspectionMaterialDescriptionRequest`。
- `inspection_work/service.py` 新增 `list_materials`、`upload_material`、`update_material_description`、`material_content`，全在 `project_lock` 內以 `_load`／`_locate` 驗證合法目的地（未知測項或非法對象 404、停用作業 409），不接受前端提供的檔案系統路徑。序號在測項＋對象＋照片／檔案分類各自遞增；顯示名稱固定為 `照片_001`、`檔案_001_描述`，不含測項編號與檢測對象；描述以 `normalize_single_line` 整理並上限 100 字。上傳流程為串流寫暫存 → 內容分類 → 才分配 material_id → 提升正式檔 → 寫入 project.json；project.json 寫入失敗即移除剛提升的檔案（500 `material_write_failed`），分類失敗或寫入中斷只清暫存，未完成暫存不取得正式素材 ID。另將 `_replace_work`、`_ensure_works`、`switch_mode` 改為 `model_copy` 更新 `test_items`，避免重寫時覆蓋 `materials`。
- `inspection_work/router.py` 新增 `GET /api/inspection-work/materials`、`POST /api/inspection-work/materials/upload`（multipart 的 `path`／`test_item_id`／`target` 加 `UploadFile`，只回傳識別碼）、`PATCH /api/inspection-work/materials/description`、`GET /api/inspection-work/materials/content`（只接受穩定 ID，照片以 inline、檔案以 attachment 提供）。`backend/pyproject.toml` 與 `uv.lock` 新增 `python-multipart`。
- 前端新增 `frontend/src/pages/ProjectInspectionWorkMaterials.tsx`，掛在 `ProjectInspectionWorkTab.tsx` 的 WorkPane，隨目前測項與檢測對象切換：照片區與檔案室分開渲染，只有照片顯示已使用／未使用 Tag；「上傳素材」以 XHR 單檔上傳並顯示百分比進度；分類失敗、清單載入失敗與描述儲存失敗都在素材區內聯顯示；描述編輯只送 PATCH，成功後就地更新清單。`frontend/src/api/inspectionWork.ts` 新增 `fetchInspectionMaterials`、`uploadInspectionMaterial`、`updateInspectionMaterialDescription`、`inspectionMaterialContentUrl`，型別由 `pnpm api:types` 產生；`frontend/src/i18n/zh-TW.ts` 新增 `inspectionWork.materials.*` 與 `errors.inspectionWork.{imageContentInvalid, materialDestinationInvalid, materialDescriptionInvalid, materialNotFound, materialWriteFailed}`。

**驗證與測試**

- `uv run --project backend pytest backend/tests/test_inspection_work_materials.py` → 12 passed（上傳建立目錄與中繼資料、一般檔案不設副檔名白名單、圖片內容驗證失敗明確回報且無殘留、內容分類不受副檔名影響、測項與對象隔離且不動專案基本照片、未知／非法／停用目的地拒絕、描述編輯不改檔名與素材 ID、描述過長與未知素材拒絕、重開專案後清單與內容端點可用、磁碟寫入失敗原子回滾、12 MB 檔案無固定上限、OpenAPI 端點）。
- `uv run --project backend pytest backend` → 353 passed。
- `pnpm --filter uavshield-frontend exec vitest run src/pages/ProjectInspectionWorkMaterials.test.tsx src/pages/ProjectInspectionWorkTab.test.tsx src/pages/ProjectInspectionWorkTabNavigation.test.tsx src/pages/ProjectInspectionWorkMode.test.tsx` → 4 個檔案、27 passed（素材區分區顯示與使用狀態、上傳進度與清單重新查詢、分類失敗錯誤顯示、描述編輯、清單載入錯誤）。
- `pnpm typecheck` → 通過（pyright 0 errors、tsc 無錯誤）；`pnpm lint:backend` → 通過（ruff check 與 format --check）；`pnpm --filter uavshield-frontend lint` → 通過（eslint）。
- `pnpm api:types:check` → exit 0（重新產生的 `generated.ts` 與提交版本一致）。
- `pnpm --filter uavshield-frontend exec prettier --check --end-of-line auto` 於本票涉及的 6 個前端檔案 → 全部通過；`format:check`（Prettier 預設 lf）在本機因 `core.autocrlf=true` 的 CRLF 簽出對 99 個未修改檔案一併失敗，屬既有環境問題（同 ticket 03 記載）。
- 完整 `vitest run` 出現已知 5 秒逾時浮動（`.scratch/test-infra-flake/issues/01-vitest-full-suite-timeout.md`，19 個檔案失敗皆為 timeout），涉及檔案逐檔重跑全數通過。
- `git merge integration/inspection-workbench`（tip `30ecf79`）→ 無衝突（上游僅 E2E spec 變更），合併後重跑上述後端、前端、typecheck 與 lint 驗證全數通過。
- 依指示略過 `pnpm test:e2e`（整合分支 E2E 基線由獨立分支修復中）。
