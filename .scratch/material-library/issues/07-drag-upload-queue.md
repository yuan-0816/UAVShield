# 07: 拖放上傳與佇列

**What to build:** 把檔案從檔案總管拖進素材頁就會排進上傳佇列，拖曳過程中顯示明確的放置提示。佇列顯示每一筆的進度，失敗時顯示原因並可重試，完成後素材出現在對應分類。原本的上傳按鈕保留；拖曳內部照片到畫布不會觸發上傳。

**Blocked by:** 02

**Status:** resolved

- [x] 檔案拖到素材頁上方時出現放置提示，離開後提示消失。
- [x] 放開後檔案排入上傳佇列，佇列顯示每一筆的上傳進度。
- [x] 上傳失敗的那一筆顯示原因並可重試，重試成功後進入清單。
- [x] 上傳完成後照片進入照片、其他檔案進入檔案室。
- [x] 拖曳素材頁裡的既有照片到畫布時不會觸發上傳。
- [x] 原本的上傳按鈕仍可使用。

## Answer

Commit: `f358211` (`feat: accept dragged files in the material library (ticket 07)`)

### 變更

- `frontend/src/pages/ProjectInspectionWorkMaterials.tsx`
  - 素材區 `<section>` 加上 `dragenter`／`dragover`／`dragleave`／`drop` 處理。
  - 只在 `dataTransfer.types` 含 `Files` 時視為上傳拖曳；內部照片拖曳帶 `FIGURE_MATERIAL_MIME`，直接忽略，不顯示提示也不排入佇列。
  - 以 `dragDepthRef` 計數進出子元素，避免在清單列之間移動時提示閃爍；`drop` 與切換檢測對象作業時重設。
  - 抽出 `enqueueFiles()`，拖放與原本的檔案選擇 input 共用同一條上傳佇列、併發上限（2）、進度顯示、失敗原因與重試。
  - 拖曳中顯示覆蓋式放置提示（`role="status"`），放開或離開後消失。
- `frontend/src/styles.css`：放置提示的虛線外框、半透明底色與置中文字；`pointer-events: none` 不干擾拖放。
- `frontend/src/i18n/zh-TW.ts`：新增 `materials.dropHint`、`materials.dropHintDetail`。
- `frontend/src/pages/ProjectInspectionWorkMaterials.test.tsx`：新增 6 個測試，涵蓋提示出現／消失、拖放排入佇列與進度、失敗原因與重試、照片／檔案分類、內部拖曳不觸發上傳、上傳按鈕。
- `frontend/src/pages/ProjectInspectionWorkFigures.test.tsx`：修正既有紅燈。此測試原本以 `screen.findByText("已使用")` 斷言素材列徽章，但畫面上同時有「已使用」篩選選項，會找到兩個元素。改為在照片清單範圍內查詢，只改測試選取方式，未改列、篩選或行為。此紅燈在本票變更前的 HEAD 以 `git stash` 還原後仍可重現，非本票造成。

### 驗證

工作目錄：`frontend/`

- `pnpm install --frozen-lockfile`（worktree 根目錄）：通過。
- 紅燈：新增的「放開拖入的檔案後排入上傳佇列並顯示進度」在尚未實作拖放時失敗（`expected [] to have a length of 1`）；「檔案拖到素材區上方時顯示放置提示」在尚未實作時失敗（找不到「放開即可上傳檔案到素材區」）。
- `pnpm vitest run src/pages/ProjectInspectionWorkMaterials.test.tsx`：42 passed。
- `pnpm vitest run src/pages/ProjectInspectionWorkSidePanel.test.tsx`：6 passed。
- `pnpm vitest run src/pages/ProjectInspectionWorkFigures.test.tsx`：17 passed（含「從照片區拖入照片建立使用關聯」）。
- `pnpm typecheck`：通過。
- `pnpm eslint src/pages/ProjectInspectionWorkMaterials.tsx src/pages/ProjectInspectionWorkMaterials.test.tsx src/i18n/zh-TW.ts src/pages/ProjectInspectionWorkFigures.test.tsx`：通過。
- `pnpm prettier --write src/pages/ProjectInspectionWorkMaterials.tsx src/pages/ProjectInspectionWorkMaterials.test.tsx src/i18n/zh-TW.ts src/styles.css src/pages/ProjectInspectionWorkFigures.test.tsx`：完成。
- `git merge feat/material-library`：`Already up to date.`，無衝突。

### 待人工確認

- jsdom 無法模擬真實作業系統拖曳；以 `dataTransfer.types`／`files` 模擬驗證行為。Windows 檔案總管實際拖入、跨視窗拖曳與瀏覽器原生的 `dragleave` 序列仍建議在瀏覽器手動確認一次。
- 放置提示的實際視覺（顏色、覆蓋範圍、面板寬度 360–560px 下的排版）未經瀏覽器截圖確認。
- 現有假 XHR 測試已覆蓋上傳進度、併發上限與離開素材區中斷；拖放路徑共用同一段程式，未另外重測真實網路。
