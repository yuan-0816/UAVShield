# 15 — 完成大型批次上傳與檔案室同步

**What to build:** 讓檢測人員一次選取大量或大型照片與檔案，以受控佇列逐檔查看進度、部分成功及重試，並能同步外部檢測工具直接寫入檔案室的 Raw data。

**Blocked by:** 14 — 建立檢測對象素材區與單檔上傳

**Status:** resolved

- [x] 單次選取數量不設產品上限，前端以佇列逐一或少量並行處理，不因大量素材失去回應。
- [x] 每個項目分別顯示等待、上傳中、成功或失敗及可辨識進度。
- [x] 不設定固定單檔大小上限；前後端不把完整大型檔案一次載入記憶體。
- [x] 批次採部分成功，已成功素材立即保留，其他失敗不回復整批。
- [x] 失敗項目顯示原因並可重新上傳完整檔案；第二版不支援斷點續傳。
- [x] 未完整寫入的暫存檔及中繼資料清除，不得登記或顯示為正式素材。
- [x] 專案素材不設定總容量上限或容量儀表板；磁碟不足時須明確失敗。
- [x] 開啟檔案室時自動掃描一次合法實體目錄，將未登記檔案加入清單。
- [x] 檔案室提供重新整理操作，供外部工具新增檔案後主動同步。
- [x] 已登記檔案找不到時保留中繼資料並標示檔案遺失，不阻擋完成檢測。
- [x] 確認遺失後從一般清單隱藏，但可從已確認遺失篩選重新查看歷史資訊。
- [x] 測試涵蓋大型串流、混合格式、部分失敗、重試、暫存清除、外部新增及外部刪除。

## Answer

### 實作

- 後端（檔案邏輯仍集中在 `material_storage` 子模組）：
  - `backend/src/uavshield/inspection_work/material_storage/scan.py`：`scan_target_folder` 只遍歷單一測項＋對象的 `photos`／`files` 實體目錄，略過 `.pending`、子目錄與點字頭暫存檔；照片桶以內容 magic bytes 判斷是否為照片，其餘一律為檔案。
  - `backend/src/uavshield/inspection_work/service.py`：`scan_materials` 註冊外部新增檔（沿用序號、顯示名稱與原子寫入）、把已登記但實體消失的素材標示 `missing`（保留中繼資料，檔案回歸時復原 `normal`，`missing_confirmed` 保持不變）；`confirm_material_missing` 只允許對 `missing`／`missing_confirmed` 執行，素材仍存在時回 422 `material_not_missing`。
  - `backend/src/uavshield/inspection_work/router.py`：新增 `POST /api/inspection-work/materials/scan` 與 `POST /api/inspection-work/materials/confirm-missing`；錯誤映射加入 `MaterialNotMissingError`。
- 前端（`frontend/src/pages/ProjectInspectionWorkMaterials.tsx`）：
  - 批次佇列：`multiple` 選取不設上限，受控並行 2（`UPLOAD_CONCURRENCY`），每項顯示等待／上傳中百分比＋進度條／上傳成功／失敗；失敗項目 inline 顯示原因並提供「重新上傳」（重新送出完整檔案，無斷點續傳）；單項失敗不影響已成功項目。
  - 檔案室同步：開啟素材區自動掃描一次（掃描完成後才啟用清單查詢，避免舊讀回覆覆寫），另提供「重新整理」按鈕；掃描或清單失敗顯示於素材區範圍內。
  - 遺失管理：`presence` 標籤（檔案遺失／已確認遺失）、「確認遺失」按鈕，以及「一般清單／已確認遺失」篩選；已確認遺失從一般清單隱藏、可由篩選重新查看。
  - 中斷處理：切換測項／對象或離開素材區時以 `AbortController` 中斷傳輸中的上傳與掃描，後端既有 `finally discard` 清除未完成暫存。
- `frontend/src/api/inspectionWork.ts`：`scanInspectionMaterials`、`confirmInspectionMaterialMissing`、上傳加入 `signal`；`frontend/src/i18n/zh-TW.ts` 追加繁體中文鍵；`frontend/src/api/generated.ts` 以 `pnpm api:types` 重新產生。

### 關鍵路徑

- `backend/src/uavshield/inspection_work/material_storage/scan.py`
- `backend/src/uavshield/inspection_work/{service,router,models}.py`
- `backend/tests/test_inspection_work_file_room_sync.py`（9 個測試）
- `frontend/src/pages/ProjectInspectionWorkMaterials.{tsx,test.tsx}`
- `frontend/src/api/inspectionWork.ts`、`frontend/src/i18n/zh-TW.ts`

### 驗證

- `uv run --project backend pytest backend` → 382 passed（含併入 integration 後）
- `uv run --project backend pytest backend/tests/test_inspection_work_file_room_sync.py` → 9 passed（大型串流、混合格式部分失敗與重試、暫存清除、外部新增、外部刪除與遺失確認、OpenAPI）
- `uv run --project backend ruff check backend`、`ruff format --check backend`、`pyright --project backend` → 通過
- `pnpm api:types:check` → 通過
- `pnpm --filter uavshield-frontend lint`、`typecheck` → 通過
- Vitest 逐檔：`ProjectInspectionWorkMaterials.test.tsx` 9 passed；`ProjectInspectionWorkTab`＋`TabNavigation`＋`Mode`＋`Canvas`＋`ProjectToolsTab`＋`ProjectWorkspaceNavigation` 合計 54 passed。七檔同跑時 `Mode` 出現已知 5 秒逾時浮動（`docs/engineering/testing.md`），單獨重跑 6 passed。
- 未執行 `pnpm test:e2e`（依指示保留 integration 既有綠燈；本票未修改任何 e2e spec）。
- 本機 `prettier --check .` 全檔失敗為 `core.autocrlf` 換行環境問題；以 `--end-of-line crlf` 檢查本票接觸檔案通過。

### 合併

- 已合併 `integration/inspection-workbench`（0c3aed3，含票 05 與 13），解決 `inspection_work/router.py` import 衝突（保留雙方端點與模型匯入）。
- `ProjectInspectionWorkCanvas.test.tsx`（票 05）的 fetch mock 原本把所有 POST 當成畫布命令，加入 materials 分支隔離掃描請求，避免掃描污染命令記錄與 revision。
