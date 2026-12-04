# 05: HEIC 顯示與上傳限制

**What to build:** 手機拍的 HEIC 照片上傳後，在畫布與檢視畫面都看得到；太大的檔案在上傳時就被明確拒絕，不會留下半成品。限制同時套用在測項素材與專案基本照片。

**Blocked by:** 03

**Status:** resolved

- [x] HEIC／HEIF 上傳後自動產生一份可顯示的 JPEG 副本，長邊上限 6000px；原始檔保留。
- [x] 圖片內容端點預設回傳可顯示副本，明確要求 original 時才回傳 HEIC 原檔。
- [x] 單檔超過 40MB 或長邊超過 12000px 時拒絕上傳，回傳可顯示的原因，且不留下半成品。
- [x] 專案基本照片套用相同限制，且不低於現行 20MB 的保護。
- [x] 尺寸檢查只讀取檔頭，不需要完整解碼才判斷能不能收。
- [x] 轉檔或產生副本失敗時，原始檔仍然可用，並回退到可取得的最佳內容。
- [x] 測試涵蓋：HEIC 上傳後取得 JPEG 內容、original 取得原檔、大小與長邊拒絕、專案照片限制、失敗回退。

## Red-first evidence

2026-12-04，`ticket/05-heic-limits`，先寫測試再實作。這批測試在票 03／04 的程式碼上執行：

```text
$ uv run --project backend pytest backend/tests/test_inspection_work_material_heic.py backend/tests/test_projects_photos.py::test_photo_dimension_cap_is_checked_from_the_header_and_leaves_no_staged_file

FAILED backend\tests\test_inspection_work_material_heic.py::test_heic_upload_serves_a_jpeg_display_copy_by_default
  AssertionError: assert False  ('image/heic'.startswith('image/jpeg'))
FAILED backend\tests\test_inspection_work_material_heic.py::test_heic_display_copy_caps_the_long_edge_at_6000px
  PIL.UnidentifiedImageError: cannot identify image file
FAILED backend\tests\test_inspection_work_material_heic.py::test_heic_thumbnail_is_served_for_the_canvas
  PIL.UnidentifiedImageError: cannot identify image file
FAILED backend\tests\test_inspection_work_material_heic.py::test_upload_rejects_a_file_over_40_megabytes_without_a_partial_file
  AttributeError: module '...material_storage.storage' has no attribute 'MAX_MATERIAL_BYTES'
FAILED backend\tests\test_inspection_work_material_heic.py::test_dimension_limit_is_checked_from_the_image_header_only
  AssertionError: ... assert 201 == 422  (12001px 檔頭被接受)
FAILED backend\tests\test_inspection_work_material_heic.py::test_display_generation_failure_falls_back_to_the_original
  AttributeError: ... has no attribute 'generate_display_copy'
FAILED backend\tests\test_projects_photos.py::test_photo_dimension_cap_is_checked_from_the_header_and_leaves_no_staged_file
  AttributeError: module 'uavshield.projects.photos' has no attribute 'MAX_PHOTO_LONG_EDGE'
7 failed in 10.92s
```

HEIC 檔頭可開啟但沒有註冊解碼器，這正是「瀏覽器看不到」的缺陷；專案照片的 12000px 上限與 40MB 常數則完全不存在。

40MB 的行為斷言另外做了突變檢查：暫時拿掉 `size > MAX_MATERIAL_BYTES` 分支後重跑，確認它會因超收而失敗（不是只靠常數斷言）：

```text
$ uv run --project backend pytest backend/tests/test_inspection_work_material_heic.py::test_upload_rejects_a_file_over_40_megabytes_without_a_partial_file
E       assert 201 == 413
E        +  where 201 = <Response [201 Created]>.status_code
1 failed in 13.72s
```

## Result

### 變更

