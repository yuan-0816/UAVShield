# 04: 四段篩選與重新整理

**What to build:** 照片清單可以依全部、已使用、未使用、缺檔四段篩選，缺檔同時包含未確認與已確認遺失，靠列上的標籤分辨。舊的「一般清單／已確認遺失」切換移除。素材頁右上有一顆重新整理按鈕會觸發掃描，掃描失敗時錯誤顯示在素材頁內。

**Blocked by:** 02

**Status:** resolved

- [x] 照片清單有四段篩選：全部、已使用、未使用、缺檔。
- [x] 選缺檔時同時列出未確認與已確認遺失的素材，兩者靠列上標籤分辨。
- [x] 已使用與未使用的篩選結果與照片的徽章一致。
- [x] 舊的「一般清單／已確認遺失」切換不再出現。
- [x] 素材頁右上有一顆重新整理按鈕，按下後重新掃描並更新清單。
- [x] 掃描失敗時錯誤訊息顯示在素材頁範圍內，清單不會被清空成「沒有素材」。

## Answer

實作 commit：`72a20b7`。合併後以 `git merge feat/material-library` 驗證，回報 already up to date（本分支基於 `1487275`），沒有合併 commit，也沒有衝突。

### 變更內容

- 移除 `PresenceFilter`（一般清單／已確認遺失）與其 state，改成 `MaterialFilter`：`all`、`used`、`unused`、`missing`。
  - `已使用` 以 `record.used` 判斷，`未使用` 是 `!record.used`，與列上的「已使用」徽章一致。
  - `缺檔` 以 `record.presence !== "normal"` 判斷，同時包含 `missing`（檔案遺失）與 `missing_confirmed`（已確認遺失）；兩者仍由列上標籤區分。
  - 篩選只套用在照片分類。檔案室依本票範圍不實作篩選，維持列出全部檔案；缺檔檔案以列上標籤分辨。篩選控制項在檔案室與回收區不渲染。
- 篩選沒有結果時顯示「沒有符合篩選條件的照片」，不會誤報「尚無照片」；只有照片總數為零才顯示空狀態。
- 重新整理按鈕維持在素材頁工具列右側，照片與檔案室共用同一顆，按下後呼叫既有 `scanInspectionMaterials`，並以掃描結果更新查詢快取。回收區不顯示這顆按鈕，避免出現一顆不會更新目前清單的操作。
- 掃描錯誤訊息改為「重新掃描素材失敗」，顯示在素材頁工具列下方；掃描失敗不清除已載入的清單，也不觸發空狀態。
- 切換檢測對象時把篩選重設回「全部」，避免上一個作業的篩選狀態延續。
- i18n 移除 `showFilter`、`filterGeneral`、`confirmedMissingEmpty`、`syncFailed`，新增 `filterLabel`、`filterAll`、`filterUsed`、`filterUnused`、`filterMissing`、`photosFilterEmpty`、`scanFailed`。

### 驗證

- `pnpm install --frozen-lockfile`：完成。
- 先寫測試再看紅燈：`pnpm vitest run src/pages/ProjectInspectionWorkMaterials.test.tsx` 在實作前為 6 failed / 22 passed；失敗原因為找不到四段篩選、檔案室仍受舊篩選影響、掃描錯誤文案尚未更新，以及確認遺失後列被舊篩選隱藏。
- `pnpm prettier --write src/pages/ProjectInspectionWorkMaterials.tsx src/pages/ProjectInspectionWorkMaterials.test.tsx src/i18n/zh-TW.ts`：通過。
- `pnpm typecheck`：通過。
- `pnpm eslint src/pages/ProjectInspectionWorkMaterials.tsx src/pages/ProjectInspectionWorkMaterials.test.tsx src/i18n/zh-TW.ts`：通過。
- `pnpm vitest run src/pages/ProjectInspectionWorkMaterials.test.tsx`：29 個測試全部通過。新增／改寫的案例涵蓋四段篩選、缺檔兩種標籤、已使用／未使用與徽章一致、舊切換不再出現、篩選空狀態、檔案室不受照片篩選影響、重新整理以掃描結果更新照片與檔案清單、回收區不顯示重新整理，以及掃描失敗時保留清單並顯示錯誤。
- `pnpm vitest run src/pages/ProjectInspectionWorkSidePanel.test.tsx`：6 個測試全部通過（面板整合未受影響）。
- `git merge feat/material-library`：already up to date，無衝突。

### 留給人工與後續票

- 尚未在真實瀏覽器確認 240–560px 面板寬度下四段篩選是否換行得宜、按鈕間距與焦點外觀；元件測試只能證明控制項存在與行為正確。
- 掃描失敗後的清單保留以元件測試證明；實際磁碟掃描失敗時的錯誤文案與版面仍需人工看過。
- 檔案室篩選、回收區重新設計、應用內檢視器與拖放上傳分別留給後續票；本票刻意不在檔案室渲染篩選控制項。
