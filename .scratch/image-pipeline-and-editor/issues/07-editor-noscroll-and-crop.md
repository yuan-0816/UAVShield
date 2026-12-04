# 07: 編輯器不再捲動，裁切用滑鼠完成

**What to build:** 圖片編輯器打開後完整落在視窗內，沒有內外卷軸；工具列只留圖示並以懸停顯示名稱。裁切變成一個用滑鼠操作的模式：拖曳裁切框、拉把手、平移與縮放圖片、旋轉與翻轉、選比例。旋轉後允許透明留白，所見即輸出。

**Blocked by:** None (can start immediately；編號順序讓它排在管線票之後)

**Status:** resolved

- [ ] 編輯器置中，寬高有上限，標題列與工具列固定，舞台用剩餘空間等比縮放；1280x720 以上沒有頁面或容器卷軸。
- [ ] 工具列只有圖示，滑鼠懸停顯示名稱；儲存狀態顯示在標題列。
- [ ] 裁切模式可拖曳裁切框、拉四角與四邊把手、框內拖曳平移、滾輪縮放、左右旋轉 90 度、水平與垂直翻轉、自由角度、比例預設與重設。
- [ ] 裁切模式不畫暗色遮罩，只留裁切框、把手與三分輔助線。
- [ ] 裁切專用列、標註屬性列與提示共用同一列固定高度，切換模式或選取標註時舞台尺寸不變。
- [ ] 離開裁切即套用，畫面顯示裁切結果；重新進入可再調整。翻轉、旋轉、縮放與裁切預覽使用同一條 transform。
- [ ] 取消「圖片必須蓋滿裁切框」的限制；裁切框不得超出圖片，透明區以棋盤格顯示。
- [ ] 移除旋轉、縮放、位移與裁切的數值輸入框。
- [ ] 既有標註仍可顯示、選取、移動、縮放與刪除；新增標註暫時由工具列按鈕在中央建立，下一票改成拖曳繪製。
- [ ] 復原、重做、Delete、Esc 與關閉時自動儲存維持可用。
- [ ] 測試涵蓋：無卷軸、模式切換不改變舞台尺寸、裁切把手、裁切界線、透明留白、翻轉後裁切範圍一致。

## Comments

2026-12-04：設計必須與原型一致。參考分支 `ticket/01-editor-prototype`（commit `1f77f1d`）的 `ImageEditorPrototype`，可用 `git show ticket/01-editor-prototype:frontend/src/pages/ImageEditorPrototype.tsx` 閱讀。版面、工具列圖示與懸停名稱、固定脈絡列、裁切手勢、透明留白與棋盤格都要相同；程式碼重寫成正式元件並補 i18n 與測試，不直接搬用原型。

## Red-first evidence

2026-12-04，於 `ticket/07-editor-crop` 分支。

### 幾何：新測試先於 `imageEditState` 改寫執行

命令：`cd frontend && npx vitest run src/pages/imageEditState.test.ts`

結果：`Test Files 1 failed (1)`、`Tests 15 failed | 6 passed (21)`。失敗包含新匯出不存在（`flipAxis`、`zoomAround`、`appliedView`、`cropModeView`、`imageBounds` 等）、`defaultEditState` 缺少 `flip_x`/`flip_y`，以及翻轉、透明留白、裁切界線與把手的新斷言。這是預期中的紅燈：舊模組仍以「圖片必須覆蓋裁切」與四個角落把手為前提。

### 後端：新正規化期望先於 `image_edit.py` 改寫執行

命令：`uv run --project backend pytest backend/tests/test_inspection_work_image_edit.py -q`

結果：`3 failed`。實際輸出與新期望不符的具體值：

- `assert {'x': 3.8, 'y': 1.6, 'width': 0.4, 'height': 0.8} == {'x': 2, 'y': -2, 'width': 4, 'height': 3}`：舊行為把縮放 0.1 抬到覆蓋裁切，無法保留使用者設定的縮放。
- `assert 8.0 > 8`：45 度旋轉沒有留下透明角落。
- `assert 10000.0 < 4`：平移沒有被夾回與裁切框重疊的範圍。

### 編輯器元件與版面

命令：`cd frontend && npx vitest run src/pages/InspectionImageEditor.test.tsx src/pages/InspectionImageEditor.styles.test.ts`

第一次執行：`Tests 1 failed | 13 passed (14)`，失敗為「懸停顯示名稱」只找到 1 個節點（工具提示文字與 aria-label 的計數假設錯誤），修正斷言後通過；版面契約測試（固定 52px 脈絡列、舞台 `flex: 1`／`min-height: 0`、Modal 高度上限）在舊樣式下找不到對應選擇器，屬新契約的紅燈。

整合測試第一輪：`1 failed | 7 passed`，失敗為載入文字同時出現在舞台與脈絡列（重複渲染），修正為單一載入提示後通過；後續 `SVGRectElement`／`SVGGElement` 為 jsdom 未定義的測試實作問題，改以 `Element` 判斷後通過。這些是測試本身的紅燈，並非產品行為缺陷；產品行為的紅燈以上述幾何與後端兩節為準。

## Result

2026-12-04，於 `ticket/07-editor-crop` 分支完成。

### 變更

