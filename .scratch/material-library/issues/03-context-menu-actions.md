# 03: 右鍵選單取代列內按鈕

**What to build:** 素材的每一個操作都改從滑鼠右鍵選單執行，列上不再有一排按鈕。照片的選單是檢視、編輯描述、複製到其他檢測對象作業、移入素材回收區，缺檔素材多一項確認遺失；檔案室的選單是下載、編輯描述、複製到其他檢測對象作業、移入素材回收區。編輯描述在小對話框完成，儲存後列上立刻看得到。選單也能用鍵盤開啟。

**Blocked by:** 02

**Status:** resolved

- [x] 照片列右鍵選單有檢視、編輯描述、複製到其他檢測對象作業、移入素材回收區。
- [x] 缺檔素材的右鍵選單多一項確認遺失，確認後狀態標籤改變。
- [x] 檔案列右鍵選單有下載、編輯描述、複製到其他檢測對象作業、移入素材回收區。
- [x] 編輯描述在對話框完成，儲存後列上的描述立即更新；取消不會改動。
- [x] 複製與移入回收區的結果與現行行為一致（複製到另一個檢測對象作業、素材離開清單）。
- [x] 列上原本的操作按鈕不再出現。
- [x] 選單鍵或 Shift+F10 可以開啟同一份右鍵選單。

## Answer

實作 commit：`bd20529`。`git merge feat/material-library` 回報 already up to date（`feat/material-library` 的 `62a6293` 已是本分支祖先），因此沒有合併 commit，也沒有衝突。

### 變更內容

- 素材列改用 Ant Design `Dropdown` 搭配 `trigger={["contextMenu"]}`；列上不再有檢視／下載連結、編輯描述、確認遺失、移入回收區或複製按鈕。拖曳加入圖組的把手保留，因為它不屬於列上操作按鈕。
- 照片選單：檢視、編輯描述、複製到其他檢測對象作業、移入回收區；`presence === "missing"` 時多一項確認遺失（已確認遺失不再出現）。檔案選單：下載、編輯描述、複製到其他檢測對象作業、移入回收區。
- 檢視維持原本開啟瀏覽器分頁的行為，使用顯示變體；下載改用原始變體 `original` 並帶原始檔名下載。檢視留待 ticket 06 換成應用內檢視器。
- 編輯描述改為小對話框（`Input.TextArea`），儲存後以既有 `onUpdated` 立即更新列上的描述與顯示名稱；取消不送出 API。
- 複製與移入回收區沿用原本的 API 與 state 流程；確認遺失、移入回收區失敗訊息仍顯示在素材列內。
- 列加上 `tabIndex={0}` 與 `onKeyDown`，選單鍵或 Shift+F10 會沿滑鼠右鍵的同一條 `contextmenu` 事件路徑開啟同一份選單；Esc 可關閉。另補 `:focus-visible` 外框與右鍵游標樣式。
- 回收區仍維持可見的還原與永久刪除按鈕，沒有右鍵選單。
- 使用者可見文字都走 `inspectionWork.materials.*`；新增 `copyToTarget`（複製到其他檢測對象作業），移除不再使用的 `copy`。

### 驗證

- `pnpm install --frozen-lockfile`：完成。
- 先寫測試再看紅燈：`pnpm vitest run src/pages/ProjectInspectionWorkMaterials.test.tsx` 在實作前為 10 failed / 13 passed，失敗原因為找不到右鍵選單項目與列上仍有舊按鈕。
- `pnpm prettier --write src/pages/ProjectInspectionWorkMaterials.tsx src/pages/ProjectInspectionWorkMaterials.test.tsx src/i18n/zh-TW.ts src/styles.css`：通過；`prettier --check` 亦通過。
- `pnpm typecheck`：通過。
- `pnpm eslint src/pages/ProjectInspectionWorkMaterials.tsx src/pages/ProjectInspectionWorkMaterials.test.tsx src/i18n/zh-TW.ts`：通過。
- `pnpm vitest run src/pages/ProjectInspectionWorkMaterials.test.tsx`：24 個測試全部通過，涵蓋照片／檔案／缺檔選單項目、列上沒有按鈕或連結、檢視開啟分頁、編輯描述儲存與取消、確認遺失後標籤、複製、移入回收區、被引用素材錯誤訊息，以及 Shift+F10 與選單鍵開啟選單。
- `pnpm vitest run src/pages/ProjectInspectionWorkSidePanel.test.tsx`：6 個測試全部通過（面板整合未受影響）。
- `pnpm vitest run src/styles.test.ts src/pages/ProjectInspectionWorkMaterials.test.tsx src/pages/ProjectInspectionWorkSidePanel.test.tsx`：3 個測試檔案、52 個測試全部通過。
- `git merge feat/material-library`：already up to date，無衝突。

### 留給人工與後續票

- 真實瀏覽器中的右鍵選單位置、焦點外框外觀，以及下載檔案實際落地仍需人工確認；jsdom 只能證明選單項目與下載觸發路徑存在。
- code review 後補上鍵盤操作：選單鍵／Shift+F10 開啟後焦點進入第一個項目，方向鍵移動、Enter 執行，關閉後焦點回到素材列，並以純鍵盤測試涵蓋。
- 已鎖定作業的素材寫入目前只在用戶端阻擋（`locked` 隱藏寫入選單項目並停用上傳、還原與永久刪除）；後端仍沒有 `require_editable` 檢查，需另開票補上。
- 檢視的應用內檢視器、四段篩選、回收區重新設計與拖放上傳分別留給 ticket 06、04、05、07。
