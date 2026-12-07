# 05: 素材回收區改版

**What to build:** 素材回收區改成素材頁裡的一份清單，依刪除日期分組、新到舊排列，沒有搜尋框；每一列用可見按鈕還原或永久刪除，永久刪除前要二次確認。右鍵選單不適用於回收區。

**Blocked by:** 03

**Status:** resolved

- [x] 回收區以清單呈現，依刪除日期分組，最新刪除的日期在最上面。
- [x] 回收區沒有搜尋框。
- [x] 每一列有還原與永久刪除按鈕；回收區不以右鍵選單操作。
- [x] 還原後素材回到照片或檔案室，並從回收區消失。
- [x] 永久刪除前出現確認對話框；確認後素材不再出現於回收區，取消則保留。

## Answer

實作 commit：`d9e0da6`。`git merge feat/material-library` 回報 already up to date，沒有合併 commit，也沒有衝突。

### 變更內容

- 回收區改成與照片、檔案室一致的單一素材清單：每個刪除日期一個 `inspection-material-list`，日期標題由新到舊排列；照片與檔案不再拆成「照片／檔案」兩份子清單，而是共用同一個日期清單，靠列首圖示分辨種類。
- 每一列保留素材識別資訊：顯示名稱、原始檔名、大小、刪除時間，以及該列自己的「還原」與「永久刪除」按鈕。
- 移除回收區搜尋框，以及只為搜尋存在的 state（`trashSearch`）、切換檢測對象時的重設、過濾邏輯與「沒有符合的回收素材」空狀態。
- i18n 移除 `trashSearchLabel`、`trashSearchPlaceholder`、`trashSearchEmpty`、`trashKindPhoto`、`trashKindFile`；新增日期清單的無障礙名稱 `trashDateListLabel`（`{{value}} 刪除的素材`）。
- 永久刪除仍開啟確認對話框；取消不送出清除命令且保留素材，確認成功後才移除。
- 還原與永久刪除後仍同時刷新回收區與一般素材清單，因此照片／檔案室與回收區的分類數量會一起更新。
- 回收區列不是 `Dropdown` 的觸發元素，右鍵或選單鍵都不會開啟素材選單。

### 驗證

- 先寫測試再看紅燈：`pnpm vitest run src/pages/ProjectInspectionWorkMaterials.test.tsx` 在實作前為 2 failed / 30 passed。失敗原因為找不到具名日期清單（回收區尚未使用單一清單），以及回收區仍渲染搜尋框。另外兩個新案例（還原後回到照片區、永久刪除取消保留與確認移除）在基準版本即已通過，保留作為既有行為的回歸覆蓋。
- `pnpm prettier --write src/pages/ProjectInspectionWorkMaterials.tsx src/pages/ProjectInspectionWorkMaterials.test.tsx src/i18n/zh-TW.ts`：通過，無格式變更。
- `pnpm typecheck`：通過。
- `pnpm eslint src/pages/ProjectInspectionWorkMaterials.tsx src/pages/ProjectInspectionWorkMaterials.test.tsx src/i18n/zh-TW.ts`：通過。
- `pnpm vitest run src/pages/ProjectInspectionWorkMaterials.test.tsx`：32 個測試全部通過。
  - 新增／改寫：日期分組新到舊且照片與檔案共用日期清單（含名稱、原始檔名、大小、刪除時間）、回收區沒有搜尋框且列上有還原與永久刪除按鈕且不開右鍵選單、還原後回到照片區並更新兩邊數量、永久刪除取消保留素材／確認後移除並更新數量。
  - 既有永久刪除失敗訊息留在確認對話框內的測試保留。
- `pnpm vitest run src/pages/ProjectInspectionWorkSidePanel.test.tsx`：6 個測試全部通過。
- `git merge feat/material-library`：already up to date，無衝突。

### 留給人工與後續票

- 「還原後回到照片或檔案室」以照片案例斷言；檔案與照片共用同一個還原處理與刷新路徑，未另外以檔案案例斷言。
- 日期分組的實際間距、日期標題層級外觀與長時間清單的捲動仍需在真實瀏覽器以 240–560px 面板寬度人工確認；jsdom 只能證明結構與文字。
- 應用內檢視器（06）與拖放上傳（07）依本票範圍未實作；照片列、檔案列與四段篩選未改動。

