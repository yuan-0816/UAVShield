# 08: 編輯器用滑鼠畫與調整標註

**What to build:** 在編輯器裡直接拖曳畫出矩形標註；拖曳移動、用八個把手縮放、用上方把手旋轉。選取後才出現顏色與線寬，線寬以像素顯示並可連續調整。超出圖片的標註不繪製，裁切範圍外的標註保留但先隱藏。

**Blocked by:** 07

**Status:** resolved

- [ ] 在空白處拖曳即繪製矩形，繪製完成後自動選取。
- [ ] 選取後可拖曳移動、用八個把手縮放、用上方把手旋轉。
- [ ] 旋轉吸附 45 度倍數，門檻約 5 度；按住 Alt 暫時關閉磁吸。
- [ ] 選取後浮出屬性列：色票、像素線寬滑桿與數值、刪除；未選取時不顯示。
- [ ] 線寬以原圖像素儲存與顯示，範圍 1px 到圖片短邊的 3%，預設短邊的 1%；舊的細中粗資料讀取時換算。
- [ ] 移除置中建立標註的按鈕、標註列表與所有標註數值欄位。
- [ ] 標註超出圖片的部分不繪製；裁切範圍外的標註不顯示並提示數量，放大裁切後會回來。
- [ ] 標註上限 200 個；Delete 刪除、Esc 取消選取。
- [ ] 復原與重做涵蓋繪製、移動、縮放、旋轉與線寬變更。
- [ ] 測試涵蓋：拖曳繪製、移動與八個把手、旋轉磁吸與 Alt、屬性列出現時機、線寬換算、超出圖片裁切、裁切外提示。

## Result

2026-12-04 完成票 08；分支 `ticket/08-editor-annotations`。

### 變更

- `frontend/src/pages/InspectionImageEditor.tsx`：新增矩形工具、拖曳繪製並自動選取、八個縮放把手、旋轉把手、45 度磁吸與 Alt 關閉磁吸、僅選取時顯示的屬性列（色票、自訂顏色、像素線寬滑桿與數值、刪除），移除置中的新增標註按鈕。繪製、移動、縮放、旋轉、線寬與顏色都走同一條 commit 路徑，復原／重做涵蓋。
- `frontend/src/pages/imageEditState.ts`：標註線寬改為來源像素；新增短邊 1% 預設、1px 到 3% 夾取、舊細中粗換算、`snapRotation`、八向 `dragAnnotationResize`、旋轉 `rotateAnnotationBy`、繪製 `addAnnotationFromPlaneRect`。
- `frontend/src/pages/InspectionNodeFigures.tsx`：縮圖投影把標註裁到圖片範圍，線寬乘上內容縮放。
- `frontend/src/pages/InspectionImageEditor.css`：屬性列、色票、線寬滑桿與旋轉游標樣式。
- `frontend/src/i18n/zh-TW.ts`：新增矩形、繪製提示、色票與自訂顏色文案；移除不再使用的數值欄位文案。
- 後端 `models.py`／`image_edit.py`：`line_width` 接受數值與舊語意值，正規化時換算、夾取並四捨五入，與前端使用相同比例；驗證補上非有限值檢查。
- 測試：`imageEditState.test.ts`、`InspectionImageEditor.test.tsx`、`ProjectInspectionWorkImageEditor.test.tsx`、`ProjectInspectionWorkFigures.test.tsx`、`test_inspection_work_image_edit.py` 涵蓋拖曳繪製與移動、八把手與旋轉、磁吸與 Alt、屬性列時機、線寬往返與舊值換算、圖片裁切、裁切外提示、200 上限、刪除與復原／重做路徑。

### 指令與結果

- `cd frontend; npx vitest run src/pages/imageEditState.test.ts`：31 passed。
- `cd frontend; npx vitest run src/pages/InspectionImageEditor.test.tsx`：15 passed。
- `cd frontend; npx vitest run src/pages/ProjectInspectionWorkImageEditor.test.tsx`：9 passed。
- `cd frontend; npx vitest run src/pages/ProjectInspectionWorkFigures.test.tsx`：17 passed。
- `cd frontend; npx vitest run src/pages/InspectionImageEditor.styles.test.ts`：3 passed。
- `uv run --project backend pytest backend/tests/test_inspection_work_image_edit.py -q`：12 passed。
- `uv run --project backend pytest backend/tests/test_inspection_work_canvas.py -q`：28 passed。
- `cd frontend; npx tsc --noEmit`：通過（無輸出）。
- `pnpm build`：通過（僅既有 chunk 大小警告）。
- `pnpm lint`：通過。
- `pnpm api:types:check`：通過（提交後重跑，無差異）。
- 合併 `image-pipeline-and-editor` 後重跑 `pnpm api:types:check` 與 `pnpm --filter uavshield-frontend typecheck`：通過。

### 已知限制

- 以 jsdom 合成滑鼠座標驗證拖曳、縮放與旋轉；尚未用真實瀏覽器手動試用。
- 繪製需先切到矩形工具，與原型一致。
- 標註本體裁到原圖範圍；選取虛線與把手屬於編輯輔助，可能暫時超出圖片邊緣。
- 未執行 Playwright E2E；本票未觸及專案資訊照片（票 09）。

## Red-first evidence

2026-12-04，先補測試再實作，確認新斷言在目前程式上失敗。

`cd frontend; npx vitest run src/pages/imageEditState.test.ts`

```
Test Files  1 failed (1)
     Tests  8 failed | 22 passed (30)
FAIL ... 標註像素線寬 > 舊的細中粗以原圖短邊百分比換算成像素
TypeError: annotationStrokeWidth is not a function / snapRotation is not a function
```

`cd frontend; npx vitest run src/pages/InspectionImageEditor.test.tsx`

```
Test Files  1 failed (1)
     Tests  6 failed | 8 passed (14)
FAIL ... 在空白處拖曳繪製矩形，完成後自動選取並顯示屬性列
Unable to find role="button" and name "矩形"
FAIL ... 選取後有八個把手與旋轉把手，拖曳把手只改對應方向
```

`uv run --project backend pytest backend/tests/test_inspection_work_image_edit.py -q`

```
FAILED test_legacy_line_widths_convert_to_source_pixel_fractions
E  AssertionError: assert ['thin', 'medium', 'thick'] == [3, 6, 12]
FAILED test_numeric_line_width_is_clamped_to_one_and_three_percent
E  AssertionError: assert 422 == 200
...
11 failed
```

## Comments

2026-12-04：標註互動必須與原型一致。參考分支 `ticket/01-editor-prototype`（commit `1f77f1d`）的 `ImageEditorPrototype`；繪製、八個把手、旋轉把手、45 度磁吸、Alt 關閉磁吸與屬性列行為都要相同。程式碼重寫成正式元件並補 i18n 與測試。

2026-12-04：合併並驗證（整合分支 619cc99；幾何 31 passed、編輯器 15 passed、後端 40 passed；拖曳繪製、八向把手、45 度磁吸、像素線寬）。標為 resolved。

2026-12-05 修正：同一個 SVG transform 問題造成標註紅框與選取虛線框錯位。已隨 743c150 修正並補 EXIF 方向測試。
