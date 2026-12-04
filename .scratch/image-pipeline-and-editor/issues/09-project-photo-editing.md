# 09: 專案資訊照片可編輯並自動儲存

**What to build:** 專案資訊的 UAV、GCS 與 ENV 照片可以點擊直接開啟編輯器，裁切與標註後自動儲存；重新載入專案仍看得到編輯結果。原始照片不變，其他尚未完成的專案欄位不受影響。

**Blocked by:** 07, 08

**Status:** resolved

- [ ] 點專案照片預覽即開啟編輯器；原本的替換與移除按鈕保留。
- [ ] 每個照片組與槽位保存自己的編輯狀態，與既有檔名並存；舊專案沒有編輯狀態時視為未編輯。
- [ ] 編輯狀態沿用測項證據照片的幾何模型，座標以原圖像素為基準。
- [ ] 放手後約 600ms 自動儲存該張照片的編輯狀態；只寫入這一張，不把其他未完成的專案欄位一起寫入。
- [ ] 寫入使用不會留下半成品的方式；失敗時顯示可重試的錯誤，不靜默遺失。
- [ ] 關閉編輯器後預覽立即反映最新狀態，重新載入專案後仍保留。
- [ ] 重設回原圖只清除該槽位的編輯狀態，不動原始檔與其他照片。
- [ ] 報告輸出與合成圖檔不在本票；未來輸出時使用同一份編輯狀態。
- [ ] 測試涵蓋：單張狀態往返與正規化、槽位或照片不存在、自動儲存不影響其他欄位、重設、失敗重試、舊專案行為。

## Result

2026-12-04 完成票 09；分支 `ticket/09-project-photos`，整合分支 `image-pipeline-and-editor`（`619cc99`）。

### 變更

- 後端 `projects/models.py`：專案文件與開啟回應新增 `photo_edits`（照片組 -> 槽位 -> `ImageEditState`），舊專案沒有這個鍵時預設空物件，讀取即視為未編輯；新增單張編輯請求／回應模型。
- 後端 `projects/service.py`：新增 `save_photo_edit`，只改指定槽位的編輯狀態並以既有的 `write_json`（暫存檔加 `os.replace`）原子寫入；驗證槽位存在、照片存在、幾何與 200 標註上限，成功回傳正規化後的狀態，`edit: null` 只清除該槽位。整頁儲存保留其他槽位狀態，替換或移除照片時只清除被動到的槽位。
- 後端 `projects/router.py`：新增 `PUT /api/projects/photos/edit`，槽位不存在、照片不存在、狀態不合法與寫入失敗分別回傳可辨識的錯誤碼。
- 前端 `api/projects.ts`、`api/generated.ts`：新增 `savePhotoEdit`；`photoContentUrl` 區分 `original` 與 `thumb`。
- 前端 `ProjectWorkspacePhotos.tsx`：照片預覽改成開啟編輯器的按鈕，預覽載入縮圖並以既有幾何模型投影裁切與標註；有編輯狀態時顯示重設按鈕；替換與移除按鈕保留。
- 前端 `ProjectWorkspacePage.tsx`：沿用 `InspectionImageEditor`，不再另做第二支編輯器；手勢結束後 600ms 去抖，只呼叫單張端點；關閉前等待最後一次儲存，失敗留在編輯器並提供重試；預覽即時套用本地狀態，重設只清該槽位，整頁儲存成功後同步後端狀態。
- 前端 `i18n/zh-TW.ts`、`styles.css`：新增編輯、重設與錯誤文案，以及預覽按鈕樣式。
- 測試：`backend/tests/test_project_photo_edits.py` 涵蓋往返與正規化、槽位／照片不存在、200 上限、原子寫入失敗、只寫單一槽位、舊專案預設、整頁儲存清除規則；`frontend/src/pages/ProjectWorkspacePhotoEditor.test.tsx` 涵蓋點擊開啟、縮圖／原圖變體、600ms 去抖、預覽更新、重新載入保留、重設與失敗重試。

### 指令與結果

- `pnpm install --frozen-lockfile`：完成（1m 14.6s）。
- `uv run --project backend pytest`：616 passed（430.55s）。
- `uv run --project backend pytest tests/test_project_photo_edits.py -q`：7 passed。
- `uv run --project backend ruff check backend`：All checks passed。
- `uv run --project backend ruff format --check backend`：116 files already formatted。
- `uv run --project backend pyright --project backend`：0 errors, 0 warnings, 0 informations。
- `cd frontend; npx vitest run src/pages/ProjectWorkspacePhotoEditor.test.tsx`：6 passed。
- `cd frontend; npx vitest run src/pages/ProjectWorkspacePhotos.test.tsx`：7 passed。
- `cd frontend; npx vitest run src/pages/ProjectWorkspacePage.test.tsx`：12 passed。
- `cd frontend; npx vitest run src/pages/ProjectWorkspaceUploadClose.test.tsx`：1 passed。
- `cd frontend; npx tsc --noEmit`：通過（無輸出）。
- `pnpm api:types:check`：通過（暫存產生檔後重跑，無差異）。
- `pnpm build`：通過（16.79s，僅既有 chunk 大小警告）。
- `pnpm lint`：通過（backend ruff 與 frontend eslint、prettier）。
- `$env:PLAYWRIGHT_PORT="8124"; cd frontend; npx playwright test e2e/project-open-save.spec.ts e2e/project-atomic-save.spec.ts`：5 passed（27.6s）。

