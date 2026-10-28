# 15 — 建立 XML 同步並確認範本標準

**What to build:** 讓維護者為重複 Tag 建立可靠的 Word Custom XML 同步，保護核准控制項不被刪除，並把通過完整檢查的 DOCX 確認為目前自我宣告表標準。

**Blocked by:** 14 — 掃描及檢查自我宣告表範本.

**Status:** resolved

- [x] 對同一 Tag 的重複支援控制項產生同步計畫，以固定系統命名空間、不可修改欄位 ID XPath、同一 `storeItemID` 與同一 Custom XML 節點連結。
- [x] 重複控制項包含互相衝突的實際值時停止同步並要求維護者處理，不代替使用者選值。
- [x] 套用同步只修改系統擁有的 OOXML 結構，保留未知套件部件、未知控制項及未管理 Custom XML；重複執行結果須保持一致。
- [x] 核准控制項設為可編輯內容但不可刪除；維護者可明確進入範本編輯模式解除刪除鎖，以便在 Word 中變更結構。
- [x] 只有掃描完全有效且重複 Tag 已同步的範本可被確認；核准後保存確切路徑與檢查基準，欄位目錄變更會把狀態標為需要更新。
- [x] 已保存路徑的檔案被移動或刪除時，仍保留路徑與核准清單並回報遺失，不自動改選其他 DOCX；未儲存變更關閉前會提醒。

## Comments

2026-10-29：

- 後端新增 `declaration_template/sync.py`（同步計畫生成＋定點套用）：固定命名空間 `urn:uavshield:project-fields:v1`、XPath 以不可變欄位 ID（`/ns:fields/ns:field[@id='...']`）、同一 Tag 重複控制項共用同一 `storeItemID` 與同一 Custom XML 欄位節點；衝突實際值時丟出 `SyncConflictError` 且不碰檔案；套用只改寫系統 Custom XML、document rel/content-type 與目標 `w:sdt`（加 `w:dataBinding`＋`w:lock sdtLocked`），未知部件／未知控制項／未管理 Custom XML 原樣保留，重複套用位元組一致；`unlock_template_for_edit` 移除目標控制項刪除鎖。
- 新增 `approval.py`（`shared-data/declaration-template/approval.json`，Pydantic 驗證）保存確切路徑、核准時間與欄位目錄基準（啟用文字欄位 id＋Tag 指紋）；目錄變更或路徑不一致即 `needs_update`；檔案遺失仍保留路徑並回報。
- `service.py` 新增 sync-plan／sync-apply／unlock／approval／approve；`approve_saved` 要求掃描完全有效、無巢狀、重複 Tag 已同步，否則 422 `template_not_approved`；衝突 409 `template_sync_conflict`。`router.py` 新增五端點，`main.py` 注入 approval repository。
- 前端範本頁籤延續 14 版面：新增 XML 同步（查看計畫／套用，文字加顏色顯示待同步／已同步／值衝突）、範本編輯模式（Modal 確認後解除鎖定）、範本確認（未確認／已確認／需重新確認，僅掃描通過可按）；路徑未存檔顯示提示並 `beforeunload` 警告。i18n 補齊掃描狀態鍵（checking／valid／error）與新錯誤碼文案。
- E2E 新增 `duplicate-template.docx` 夾具（由 `make-template-fixture.py` 產生）覆蓋重複 Tag 同步→確認→目錄變更需重新確認。
- 驗證：後端 200 passed（含 16 項新測試：計畫／衝突停止／套用保真／冪等／未知保留／解鎖／核准基準／遺失保留）、Ruff、Pyright（全 `src`＋`tests`）全過；前端 97 passed（`--testTimeout=30000`；預設 5s 逾時下有 2 項既有重型測試逾時，基線分支同機更多項逾時，屬環境負載不穩）、tsc、eslint 全過；E2E 15 passed。
