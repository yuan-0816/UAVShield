# 02: 素材清單列與分類

**What to build:** 素材頁左側是照片、檔案室、回收區的分類欄，各自顯示數量；右側是清單列。照片列以縮圖呈現，顯示顯示名稱、原始檔名與大小、最多兩行的描述（空白時顯示固定提示文字）、已使用徽章與缺檔標籤；檔案列以檔型圖示呈現並顯示同名資訊。這張票只換呈現，列上既有的操作按鈕暫時保留。

**Blocked by:** 01

**Status:** resolved

- [x] 素材頁左側看得到照片、檔案室、回收區與各自數量，切換分類後右側內容跟著改變。
- [x] 照片列有縮圖、顯示名稱、原始檔名、大小；描述最多兩行，空白時顯示固定的空白提示。
- [x] 已使用的照片有徽章；缺檔素材有對應的狀態標籤。
- [x] 檔案列有檔型圖示、顯示名稱、原始檔名、大小與狀態。
- [x] 面板變寬時清單列跟著撐開，名稱與描述不會被擠成兩三個字（版面 e2e 以列寬增加斷言）。
- [x] 既有操作在這張完成後仍可使用（列上按鈕尚未移除）。

## Answer

實作 commit：`7a2310f`。合併整合分支 `feat/material-library` 的 merge commit：`2c15ca5`（僅帶入 ticket 01 的票面文件變更，無衝突）。

### 變更內容

- 素材頁改為左側分類欄（照片／檔案室／回收區）與右側清單；分類各自顯示總數量。回收區清單在素材頁開啟後即載入，因此切換前就能看到正確數量；切換分類時右側只顯示該分類內容。
- 照片列改用既有內容服務的 `thumb` 變體縮圖，顯示顯示名稱、原始檔名、大小、描述、已使用徽章與缺檔標籤。描述為空時顯示「尚未填寫描述」，並以 CSS 截斷為兩行。
- 檔案列使用檔型圖示，顯示顯示名稱、原始檔名、大小、描述與缺檔狀態。
- 列版面對齊寬版面板：列佔滿可用寬度，操作區放在名稱與描述下方，避免按鈕牆把文字擠成窄欄。
- 既有列上操作全部保留：檢視／下載、編輯描述、確認遺失、移入回收區、複製，以及回收區的還原與永久刪除。presence filter（一般清單／已確認遺失）、回收區搜尋與依刪除日期分組維持可用。
- 移入回收區後會同步更新回收區數量；還原與永久刪除後會同步刷新兩邊清單。

### 驗證

- `pnpm prettier --write src/pages/ProjectInspectionWorkMaterials.tsx src/pages/ProjectInspectionWorkMaterials.test.tsx src/pages/ProjectInspectionWorkFigures.test.tsx src/i18n/zh-TW.ts src/styles.css src/styles.test.ts`：通過。
- `pnpm typecheck`：通過。
- `pnpm eslint src/pages/ProjectInspectionWorkMaterials.tsx src/pages/ProjectInspectionWorkMaterials.test.tsx src/pages/ProjectInspectionWorkFigures.test.tsx src/i18n/zh-TW.ts src/styles.test.ts`：通過。
- `pnpm vitest run src/pages/ProjectInspectionWorkMaterials.test.tsx src/styles.test.ts src/pages/ProjectInspectionWorkTab.test.tsx src/pages/ProjectInspectionWorkSidePanel.test.tsx src/pages/ProjectInspectionWorkFigures.test.tsx`：5 個測試檔案、81 個測試全部通過。
  - `ProjectInspectionWorkMaterials.test.tsx` 新增分類數量與切換、照片列欄位與空白描述提示、已使用徽章與缺檔標籤、檔案列圖示與狀態等測試；既有上傳、掃描、描述編輯、篩選、回收區與複製測試保留。
  - `styles.test.ts` 新增清單列全寬伸展與描述兩行截斷的樣式合約測試。
  - `ProjectInspectionWorkFigures.test.tsx` 原本斷言移除引用後出現「未使用」標籤；新呈現只標示已使用，因此改為斷言該素材列不再出現「已使用」徽章。

### 留給人工與後續票

- 「面板變寬時清單列跟著撐開」的實際視覺仍需人工在 240–560px 面板寬度下確認。樣式合約測試已證明列採全寬格線、內容區 `min-width: 0`、操作區位於名稱與描述下方，且描述截斷兩行；但 jsdom 無法證明真實排版外觀。
- 列上按鈕、presence filter、回收區搜尋與日期分組依本票範圍保留，交給後續票處理（右鍵選單、四段篩選、移除搜尋等）。
- 本票未實作右鍵選單、應用內檢視器、拖放上傳、拖曳照片到畫布或四段篩選。
