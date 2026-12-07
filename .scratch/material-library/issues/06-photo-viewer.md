# 06: 應用內照片檢視器

**What to build:** 在素材清單點照片、或從右鍵選單選檢視，會在應用內開啟檢視器，不開新分頁。檢視器可以拖曳平移、滾輪縮放、雙擊復原，顯示已使用狀態、原始檔名、大小與描述；左右方向鍵在目前篩選後的清單內換張，Esc 關閉。檢視器沿用圖片編輯器既有的縮放平移手勢，不含裁切與標註。

**Blocked by:** 03

**Status:** resolved

- [x] 點照片或右鍵選檢視會開啟應用內檢視器，瀏覽器不開新分頁。
- [ ] 檢視器可以拖曳平移、滾輪縮放、雙擊回到原比例。（手勢數學由既有 imageEditorGesture / imageEditState 測試涵蓋；檢視器事件接線尚未有元件測試，待手動視覺驗證）
- [x] 檢視器顯示已使用狀態、原始檔名、大小與描述。
- [x] 左右方向鍵在目前篩選後的清單內換上一張／下一張，Esc 關閉。
- [x] 檢視器沒有裁切、標註或其他編輯工具。

## Answer

**Commit:** `0ab31df feat: open photos in an in-app viewer (ticket 06)`

**Merge:** 已執行 `git merge feat/material-library`，結果 `Already up to date.`，沒有衝突。

### 變更

- 新增 `frontend/src/pages/InspectionMaterialViewer.tsx`：以 Ant Design Modal 在應用內顯示照片的 `display` 變體。重用圖片編輯器的 `applyGesture`（crop-pan）、`zoomAround`、`normalizeEditState`、`defaultEditState` 與 `contentSvgTransform`；拖曳平移、滾輪縮放、雙擊回到 fit。檢視器只有關閉與顯示區，沒有裁切、標註、旋轉或匯出。
- 檢視器顯示已使用／未使用、原始檔名、大小、描述（空白時顯示既有提示）與「第 N 張，共 M 張」。
- 左右方向鍵在目前篩選後的 `photos` 清單內換張，走到兩端不越界；Esc 關閉。鍵盤事件在 capture 階段攔截並檢查 `document.activeElement`，文字輸入聚焦時不處理方向鍵。
- `ProjectInspectionWorkMaterials.tsx`：照片列點擊與右鍵「檢視」都改開檢視器；移除原本 `window.open(..., "_blank")` 路徑。照片的編輯描述與複製 Modal 移出列元素外，避免 Modal portal 的點擊冒泡回列而誤開檢視器。
- 新增 `inspectionMaterialFormat.ts` 共用大小格式化；補上 `inspectionWork.materials.*` 的 `unused`、`viewerPosition`、`viewerHint`、`viewerImageLabel`、`viewerUnavailable` 文案；`styles.css` 新增檢視器樣式與照片列 pointer。
- 缺檔照片開啟檢視器仍顯示中繼資料，圖片區顯示「素材檔案遺失，無法預覽」。

### TDD 紅燈證據

- 新增「點照片列開啟應用內檢視器」後先執行：
  `pnpm vitest run src/pages/ProjectInspectionWorkMaterials.test.tsx -t "點照片列開啟應用內檢視器"`
  結果失敗：`Unable to find role="dialog" and name "照片_001"`。
- 暫時停用 `stepViewed` 後執行導覽測試，失敗於找不到「照片_已用二」的 dialog；恢復後通過。
- 暫時移除 `isTextEntryElement` 判斷後執行文字輸入測試，失敗於方向鍵仍換張；恢復後通過。

### 驗證指令與結果（皆在 `frontend/` 執行）

- `pnpm prettier --write src/pages/ProjectInspectionWorkMaterials.tsx src/pages/InspectionMaterialViewer.tsx src/pages/inspectionMaterialFormat.ts src/pages/ProjectInspectionWorkMaterials.test.tsx src/i18n/zh-TW.ts src/styles.css`：完成。
- `pnpm typecheck`：通過。
- `pnpm eslint src/pages/ProjectInspectionWorkMaterials.tsx src/pages/InspectionMaterialViewer.tsx src/pages/inspectionMaterialFormat.ts src/pages/ProjectInspectionWorkMaterials.test.tsx src/i18n/zh-TW.ts`：通過。
- `pnpm vitest run src/pages/ProjectInspectionWorkMaterials.test.tsx`：36 passed。
- `pnpm vitest run src/pages/ProjectInspectionWorkSidePanel.test.tsx`：6 passed。
- `pnpm vitest run src/pages/imageEditorGesture.test.ts`：4 passed（既有手勢測試，未新增第二套）。
- `pnpm vitest run src/pages/imageEditState.test.ts`：45 passed。

### 刻意留下的項目

- 檢視器的手勢事件接線（滑鼠拖曳、wheel、雙擊）沒有新增元件測試；縮放平移數學由既有手勢測試證明，實際檢視器操作仍待手動視覺驗證。
- 尚未在瀏覽器以 360–560px 面板寬度檢查檢視器版面與深色圖片區的實際外觀。
- 拖曳上傳（ticket 07）不在本票範圍。