- `backend/src/uavshield/image_pipeline.py`：匯入時註冊 pillow-heif 解碼器；新增 `long_edge_of`／`exceeds_long_edge`，只讀 `Image.open` 的檔頭尺寸，不 `load()` 像素；新增 `display_path`、`generate_display_copy`、`ensure_display_copy`（JPEG 品質 90、長邊上限 6000px、套用 EXIF 方向、暫存檔後 `os.replace`）；新增 `remove_derived`，同時清掉縮圖與顯示副本。衍生檔一律在原始檔旁 `.derived/`，原始檔不改寫。
- `backend/src/uavshield/inspection_work/material_storage/storage.py`：新增 `MAX_MATERIAL_BYTES = 40MB`。
- `backend/src/uavshield/inspection_work/service.py`：素材上傳完成串流後檢查 40MB，照片再以檔頭檢查 12000px 長邊；超出時在 promote 前拋錯，`finally` 丟棄 `.pending` 暫存檔，不留半成品。HEIC 照片上傳、還原、複製後都補產生縮圖與顯示副本；刪除、永久刪除、替換時以 `remove_derived` 清掉衍生檔。
- `backend/src/uavshield/inspection_work/router.py`：`material_too_large`（413）與 `material_dimensions_too_large`（422）錯誤對應；內容端點 `variant` 改為 `original | display | thumb`，預設 `display`。
- `backend/src/uavshield/projects/photos.py`、`service.py`、`router.py`：保留 20MB 上限，新增 `MAX_PHOTO_LONG_EDGE` 與 `photo_dimensions_too_large`（422）；尺寸在寫入 `.pending-photos` 前以 bytes 檔頭檢查。專案照片內容端點同樣預設 `display`（JPEG／PNG 沒有顯示副本時回傳原檔）。
- `frontend/src/i18n/zh-TW.ts`：新增 `errors.inspectionWork.materialTooLarge`、`materialDimensionsTooLarge`、`errors.photos.dimensionsTooLarge`。
- `frontend/src/api/inspectionWork.ts`、`frontend/src/api/generated.ts`：內容網址 variant 型別加入 `display`，預設不帶參數（後端即 display）；OpenAPI 型別重新產生。
- 測試：新增 `backend/tests/test_inspection_work_material_heic.py`（7 個），並在 `backend/tests/test_projects_photos.py` 補專案照片長邊上限。

### 指令與結果

於合併 `image-pipeline-and-editor`（含票 08）後重跑：

```text
$ uv run --project backend pytest
617 passed in 420.58s (0:07:00)

$ uv run --project backend ruff check backend
All checks passed!

$ uv run --project backend ruff format --check backend
116 files already formatted

$ uv run --project backend pyright --project backend
0 errors, 0 warnings, 0 informations

$ pnpm api:types:check
exit=0

$ pnpm lint:frontend
eslint .（無錯誤）
prettier --check . All matched files use Prettier code style!

$ pnpm --filter uavshield-frontend typecheck
tsc --noEmit（無錯誤）

$ pnpm build
vite build ✓ built in 15.48s
（僅有既有的大 chunk 警告）
```

合併前的同樹結果為 `615 passed`；合併後多出的兩個測試來自票 08。
`pnpm api:types:check` 在 `generated.ts` 重新產生並提交後通過；未提交前它會如預期以 diff 失敗。

### 已知限制

- 40MB 檢查在串流寫入 `.pending` 暫存檔之後才判定；暫存檔會刪除、不會 promote，因此沒有半成品，但沒有在傳輸中途斷線以節省磁碟 I/O。
- 顯示副本只套用在接受 HEIC／HEIF 的檢測素材。專案基本照片仍只接受 JPEG／PNG，本票只為它加上 12000px 長邊限制。
- 尚未處理 HTTP 快取、ETag／304 與版本化網址（票 06）。
- `pillow-heif` 型別資訊不完整，`register_heif_opener` 與測試的 HEIC 編碼各有一次針對 `reportUnknownMemberType` 的 pyright ignore。
- 顯示副本是 JPEG（無 alpha）；帶透明度的 HEIC 會轉成不透明 RGB。

## Comments

2026-12-04：合併並驗證（整合分支 1f8eccd；後端全套 617 passed；HEIC 預設回 JPEG、40MB 與 12000px 限制、專案照片 20MB 保留）。標為 resolved。