### 合併後重跑

- 合併 `image-pipeline-and-editor`（tip `1f8eccd`，含票 05）後僅 `router.py` 匯入清單衝突，保留兩邊的錯誤型別後解決。合併提交 `89cdca3`。
- `uv run --project backend pytest`：624 passed（337.98s）。
- `uv run --project backend pytest tests/test_project_photo_edits.py tests/test_projects_photos.py tests/test_projects_photo_lifecycle.py -q`：21 passed。
- `uv run --project backend pyright --project backend`：0 errors, 0 warnings, 0 informations。
- `cd frontend; npx tsc --noEmit`：通過。
- `cd frontend; npx vitest run src/pages/ProjectWorkspacePhotoEditor.test.tsx`：6 passed。
- `cd frontend; npx vitest run src/pages/ProjectWorkspacePhotos.test.tsx`：7 passed。
- `cd frontend; npx vitest run src/pages/ProjectWorkspacePage.test.tsx`：12 passed。
- `pnpm build`：通過（17.51s）。
- `pnpm lint`：通過。
- `pnpm api:types:check`：通過（合併後重新產生型別，無差異）。
- `$env:PLAYWRIGHT_PORT="8125"; cd frontend; npx playwright test e2e/project-open-save.spec.ts e2e/project-atomic-save.spec.ts`：5 passed（28.0s）。

### 已知限制

- 單張自動儲存與整頁儲存沒有跨程序鎖，同時寫入時仍是最後寫入者勝出；沿用既有專案寫入模型，本票未新增鎖定機制。
- 後端驗證幾何與 200 上限，但不比對 `source_width`／`source_height` 與實際檔案尺寸；尺寸由編輯器載入的原圖提供。
- 報告輸出與合成圖檔不在本票；編輯狀態已可作為未來輸出的資料來源。
- 未新增 Playwright 案例；新行為以 Vitest 與後端 API 測試涵蓋，既有專案照片 E2E 規格通過。
- 重設失敗會在該槽位顯示錯誤，重試方式為再次點擊同一個重設按鈕；自動儲存失敗則使用編輯器內的「重新儲存」。

## Red-first evidence

2026-12-04，先寫測試再實作，確認新斷言在尚未實作前失敗。

`cd backend; uv run --project backend pytest tests/test_project_photo_edits.py -q`

```
>       assert fresh.json()["photo_edits"] == {}
E       KeyError: 'photo_edits'
...
FAILED tests/test_project_photo_edits.py::test_photo_edit_round_trips_normalized_and_keeps_original
FAILED tests/test_project_photo_edits.py::test_photo_edit_rejects_unknown_slot_and_missing_photo
FAILED tests/test_project_photo_edits.py::test_photo_edit_rejects_more_than_200_annotations
FAILED tests/test_project_photo_edits.py::test_photo_edit_write_failure_keeps_previous_state_and_file_readable
FAILED tests/test_project_photo_edits.py::test_photo_edit_write_leaves_other_fields_and_slots_untouched
FAILED tests/test_project_photo_edits.py::test_old_project_without_photo_edits_opens_as_unedited
FAILED tests/test_project_photo_edits.py::test_full_save_clears_edit_only_for_replaced_or_removed_slot
7 failed
```

未實作時單張端點不存在，開啟回應也沒有 `photo_edits`，因此往返、存在性、上限、原子失敗與整頁清除測試全部失敗。

`cd frontend; npx vitest run src/pages/ProjectWorkspacePhotoEditor.test.tsx`

```
Test Files  1 failed (1)
     Tests  6 failed (6)
FAIL ... 點照片預覽開啟編輯器，預覽用縮圖、編輯器用原圖
Unable to find role="button" and name "編輯照片：UAV 正面"
FAIL ... 放手後約 600ms 只儲存該槽位的編輯狀態
FAIL ... 關閉編輯器後預覽立即套用最新狀態
FAIL ... 重新載入專案後以儲存的狀態顯示預覽與編輯器
FAIL ... 重設只清除該槽位的編輯狀態
FAIL ... 自動儲存失敗顯示重試且保留編輯狀態
```

預覽當時只是 `<img>`，沒有開啟編輯器的按鈕，也沒有單張儲存與投影，六個新案例全部紅燈。

## Comments

2026-12-04：合併並驗證（整合分支 8cc0258；後端 624 passed、專案照片 E2E 5 passed；單張自動儲存與舊專案相容）。標為 resolved。
