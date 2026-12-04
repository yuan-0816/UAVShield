# 03: 新上傳照片的畫布縮圖改用小圖

**What to build:** 上傳一張手機照片到測項素材後，畫布上的圖組縮圖用長邊 480px 的小圖顯示；開作業不再為了 52px 的縮圖下載整張原圖。原始檔保留，編輯器與下載仍取得原圖。

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] 上傳成功後自動產生長邊 480px、WebP 品質 80、已套用 EXIF 方向的縮圖；原始檔不改名、不改內容。
- [x] 圖片內容端點可以用縮圖變體取得該檔案；縮圖不存在時回退原圖，不顯示空白。
- [x] 畫布上未編輯與已編輯的圖組縮圖都使用縮圖；編輯器、下載與「檢視」使用原圖。
- [ ] 縮圖被視為可重建的衍生資料，刪掉後能由原圖重建，不影響任何正式資料。
- [x] 後端測試涵蓋：縮圖尺寸與格式、EXIF 方向、縮圖不存在時的回退。
- [x] 前端測試涵蓋：畫布縮圖網址指向縮圖變體，編輯器仍指向原圖。

## Red-first evidence

先寫測試，尚未安裝 Pillow 與尚未實作縮圖時執行。

```text
$ uv run --project backend pytest backend/tests/test_inspection_work_material_thumbnail.py

backend\tests\test_inspection_work_material_thumbnail.py:16: in <module>
    from PIL import Image
E   ModuleNotFoundError: No module named 'PIL'
=========================== short test summary info ===========================
ERROR backend/tests/test_inspection_work_material_thumbnail.py
1 error in 6.11s
```

加入 `pillow>=13`、`pillow-heif>=1.9` 並 `uv lock` / `uv sync` 後，功能仍未實作，五個測試全部失敗：

```text
$ uv run --project backend pytest backend/tests/test_inspection_work_material_thumbnail.py

FAILED backend\tests\test_inspection_work_material_thumbnail.py::test_upload_generates_a_480px_long_edge_webp_thumbnail
  AssertionError: 'image/jpeg'.startswith('image/webp')
FAILED backend\tests\test_inspection_work_material_thumbnail.py::test_thumbnail_applies_the_exif_orientation
  assert (1600, 900) == (270, 480)
FAILED backend\tests\test_inspection_work_material_thumbnail.py::test_derived_thumbnail_is_not_picked_up_by_a_material_scan
  AssertionError: assert False  (photos/.derived is_dir)
FAILED backend\tests\test_inspection_work_material_thumbnail.py::test_upload_succeeds_and_thumb_falls_back_when_processing_fails
  ModuleNotFoundError: No module named 'uavshield.image_pipeline'
FAILED backend\tests\test_inspection_work_material_thumbnail.py::test_missing_or_corrupt_thumbnail_falls_back_to_the_original
  FileNotFoundError: photos/.derived
5 failed in 10.65s
```

前端測試在元件仍用原圖網址時失敗：

```text
$ pnpm --filter uavshield-frontend exec vitest run src/pages/ProjectInspectionWorkFigures.test.tsx -t "圖組縮圖"

FAIL src/pages/ProjectInspectionWorkFigures.test.tsx > 圖組縮圖 > 未編輯與已編輯的畫布縮圖都使用縮圖變體
AssertionError: expected '/api/inspection-work/materials/photo-…' to contain 'variant=thumb'
Expected: "variant=thumb"
Received: "/api/inspection-work/materials/photo-1/content"
Tests  1 failed | 16 skipped (17)
```

修正後同一批測試通過：

```text
$ uv run --project backend pytest backend/tests/test_inspection_work_material_thumbnail.py
5 passed in 5.03s

$ pnpm --filter uavshield-frontend exec vitest run src/pages/ProjectInspectionWorkFigures.test.tsx
Test Files  1 passed (1)
Tests  17 passed (17)

$ pnpm --filter uavshield-frontend exec vitest run src/pages/ProjectInspectionWorkImageEditor.test.tsx
Test Files  1 passed (1)
Tests  9 passed (9)
```

## Result

### 變更

