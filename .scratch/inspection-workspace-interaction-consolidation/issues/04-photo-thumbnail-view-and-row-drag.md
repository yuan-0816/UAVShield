# 04: 照片縮圖檢視與整列拖曳

**What to build:** 讓檢測人員只有在點擊照片縮圖時才直接開啟檢視器，同時保留從照片列任何位置拖入節點、使用右鍵選單及鍵盤開啟檢視器的能力。

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] 點擊成功渲染的照片縮圖會開啟既有照片檢視器，並繼續使用原始檔或顯示副本而非縮圖作為檢視內容。
- [x] 點擊照片名稱、狀態、描述或列內空白不會開啟檢視器。
- [x] 缺檔照片沒有可直接點擊的縮圖目標，但仍可透過內容選單嘗試「檢視」。
- [x] 照片列整列維持可拖曳，從縮圖以外的列內位置開始拖曳仍傳遞既有素材身分並可放入畫布節點。
- [x] 縮圖本身停用瀏覽器原生圖片拖曳，不與素材列拖曳競爭。
- [x] 照片列維持可聚焦，Shift+F10、右鍵選單與鍵盤選擇「檢視」仍可開啟檢視器。
- [x] 非照片素材、素材篩選、內容選單其他命令及已完成作業的既有鎖定行為不受影響。
- [x] 使用正式瀏覽器流程驗證縮圖點擊、列內非縮圖點擊、整列拖放、缺檔、右鍵及鍵盤操作；相關既有元件測試改寫後逐檔通過。
- [x] 新增或改寫的斷言在修正前已看見預期紅燈並記錄證據。

## Comments

- 實作 `f76b8d0`、測試 `832dd3e`、縮圖起拖驗證 `11e49ed`；合併 `26a0edc`、`d13e715`。
- 紅燈：縮圖按鈕尚未存在時 9 failed／47；點擊照片名稱仍會開啟 dialog；E2E 找不到以縮圖為名的按鈕。從縮圖起拖在修正前同樣可行，因此以暫時 `onMouseDown` preventDefault 合成紅燈，確認斷言會失敗後還原。
- 綠燈：`ProjectInspectionWorkMaterials.test.tsx` 47 passed、`ProjectWorkspacePhotos.test.tsx` 9 passed；E2E `project-inspection-work-material-row.spec.ts` 2 passed。
- 完整證據：`C:\Users\user\AppData\Local\Temp\opencode\spec-notes\inspection-workspace\handoff-04.md`。
