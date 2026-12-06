# 11: 裁切模式固定視窗與標註邊界

**What to build:** 裁切模式改成固定視窗：滾輪只縮放照片，裁切框固定在畫面上；框外左鍵拖曳平移照片，框內拖曳移動裁切框。視野自動納入照片與所有標註，讓落在照片外的舊標註看得到、拖得回來。新畫或移動的標註限制在照片範圍內，但可以超出裁切框。

**Blocked by:** None (can start immediately)

**Status:** resolved

- [ ] 進入裁切模式時，視野依照片與所有標註的聯集計算，所有標註都可見，包含先前落在照片外的標註。
- [ ] 滾輪只縮放照片內容；裁切框在畫面上的位置與大小不變。
- [ ] 裁切框內拖曳移動裁切框；框外左鍵拖曳平移照片，裁切框不動。
- [ ] 平移與縮放後，裁切框仍留在照片的軸對齊範圍內。
- [ ] 繪製或移動標註結束後，標註被夾回照片邊界，不會留在照片外的棋盤格。
- [ ] 標註可以超出裁切框；裁切模式可選取、移動、縮放與旋轉，套用檢視與輸出只顯示裁切框內的標註。
- [ ] 套用檢視的裁切外提示與「前往裁切模式」按鈕維持可用。
- [ ] 幾何測試涵蓋視野聯集、裁切框螢幕位置不變、框外平移、標註夾回照片、裁切內外顯示差異。
- [ ] 瀏覽器測試涵蓋滾輪不移動裁切框、框外拖曳只平移照片、照片外舊標註可見並可拖回、輸出不含裁切外標註。
- [ ] 既有旋轉、翻轉、透明留白、裁切套用與標註樣式不退化。

## Comments

2026-12-06：使用者確認以「照片範圍」為標註邊界，不是裁切框；裁切模式要像剪取工具一樣看得到畫布外的標註框。

## Result

**Status:** resolved（未結案）

### 實作

- `imageEditState.ts`
  - `cropModeView` 改為照片軸對齊範圍與所有標註平面範圍的聯集，再加 8%（至少 12px）留白。
  - 新增 `minimumScaleForCrop`；`zoomAround` 不會縮到讓裁切框超出照片，因此滾輪不再透過正規化改動裁切框。
  - 新增 `clampAnnotationToSource`：以標註自身旋轉後的軸對齊框夾回原圖；框大於照片時等比縮小，否則平移中心。`addAnnotationFromPlaneRect`、`dragAnnotationMove`、`dragAnnotationResize`、`rotateAnnotationBy` 都會套用。
- `InspectionImageEditor.tsx`
  - 進入裁切模式時快照 `cropModeView`，滾輪、平移、裁切框移動／縮放都不重新貼合；離開裁切才清除。
  - 棋盤格鋪滿固定視野；裁切模式不再把標註裁到照片範圍，照片外舊標註可見、可命中、可拖回；套用檢視仍只渲染 `visibleAnnotations` 並裁到來源照片。
  - 裁切框內／外拖曳、把裁切框留在照片內、套用檢視提示與「前往裁切模式」按鈕維持原行為。

### 紅燈證據

先寫測試再實作，實作前執行：

`pnpm --filter uavshield-frontend exec vitest run src/pages/imageEditState.test.ts src/pages/imageEditorGesture.test.ts`

結果：7 failed / 42 passed。失敗包含視野未納入照片外標註、滾輪縮小會把裁切框改成 4x2、標註移動／縮放／旋轉／繪製後仍在照片外（4 項）；另 1 項為測試尚未匯入 `dragPan`。

`pnpm --filter uavshield-frontend exec vitest run src/pages/InspectionImageEditor.test.tsx`

結果：2 failed / 20 passed。失敗為框外平移與滾輪後 `viewBox` 由 `-64 -48 928 696` 變成位移後／縮放後的視野，證明固定視窗需求原本不成立。

### 驗證結果

- 受影響 Vitest（逐檔）：`imageEditState.test.ts` 45 passed；`imageEditorGesture.test.ts` 4 passed；`InspectionImageEditor.test.tsx` 22 passed；`ProjectInspectionWorkImageEditor.test.tsx` 10 passed；`ProjectWorkspacePhotos.test.tsx` 9 passed。
- 完整序列：`pnpm --filter uavshield-frontend exec vitest run --no-file-parallelism` → 70 files / 763 tests passed，exit 0，1540.93s。
- `pnpm --filter uavshield-frontend exec tsc --noEmit` → 無輸出，exit 0。
- `pnpm api:types:check` → 無 generated 差異，exit 0。
- `pnpm build` → exit 0（Vite 僅有既有 chunk 大小警告）。
- `pnpm lint` → backend ruff 與 frontend eslint／prettier 全部通過，exit 0。
- E2E 合併執行（`PLAYWRIGHT_PORT=8245`，viewport + bugfixes + formal tracer）→ 28 passed / 1 failed；失敗為 formal tracer 的「節點只保留左進右出連接點」邊線數預期 2 得到 4，屬非本票範圍的既有負載浮動。
- 該失敗測試單獨重跑（`PLAYWRIGHT_PORT=8246`）→ 1 passed。
- `formal-inspection-tracer.spec.ts` 單獨完整重跑（`PLAYWRIGHT_PORT=8247`）→ 15 passed。
- `image-editor-viewport.spec.ts` 最終版本（併入上列合併執行，`PLAYWRIGHT_PORT=8245`）→ 6 passed；`image-editor-bugfixes.spec.ts` → 8 passed。
- 後端未改動，未新增後端測試。單獨收集 `backend/tests/test_image_edit_geometry.py` 時遇到既有循環匯入錯誤，與本次前端變更無關，未納入本票驗收。

### 限制

- 固定視野只在進入裁切模式時快照；旋轉或大幅縮放後照片可能超出視野，這是「不自動重新貼合」的預期結果，使用者需以框外拖曳平移找回來。
- 新 E2E 斷言在實作後才首次穩定執行；固定視窗與夾回照片的行為紅燈由上述 Vitest／元件測試證明。E2E 首輪另有兩次測試設定問題（拖曳點落在 SVG letterbox、直接 PUT 後頁面快取未更新），修正測試設定後通過。
- 標註在裁切模式仍以 0.28 透明度淡化非選取項目；可命中與拖曳，選取後為全不透明。

2026-12-07：合併並驗證（整合分支 92a2acc；imageEditState 45、gesture 4、editor 22、整合 10、viewport+bugfix E2E 14 全過；固定視野、滾輪只縮放照片、框外平移、標註夾回照片）。標為 resolved。