- `backend/src/uavshield/image_pipeline.py`（新增）：共用的衍生圖片模組。`thumbnail_path` 將縮圖放在原始檔同層的 `.derived/`；`generate_thumbnail` 以 Pillow 開啟、`ImageOps.exif_transpose` 套用 EXIF 方向、長邊縮到 480px，儲存成 WebP 品質 80。先寫入同目錄暫存檔再 `os.replace`，失敗會清掉暫存檔。目錄在成功解碼後才建立，處理失敗不留空目錄。`try_generate_thumbnail` 吞掉所有影像處理例外。
- `backend/src/uavshield/inspection_work/service.py`：上傳照片在專案資料寫入成功後呼叫 `try_generate_thumbnail`；處理失敗不影響上傳結果。內容查詢新增 `variant` 參數，`thumb` 且衍生檔存在時回傳 WebP，否則回傳原圖。
- `backend/src/uavshield/inspection_work/router.py`：內容端點新增 `variant: Literal["original", "thumb"] = "original"` 查詢參數。
- `backend/pyproject.toml`、`backend/uv.lock`：加入 `pillow>=13`、`pillow-heif>=1.9`（實際解析為 pillow 13.0.0、pillow-heif 1.9.0）。
- `frontend/src/api/inspectionWork.ts`：`inspectionMaterialContentUrl` 新增 variant 參數，預設 `original` 不帶查詢參數，`thumb` 才加 `variant=thumb`。
- `frontend/src/pages/inspectionFigureNumbers.ts`、`InspectionNodeFigures.tsx`：`FigureActions` 新增 `thumbnailUrl`；未編輯的 `<img>` 與已編輯的 SVG `<image>` 都改用縮圖。
- `frontend/src/pages/ProjectInspectionWorkTab.tsx`：畫布縮圖走 `thumbnailUrl`（thumb），編輯器仍走 `contentUrl`（original）。
- `frontend/src/api/generated.ts`：由 OpenAPI 重新產生，新增 `variant?: "original" | "thumb"`。
- 測試新增 `backend/tests/test_inspection_work_material_thumbnail.py`，並在 `ProjectInspectionWorkFigures.test.tsx`、`ProjectInspectionWorkImageEditor.test.tsx` 補上縮圖變體斷言。

### 指令與結果

```text
$ pnpm install
Done in 41.5s using pnpm v10.33.2

$ uv lock --project backend && uv sync --project backend
Added pillow v13.0.0
Added pillow-heif v1.9.0

$ uv run --project backend pytest backend
593 passed in 264.50s (0:04:24)

$ uv run --project backend ruff check backend && uv run --project backend ruff format --check backend
All checks passed!
113 files already formatted

$ uv run --project backend pyright --project backend
0 errors, 0 warnings, 0 informations

$ pnpm lint:frontend
eslint .  （無錯誤）
prettier --check .  All matched files use Prettier code style!

$ pnpm --filter uavshield-frontend typecheck
tsc --noEmit  （無錯誤）

$ pnpm build
vite build  ✓ 3317 modules transformed，built in 15.13s
（僅有既有的大 chunk 警告）
```

逐檔前端測試：

```text
$ pnpm --filter uavshield-frontend exec vitest run src/pages/ProjectInspectionWorkFigures.test.tsx
17 passed

$ pnpm --filter uavshield-frontend exec vitest run src/pages/ProjectInspectionWorkImageEditor.test.tsx
9 passed
```

### 已知限制

- 本票不處理既有照片的 lazy 產生；刪掉 `.derived/` 後，內容端點會回退原圖，重建要等票 04 或下一次上傳。因此「刪掉後能由原圖重建」的勾選項保留未勾。
- HEIC／HEIF 尚未註冊 pillow-heif 解碼器（票 05）；現在這類上傳會產生不了縮圖，內容端點回退原圖，不會空白或上傳失敗。
- 尚未處理快取、ETag/304 與版本化網址（票 06）。
- 刪除、還原、複製素材時不會同步移除或重建衍生檔（票 04）。目前複製後的新素材沒有縮圖，會回退原圖。
- 畫布縮圖現在固定請求 `variant=thumb`；縮圖不存在時由後端回退，因此前端不需要偵測格式。

## Comments

2026-12-04：合併並驗證（整合分支 dac97e7；後端 thumbnail 測試 38 passed、figures 17 passed、image editor 9 passed）。標為 resolved。
