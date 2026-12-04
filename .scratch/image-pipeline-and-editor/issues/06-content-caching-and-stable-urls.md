# 06: 重開作業不再重新下載

**What to build:** 重新開啟同一個作業時，圖片會向伺服器確認有沒有變更；沒變更就不重新傳輸。縮圖可以長期快取，專案照片不再因為儲存其他欄位就全部換網址。

**Blocked by:** 03, 05

**Status:** resolved

- [ ] 圖片內容端點支援條件請求，檔案未變更時回 304 且沒有內容主體。
- [ ] 縮圖與顯示副本使用帶版本的網址，可長期快取；版本只在該檔案內容變更時改變。
- [ ] 原圖使用需要重新驗證的快取策略，替換檔案後不會顯示舊圖。
- [ ] 專案資訊照片移除「每次存檔全部換網址」的行為；只有該張照片變更時版本才變。
- [ ] 畫布縮圖與專案照片預覽在資料未變更時，重新載入使用相同網址並命中快取。
- [ ] 測試涵蓋：304、快取標頭、版本改變後重新下載、無關存檔後照片網址不變。
- [ ] 量測時確認暖啟動不再重複傳輸原圖。

## Red-first evidence

Backend HTTP tests were written before any production change and failed on the
missing validators, cache headers and versions:

```
uv run --project backend pytest backend/tests/test_content_caching.py -q
...
FAILED backend/tests/test_content_caching.py::test_thumbnail_response_is_long_lived_and_versioned
FAILED backend/tests/test_content_caching.py::test_original_response_asks_the_browser_to_revalidate
FAILED backend/tests/test_content_caching.py::test_matching_etag_returns_304_without_a_body
FAILED backend/tests/test_content_caching.py::test_matching_if_modified_since_returns_304_without_a_body
FAILED backend/tests/test_content_caching.py::test_material_list_publishes_a_stable_content_version
FAILED backend/tests/test_content_caching.py::test_replacing_the_original_changes_the_version_and_revalidates_the_thumbnail
FAILED backend/tests/test_content_caching.py::test_project_information_publishes_a_per_photo_version
FAILED backend/tests/test_content_caching.py::test_unrelated_project_save_keeps_the_same_photo_version
FAILED backend/tests/test_content_caching.py::test_replacing_one_project_photo_changes_only_that_photo_version
FAILED backend/tests/test_content_caching.py::test_project_photo_content_returns_304_on_a_matching_etag
FAILED backend/tests/test_content_caching.py::test_project_photo_original_revalidates_after_replacement
11 failed
```

Representative assertions were `KeyError: 'cache-control'`, `assert 200 == 304`,
and `KeyError: 'photo_versions'`.

Frontend tests were updated before the URL builders changed:

```
pnpm --filter uavshield-frontend exec vitest run src/pages/ProjectWorkspacePhotos.test.tsx
Test Files  1 failed (1)
     Tests  3 failed | 6 passed (9)
```

The failing assertions were the missing `v=version-1` parameter, the URL
changing after an unrelated save, and the preview not adopting `version-2`.

## Result

### Changes

- `backend/src/uavshield/http_cache.py` (new): builds a stat-derived ETag and
  Last-Modified, honors `If-None-Match` before `If-Modified-Since`, returns 304
  with no body on a hit, and adds the cache policy to 200 responses.
- `backend/src/uavshield/image_pipeline.py`: `content_version(path)` derives a
  token from modification time and size; it never hashes the original on list
  requests.
- Both content endpoints (`inspection-work/materials/content` and
  `projects/photos/content`) now use conditional responses. Photo `thumb` and
  `display` variants are `public, max-age=31536000, immutable`; `original` and
  non-photo files use `no-cache`.
- Material list records expose `content_version`; project open and save expose
  `photo_versions` per group and slot. Versions are read from the physical file,
  so an unrelated save keeps every unchanged photo's version.
- Frontend builds `?v=<content_version>` URLs for canvas thumbnail/display and
  project photo previews. The project-wide `photoNonce` and its increment after
  every save were removed; only versions returned by the backend move a URL.
- Tests: `backend/tests/test_content_caching.py` (new, 11 tests) plus updated
  `ProjectWorkspacePhotos.test.tsx` and `ProjectInspectionWorkImageEditor.test.tsx`.

### Verification

- `uv run --project backend pytest backend`: 628 passed in 415.36s. The
  pre-existing threaded ingress test failed twice with a uvicorn startup error
  before passing on a rerun; it does not touch image content.
- `uv run --project backend ruff check backend`: all checks passed.
- `uv run --project backend ruff format --check backend`: 118 files already
  formatted.
- `uv run --project backend pyright --project backend`: 0 errors, 0 warnings.
- `pnpm --filter uavshield-frontend exec vitest run src/pages/ProjectWorkspacePhotos.test.tsx`:
  9 passed.
- `pnpm --filter uavshield-frontend exec vitest run src/pages/ProjectInspectionWorkImageEditor.test.tsx`:
  9 passed.
- `pnpm --filter uavshield-frontend exec vitest run src/pages/ProjectInspectionWorkTab.test.tsx`:
  16 passed.
- `pnpm --filter uavshield-frontend exec vitest run src/pages/ProjectInspectionWorkMaterials.test.tsx`:
  16 passed.
- `npx tsc --noEmit`: passed.
- `pnpm api:types:check`: regenerates exactly the committed `generated.ts`
  (checked after commit); the only diff before commit was this ticket's new
  fields, as expected.
- `pnpm build`: passed (existing chunk-size warning only).
- `pnpm lint`: backend and frontend passed, including Prettier.

After merging `image-pipeline-and-editor` (which now contains ticket 09), the
same checks were repeated: backend `635 passed in 484.98s`, ruff check and
format clean, pyright 0 errors, `npx tsc --noEmit` clean, `pnpm build` passed,
`pnpm lint` passed, and `ProjectWorkspacePhotos`, `ProjectWorkspacePhotoEditor`,
`ProjectInspectionWorkImageEditor` and `ProjectWorkspacePage` Vitest files each
passed on their own. Ticket 09's per-slot edit state and its `photo_edits`
payload were kept unchanged; project photo previews now use the thumbnail
variant with the per-photo content version.

### Known limitations

- The version uses modification time plus size, not a content hash. A file
  rewritten with identical bytes and a new mtime changes its URL unnecessarily,
  but never serves stale bytes.
- Versioned thumbnail URLs assume the derived thumbnail is regenerated from the
  same original; replacing the original changes the version and therefore the
  thumbnail URL.
- The warm-start transfer measurement stays in ticket 10; this ticket only
  makes conditional requests and long-lived cacheable URLs available.
- Ticket 09's project photo edit state was not touched; `photo_versions` is
  additive to the existing photo payload.

## Comments

2026-12-04：合併並驗證（整合分支 370da06；後端全套 635 passed；304、快取標頭、版本化網址與專案照片穩定網址）。標為 resolved。
