# 09 — 管理固定照片組與照片槽位

**What to build:** 讓維護者配置固定存在的 UAV、GCS 與 ENV 專案基本照片組，並以可調整的槽位定義照片名稱、順序與必填時機。

**Blocked by:** 08 — 完成一般欄位型別與生命週期.

**Status:** resolved

- [x] UAV、GCS、ENV 三個照片組固定存在，不能刪除、停用或轉換成一般欄位；一般欄位也不能轉成照片組。
- [x] 初始設定包含 UAV 正面、背面、左側、右側、上方、下方，GCS 正面、背面，以及檢測環境照片共九個槽位。
- [x] 維護者可把三個固定照片組放入既有分組，並編輯各槽位的顯示名稱、順序、啟用狀態與三種必填時機。
- [x] 每個槽位使用具有 UAV／GCS／ENV 前綴的穩定可讀 ID，第一次儲存後不得修改。
- [x] 每個固定照片組至少保留一個啟用槽位；所有變更與一般欄位一起接受整份目錄驗證及原子保存。

## Comments

2026-10-28：

- 後端 `project_information` 新增 `photo_group` 型別與 `photo_slots`：三固定 ID（`uav.photos`、`gcs.photos`、`environment.photos`）必須齊備且僅此三個；固定組不可停用、不可改型別、一般欄位不可轉照片組或夾帶槽位；槽位 ID 全域唯一且強制 `uav.`／`gcs.`／`environment.` 前綴；槽位顯示名稱沿用分組／欄位規則另加 Windows 檔名檢查，同組內唯一，UAV／GCS 須含設備名稱；槽位三態必填；每組至少一個啟用槽位；舊槽位 ID 不得刪除或更名（`photoSlotDeleted`）。
- 既有 `test_project_information.py` 全數補上照片組夾具；新增九槽位接受、缺組阻擋、停用／轉換／擴充阻擋、空組阻擋、前綴與名稱阻擋、槽位刪除阻擋共 6 項測試，23 passed。
- 前端目錄編輯器支援照片組：缺組顯示「尚未分組」並可放入既有分組（含初始九槽位，均報告前必填）、照片組跨分組移動、槽位新增／排序／停用／重新啟用、已儲存槽位 ID 鎖定；整份儲存送出；i18n 補齊照片組與槽位文案及後端錯誤鍵。
- E2E `project-information.spec.ts` 更新：放入三固定組後再儲存，次欄位改以 `last()`／`count()-2` 定位。
- 驗證：後端 pytest 全過、Ruff、Pyright 全過；前端 63 passed、lint、typecheck 全過；E2E 9 passed（`--workers=1`）；`pnpm api:types` 已重產 `generated.ts`。
- Code review：Standards 指出的 TSX 初始顯示名稱寫死屬種子資料（存檔後即為專案資料）維持現狀，死碼 `addFixedPhotoGroup` 已刪；巢狀更新重複屬 judgement call 維持現狀；Spec 指出的槽位 ID 不可變已以後端 `photoSlotDeleted` 補強，初始九槽由前端放入流程提供。
