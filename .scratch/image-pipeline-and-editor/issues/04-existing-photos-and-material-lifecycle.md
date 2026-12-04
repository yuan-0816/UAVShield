# 04: 既有照片與素材生命週期

**What to build:** 既有專案不需要重新上傳；第一次顯示照片時自動補上縮圖。照片被移入回收區、還原、永久刪除或複製到其他檢測對象後，縮圖與原圖仍然一致，不會出現孤兒檔或拿錯圖。

**Blocked by:** 03

**Status:** resolved

- [ ] 沒有縮圖的既有照片第一次被顯示時自動產生；同一個檔案不會重複併發產生。
- [ ] 產生失敗時回退原圖並可重試，不讓圖片變成空白或壞掉。
- [ ] 照片移入回收區或永久刪除後，不留下可被其他照片使用的孤兒縮圖。
- [ ] 還原或跨檢測對象複製後，縮圖可用且對應正確的原圖。
- [ ] 專案基本照片替換或移除後，舊縮圖不會繼續被當成新照片顯示。
- [ ] 縮圖目錄不出現在素材清單、回收區、專案資料夾或報告圖片來源。
- [ ] 測試涵蓋：既有專案補圖、併發只產生一次、失敗回退、刪除與永久刪除、還原、複製、替換專案照片。

## Red-first evidence

新測試檔 `backend/tests/test_inspection_work_material_lifecycle.py` 與 `backend/tests/test_projects_photo_lifecycle.py`，每個切片先寫測試、確認失敗，再補實作。

1. 既有照片 lazy 產生、失敗回退後重試、併發只產生一次

```text
$ uv run --project backend pytest backend/tests/test_inspection_work_material_lifecycle.py -q
FFF                                                                      [100%]
FAILED ...::test_existing_photo_gets_a_thumbnail_on_first_request
  assert response.headers["content-type"].startswith("image/webp")
  AssertionError: 'image/jpeg'
FAILED ...::test_failed_lazy_generation_falls_back_and_can_be_retried
  assert retried.headers["content-type"].startswith("image/webp")
  AssertionError: 'image/jpeg'
FAILED ...::test_concurrent_thumbnail_requests_generate_only_once
  assert response.headers["content-type"].startswith("image/webp")
  AssertionError: 'image/jpeg'
```

2. 刪除與永久刪除清理

```text
$ uv run --project backend pytest backend/tests/test_inspection_work_material_lifecycle.py -q
...FF                                                                    [100%]
FAILED ...::test_delete_moves_the_original_and_drops_its_thumbnail
  assert not thumbnail_file(project, material_id).exists()
  AssertionError: assert not True
FAILED ...::test_purge_removes_a_leftover_thumbnail_from_an_older_project
  assert not thumbnail_file(project, material_id).exists()
  AssertionError: assert not True
```

3. 還原與跨檢測對象複製重新產生縮圖

```text
$ uv run --project backend pytest backend/tests/test_inspection_work_material_lifecycle.py -q
.....FF                                                                  [100%]
FAILED ...::test_restore_regenerates_the_thumbnail_for_the_restored_original
  assert thumbnail_file(project, material_id).is_file()
  AssertionError: assert False
FAILED ...::test_cross_target_copy_gets_its_own_thumbnail_for_the_copied_original
  assert material_thumbnail(project, "6.1.2", "GCS", copy_id).is_file()
  AssertionError: assert False
```

4. 專案基本照片 lazy 縮圖、替換不拿舊圖、移除後不留孤兒

```text
$ uv run --project backend pytest backend/tests/test_projects_photo_lifecycle.py -q
FFF                                                                      [100%]
FAILED ...::test_project_photo_preview_generates_a_thumbnail_on_first_request
  assert response.headers["content-type"].startswith("image/webp")
  AssertionError: 'image/jpeg'
FAILED ...::test_replacing_a_project_photo_never_serves_the_old_thumbnail
  assert (1600, 900) == (480, 270)
FAILED ...::test_removing_a_project_photo_drops_its_thumbnail
  assert project_thumbnail(project).is_file()
  AssertionError: assert False
```

5. 既有票 03 測試的語意已被票 04 取代：縮圖缺失時不再回退原圖，而是 lazy 重產；保留「原圖損壞時回退原圖」的斷言。

