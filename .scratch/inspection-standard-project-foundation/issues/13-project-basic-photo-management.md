# 13 — 管理專案 UAV、GCS 與 ENV 基本照片

**What to build:** 讓檢測人員在專案資訊中選取、預覽、替換或移除各照片槽位的 JPEG／PNG，並在正式儲存前保護既有原始照片。

**Blocked by:** 09 — 管理固定照片組與照片槽位; 11 — 開啟、編輯及儲存專案資訊與檢測範圍.

**Status:** resolved

- [x] 專案依目前啟用的 UAV、GCS、ENV 槽位顯示照片需求、縮圖、檔名及必填狀態，照片不要求在建立專案時立即全部提供，除非槽位明確設為建立時必填。
- [x] 使用者可為槽位選取 JPEG 或 PNG、預覽新照片、替換目前照片或標記移除；不支援裁切、旋轉、註記框、復原或重做。
- [x] 新增與替換檔案在「儲存專案」成功前只存在臨時區，取消或放棄變更只刪除本次臨時檔案。
- [x] 儲存替換或移除時，原始照片移到對應 UAV／GCS／ENV 的垃圾資料夾，使用唯一檔名避免覆蓋任何舊照片。
- [x] 檔案複製、移動或設定寫入失敗時，原照片與專案設定維持一致，畫面仍保留可重試的未儲存選擇。

## Comments

2026-10-29：

- 後端新增 `projects/photos.py`（槽位對映、JPEG/PNG magic bytes、20MB 上限、暫存與 trash 唯一命名）、`stage/discard/content` 三端點（`POST /photos/stage`、`POST /photos/discard`、`GET /photos/content`，防路徑穿越），`save_project` 內建照片交易（先搬舊檔至 trash、複製暫存、原子寫 project.json，失敗回滾並保留暫存供重試）。
- 前端新增 `ProjectWorkspacePhotos.tsx`（分組顯示、縮圖＋nonce、data-URL 預覽、顏色加文字狀態、選擇/替換/移除/取消），缺漏計入報告完整度但不阻擋儲存。
- 合併至 `integration/inspection-standard-project-foundation` 為 `87df153`（父：bfbb065＋2060c13），自動合併無衝突，`generated.ts` 同時保留範本與照片端點。
- 驗證：後端 193 passed、Ruff、Pyright 全過；前端 100 passed（--testTimeout=60000 --maxWorkers=1）、typecheck、ESLint 全過。
