# 14 — 掃描及檢查自我宣告表範本

**What to build:** 讓維護者從專案資訊設定選取自我宣告表 DOCX，先查看目前欄位需要的 Tag 清單，再掃描文件內容控制項並定位不完整或不合法結構。

**Blocked by:** 08 — 完成一般欄位型別與生命週期; 10 — 原子建立檢測專案.

**Status:** resolved

- [x] 自我宣告表頁籤列出目前啟用文字欄位的欄位名稱與預期 Tag，供維護者在 Word 中人工建立內容控制項。
- [x] 透過與專案建立共用的 Windows 選擇器服務選取一個確切 DOCX；系統保存路徑但不掃描資料夾猜測檔案。
- [x] 掃描結果逐欄顯示欄位名稱、Tag、預期與實際數量、控制項型別、XML 同步狀態、文字狀態，以及存在時的附近可見文字。
- [x] 空白、未知、歷史、停用、型別不支援、巢狀或數量錯誤的 Tag 均以文字與顏色列為明確問題；內容控制項 Title 不參與對應。
- [x] 系統以 OOXML placeholder 狀態辨識空值，不比較提示文字；空白範本中的實際測試值會被列為錯誤。
- [x] 掃描是唯讀操作，未知控制項、未管理 Custom XML 及其他套件內容不得被修改。

## Comments

2026-10-29：

- 後端新增 `declaration_template` 深模組（scan／validation 職責，不含 15 的同步／核准）：`scanner.py` 以 ZIP＋lxml 唯讀掃描 `word/document.xml`，只看正文段落與表格純文字控制項，Title 永不參與對應，`w:showingPlcHdr` 判定空值，重複 Tag 以 `storeItemID`＋`xpath` 判定同步狀態，巢狀／文字方塊／頁首等合約外內容排除，未知控制項與未管理 Custom XML 原樣保留（測試斷言掃描前後位元組一致）。
- `repository.py` 以 `shared-data/declaration-template/selection.json` 原子保存確切路徑，移動／刪除後保留路徑並回報不存在；`service.py`＋`router.py` 提供 `GET／PUT /api/declaration-template/selection` 與 `POST /api/declaration-template/scan`，錯誤碼 `template_not_selected`／`template_not_found`／`template_unreadable`／`template_invalid`。
- 選擇器服務共用 busy 鎖、子程序與關閉流程，新增 `POST /api/picker/docx`（Tk `askopenfilename`、DOCX 過濾僅提示、後端重驗絕對路徑＋`.docx`＋存在，409 `picker_busy` 與專案建立共用）。
- 前端專案資訊設定改為頁籤（欄位與分組／自我宣告表範本），範本頁顯示預期清單、路徑選擇與手動輸入、自動／手動掃描、逐欄表格與問題清單，狀態皆文字加顏色；`generated.ts` 已重產。
- 驗證：後端 184 passed（含 27 項範本測試，覆蓋 body／table／duplicate／placeholder／blank／unsupported／nested／conflict 前身／historical／unknown／unmanaged／mapping）、Ruff、Pyright 全過；前端 93 passed、lint、typecheck 全過（僅自有檔案跑 format）；E2E 14 passed（含新增掃描抽查，夾具由 `e2e/fixtures/make-template-fixture.py` 產生，測試結尾清除共享資料避免污染後續規格）。

2026-11-04（後續取代）：

- 上述 DOCX picker 的 Tk 子程序與關閉流程是本票完成當時的歷史實作；現行實作見 [ADR-0031](../../../docs/adr/0031-use-windows-native-dialogs-for-path-picking.md) 與 [ADR-0034](../../../docs/adr/0034-use-ifiledialog-for-folder-picking.md)。
