# 18 — 完成非破壞式圖片編輯器

**What to build:** 讓檢測人員點擊節點縮圖後，對該圖片使用位置進行非破壞式裁切、任意角度旋轉、縮放、平移及矩形標註，並在重新開啟後繼續編輯。

**Blocked by:** 17 — 建立報告圖組、素材使用與圖號引用

**Status:** resolved

- [x] 圖片編輯器載入原始素材與目前使用位置的編輯狀態，不改寫原始檔。
- [x] 支援裁切、任意角度旋轉、縮放及移動圖片內容；旋轉後自動維持不露出白色或透明邊緣的最低縮放。
- [x] 可加入多個矩形標註，每個標註可移動、縮放、旋轉、刪除並選擇色碼及細／中／粗線寬。
- [x] 標註只有外框且內部透明，並保存於原始圖片內容座標，不因顯示尺寸或圖片變換偏離。
- [x] 完全位於裁切外的標註保留並提示，不顯示於縮圖或後續輸出投影；擴大裁切後可恢復顯示。
- [x] 重設圖片變換只清除裁切、圖片旋轉、縮放及位置；移除所有標註經確認後只清除標註。
- [x] 同一原始照片的不同使用位置保存彼此獨立的編輯狀態。
- [x] 節點縮圖呈現目前使用位置套用編輯後的結果，而非未編輯原圖。
- [x] 拖曳或連續調整期間只更新畫面，手勢結束或數值確認後自動保存一次。
- [x] 編輯器顯示保存狀態；關閉前等待最後保存，失敗時保留本機狀態並提供重新儲存。
- [x] 編輯工作階段支援復原與重做，離開後只保留最近成功保存狀態，不保存永久歷史。
- [x] 測試驗證重新載入、任意旋轉最低縮放、裁切外標註、重設操作分離及多使用位置隔離。

## Answer

**架構**

- 編輯狀態存於 `InspectionFigureUsage.edit: ImageEditState | None`（`exclude_if` 讓無編輯的票 17 回應形狀不變），隨既有 work-save autosave 快照保存，沒有新端點；`pnpm api:types` 重新產生 `generated.ts`。
- 座標模型：內容轉換 T(p) = c + t + s·R(θ)(p−c)，裁切為同平面的軸對齊視窗；覆蓋條件導出閉式 `minScale`（四個裁切角落的最大需求縮放）與可行平移框（在 b = R(−θ)·t 座標逐軸夾取為精確解）。
- 正規化順序：夾取裁切 → 包裹旋轉 → 夾取平移 → 提升縮放至 minScale（先夾平移可在縮放已足夠時保留使用者的平移）。幾何四捨五入至 4 位、尺寸下限 0.0001，確保存取往返穩定且不會存入非正尺寸。
- 後端 `uavshield/inspection_work/image_edit.py` 實作同套規則（`normalize_image_edit` / `validate_image_edit`：非有限數值、重複標註 id、200 個上限），存檔時正規化；前端 `frontend/src/pages/imageEditState.ts` 鏡像同一數學並附拖曳輔助函式，狀態原樣往返。
- 縮圖與後續投影共用 `visibleAnnotations`（SAT 判定）與 `annotationPlaneRect`：裁切外的標註保留但不渲染；筆畫寬 = 語意比例 × min(裁切寬, 高)，以平面座標繪製，縮放不影響輸出占比。

**介面**

- `InspectionImageEditor.tsx`：antd Modal、固定 640×420 SVG 舞台（viewBox 來自 `stageView`）、delta 式滑鼠拖曳（不依賴 getBoundingClientRect）、移動圖片／裁切模式、數值欄位於失焦或 Enter 確認、capture 階段鍵盤復原／重做（`preventDefault` 遮蔽畫布 Ctrl+Z）、保存狀態 Tag 與重新儲存、關閉時 `await waitUntilSaved()`，失敗則留在本機狀態並可重試。
- `InspectionNodeFigures.tsx`：`edit == null` 時維持原 `<img>`（票 17 測試不變），有編輯狀態時改以 SVG 投影裁切視窗與可見標註；點擊縮圖開啟編輯器。
- 「重設圖片變換」只重置變換、「移除所有標註」（經確認）只清除標註，兩者歷史記錄各自獨立。

**驗證**

- 後端：`uv run --project backend pytest backend -q` 全綠（含新增 `test_inspection_work_image_edit.py` 7 項：往返、多使用位置獨立、正規化、重複 id、未知線寬、裁切外標註、重設分離）。
- 前端：`imageEditState.test.ts` 15 項幾何單測；`ProjectInspectionWorkImageEditor.test.tsx` 8 項整合測試，全以持久化狀態（存檔＋重載）驗證：旋轉最低縮放、拖曳單次保存、裁切外標註提示與縮圖隱藏、重設分離、多使用位置隔離、保存失敗重試、關閉等待保存、復原重做工作階段性。
- `pnpm typecheck`、`pnpm --filter uavshield-frontend lint` 全綠；`ProjectInspectionWorkFigures.test.tsx` 等票 17 測試維持通過。
- 已合併 `integration/inspection-workbench`（僅 `zh-TW.ts` 衝突，雙方 i18n 鍵皆保留；`generated.ts` 以 `pnpm api:types` 重新產生），合併後重跑後端全測、typecheck、lint 與相關前端測試檔（併行過載的超時以分批執行確認全數通過）。