- `frontend/src/pages/InspectionImageEditor.tsx`：改寫為正式編輯器元件。置中 Modal（`min(1200px, 96vw)` × `min(880px, 92vh)`）、固定標題列／工具列／52px 脈絡列、舞台以 `viewBox` 等比縮放置中且不捲動。工具列改為圖示按鈕加 `aria-label` 與 Tooltip；儲存狀態 Tag 在標題列；儲存失敗訊息留在 Modal 內。
- 裁切模式：拖曳框內平移圖片、中央把手移動裁切框、四角與四邊共八個把手縮放、滾輪以游標為錨點縮放、左右旋轉 90 度、水平／垂直翻轉、自由角度滑桿、比例預設、重設裁切。無暗色遮罩，保留三分輔助線；移除所有旋轉、縮放、位移與裁切的數值輸入。
- `frontend/src/pages/imageEditState.ts`：transform 加入 `flip_x`／`flip_y`；新增 `transformedPoint`、`transformedBounds`、`imageBounds`、`appliedView`、`cropModeView`、`imageBounds`、`rotateBy`、`flipAxis`、`zoomAround`、`fitCropToAspect`、八向 `dragCropResize`。移除覆蓋裁切的最低縮放；裁切框限制在旋轉後圖片的軸對齊範圍；平移只保證與裁切框仍有重疊，允許透明角落。
- `frontend/src/pages/InspectionImageEditor.css`：新增固定版面容器的樣式契約（根容器、固定脈絡列、舞臺吃滿剩餘空間、把手游標）。
- `frontend/src/i18n/zh-TW.ts`：新增工具列、翻轉、旋轉、角度、比例、重設裁切與提示字串；既有儲存狀態字串沿用。
- `frontend/src/api/generated.ts`：由後端 OpenAPI 重新產生，加入 `flip_x`、`flip_y`。
- `backend/src/uavshield/inspection_work/models.py`：`ImageEditState` 新增 `flip_x`、`flip_y`，更新縮放註解。
- `backend/src/uavshield/inspection_work/image_edit.py`：前後端一致的翻轉 transform、裁切界線、透明角落與平移重疊夾取；移除 `min_scale` 與覆蓋要求。
- 測試：改寫 `imageEditState.test.ts`；新增 `InspectionImageEditor.test.tsx`、`InspectionImageEditor.styles.test.ts`；改寫 `ProjectInspectionWorkImageEditor.test.tsx` 為滑鼠操作；擴充 `backend/tests/test_inspection_work_image_edit.py`（翻轉往返、透明角落、裁切界線、平移重疊）。

### 驗證

| 項目 | 指令 | 結果 |
| --- | --- | --- |
| 編輯狀態幾何 | `cd frontend && npx vitest run src/pages/imageEditState.test.ts` | 21 passed |
| 編輯器元件 | `cd frontend && npx vitest run src/pages/InspectionImageEditor.test.tsx` | 11 passed |
| 版面樣式契約 | `cd frontend && npx vitest run src/pages/InspectionImageEditor.styles.test.ts` | 3 passed |
| 編輯器整合／自動儲存 | `cd frontend && npx vitest run src/pages/ProjectInspectionWorkImageEditor.test.tsx` | 8 passed |
| 縮圖投影整合 | `cd frontend && npx vitest run src/pages/ProjectInspectionWorkFigures.test.tsx` | 16 passed |
| 後端圖片編輯 | `uv run --project backend pytest backend/tests/test_inspection_work_image_edit.py -q` | 10 passed |
| TypeScript | `cd frontend && npx tsc --noEmit` | pass |
| 建置 | `pnpm build` | pass（僅既有 chunk 大小警告） |
| Lint／格式 | `pnpm lint` | pass |
| API 型別同步 | `pnpm api:types:check` | 於提交後執行 pass |
| 正式 tracer E2E | `npx playwright test e2e/formal-inspection-tracer.spec.ts` | 未執行：該 spec 沒有涵蓋圖片編輯器（已確認沒有編輯器相關步驟），依票面條件不適用 |

### 已知限制

- 依票面範圍，尚未實作拖曳繪製標註、八向標註縮放與旋轉把手、45 度磁吸、標註屬性列與數值線寬；新增標註仍是工具列按鈕在裁切中心建立（票 08）。
- 標註線寬仍沿用 `thin`／`medium`／`thick` 列舉，待票 08 改為像素數值。
- 專案資訊照片的編輯入口與單張自動儲存屬票 09。
- 旋轉後縮小裁切框是既有原型行為：裁切框不跟著旋轉，只會被夾進新的軸對齊範圍；超過範圍的部分會縮小而不是旋轉。
- 未在 jsdom 模擬真實視窗捲動；「無卷軸」以 Modal 容器 inline 高度上限、固定脈絡列與舞台 `flex: 1`／`min-height: 0` 的樣式契約，加上元件測試驗證同一舞台節點不因模式切換重建來涵蓋。

2026-12-04：合併並驗證（整合分支 9e9adec；編輯器 11 passed、幾何 21 passed、後端 10 passed；無卷軸、滑鼠裁切、透明留白）。標為 resolved。

2026-12-05 修正：SVG transform 使用不合法的四參數 scale，導致圖片完全沒套用旋轉與縮放。已改為合法語法，旋轉改以裁切框中心為軸，框內拖曳改為移動裁切框（743c150）。