```text
$ uv run --project backend pytest backend/tests/test_inspection_work_material_thumbnail.py -q
....F                                                                    [100%]
FAILED ...::test_missing_or_corrupt_thumbnail_falls_back_to_the_original
  assert thumbnail.content == original
  AssertionError: assert b'RIFF...' == b'\xff\xd8\xff...'
```

## Result

### 變更

- `backend/src/uavshield/image_pipeline.py`
  - 新增 `ensure_thumbnail`：缺檔或比原圖舊時 lazy 產生，每個原圖一把 in-process 鎖，併發請求只解碼一次；失敗回傳 `None`，後續請求可重試。
  - 新增 `remove_thumbnail`：刪除單一原圖的衍生檔，並在目錄空了之後移除 `.derived`。
- `backend/src/uavshield/inspection_work/service.py`
  - `material_content(..., variant="thumb")` 改用 `ensure_thumbnail`，既有素材第一次被要求縮圖時補上。
  - 上傳、還原、複製改用 `ensure_thumbnail`，讓產生流程共用同一把鎖。
  - 移入回收區、永久刪除時移除衍生檔；永久刪除也會清掉舊專案留下的孤兒。
- `backend/src/uavshield/projects/service.py`
  - 專案基本照片的 `photo_content_path` 支援 `variant="thumb"`，第一次請求時 lazy 產生。
  - 替換或移除照片時先刪除舊衍生檔，避免同槽位換副檔名後仍拿到舊圖。
- `backend/src/uavshield/projects/router.py`
  - `/api/projects/photos/content` 新增選用 `variant=original|thumb`。
- `frontend/src/api/generated.ts`
  - 由 `pnpm api:types` 重新產生，只新增上述選用參數。
- `backend/tests/test_inspection_work_material_lifecycle.py`（新增）
  - 既有素材 lazy 補圖、併發只產生一次、失敗回退與重試、刪除與永久刪除清理、還原重產、跨目標複製、lazy 產生後掃描仍排除衍生目錄。
- `backend/tests/test_projects_photo_lifecycle.py`（新增）
  - 專案照片第一次請求產生縮圖、替換後不拿舊縮圖、移除後不留孤兒。
- `backend/tests/test_inspection_work_material_thumbnail.py`
  - 更新票 03 已過時的「缺縮圖回退原圖」斷言為「缺縮圖 lazy 重產」，保留原圖損壞時回退。

### 指令與結果

```text
$ uv run --project backend pytest
（合併 image-pipeline-and-editor 後）607 passed in 410.93s (0:06:50)

$ uv run --project backend ruff check backend
All checks passed!

$ uv run --project backend ruff format --check backend
115 files already formatted

$ uv run --project backend pyright --project backend
0 errors, 0 warnings, 0 informations

$ pnpm lint:frontend
All matched files use Prettier code style!
（eslint 無錯誤）

$ pnpm --filter uavshield-frontend typecheck
tsc --noEmit 無錯誤

$ pnpm api:types
openapi-typescript 7.13.0：.openapi.json → src/api/generated.ts

$ pnpm api:types:check
重新產生後 git diff 無變動（退出碼 0）
```

### 已知限制

- 併發鎖是單一 backend process 內的執行緒鎖；目前本機版只跑一個 process，符合現況。多 process 部署需改用跨 process 檔案鎖。
- 縮圖新鮮度以原圖與衍生檔的 mtime 比較，替換與刪除時也會主動清除；若外部工具直接覆寫原檔且保留更舊的 mtime，仍可能被判為新鮮，需靠刪除 `.derived` 重建。
- HEIC 顯示副本與上傳限制屬票 05；HTTP 快取與版本化網址屬票 06，尚未實作。
- 報告產生器在本分支不存在；衍生目錄只透過 content variant 提供，不會被任何列舉或圖片來源收集。素材掃描、回收區與專案照片對應也都只讀原圖或 metadata。
- 前端專案照片預覽仍請求 original；後端已支援 `variant=thumb`，切換預覽來源留給票 09。
- 專案資料夾沒有獨立的檔案列舉端點；`.derived` 只存在於 `project-information/<group>/` 下，不會出現在 `photos` 對應或專案開啟結果。

## Comments

2026-12-04：合併並驗證（整合分支 5909f3b；後端全套 607 passed，含 lazy 補圖、刪除還原複製與專案照片生命週期）。標為 resolved。
