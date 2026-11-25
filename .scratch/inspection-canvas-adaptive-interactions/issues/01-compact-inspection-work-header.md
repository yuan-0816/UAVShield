# 01: 精簡檢測作業頁首

**What to build:** 將目前作業的三層身分資訊精簡為單一標題，移除重複的「檢測作業」眉列與獨立測項名稱段落，讓檢測人員以「測項 8.1.4 無線通訊失效處理能力・UAV」格式在一行內辨識測項編號、名稱與檢測對象。頁首應釋放更多垂直空間，同時保留儲存狀態與既有管理操作。

**Blocked by:** None (can start immediately).

**Status:** ready-for-agent

- [x] 頁首不再顯示獨立的「檢測作業」眉列或獨立測項名稱段落，專案主導覽中的「檢測作業」名稱不受影響。
- [x] 目前作業使用單一可存取 heading，格式為「測項 {編號} {名稱}・{檢測對象}」，並正確支援 UAV、GCS 與 UAV＋GCS。
- [x] 測項名稱開頭已包含測項編號時，組合標題不會重複顯示編號。
- [x] 標題保持單行；空間不足時可以視覺截斷，但滑鼠與鍵盤使用者仍能取得完整標題。
- [x] 頁首不再保留原本三層文字所需的固定 74px 最小高度，空間足夠時作業身分與頁首控制位於同一列。
- [x] 儲存狀態、作業更多操作及既有控制仍可見、可操作，且不與標題重疊。
- [x] 使用者可見標題與提示由 i18n 資源組合，不在畫面元件中硬編碼中文欄位順序或標點。
- [x] 元件測試涵蓋一般名稱、名稱已含編號及共同作業，響應式瀏覽器測試涵蓋既有支援寬度、單行標題、頁首高度與無文件捲軸。
- [x] 新增或改寫的斷言已先在修正前看到預期紅燈，票面補上實際測試指令、失敗原因及完成後結果。

## Red-first evidence

指令：`cd frontend; npx vitest run src/pages/ProjectInspectionWorkTab.test.tsx src/pages/ProjectInspectionWorkTabNavigation.test.tsx src/pages/ProjectInspectionWorkMode.test.tsx src/pages/ProjectInspectionWorkPeriod.test.tsx src/pages/ProjectInspectionWorkSidePanel.test.tsx src/pages/ProjectInspectionWorkCopy.test.tsx`

修正前（`git checkout --` 還原頁首元件、樣式與 i18n，測試保留）：

```
FAIL src/pages/ProjectInspectionWorkTab.test.tsx > ...頁首以單一標題呈現...
FAIL src/pages/ProjectInspectionWorkTabNavigation.test.tsx > ...測項名稱本身已含編號...
TestingLibraryElementError: Unable to find role="heading" and name "測項 6.1.3 身分鑑別・UAV"

FAIL src/pages/ProjectInspectionWorkPeriod.test.tsx > ...恢復使用專案預設期間...
TestingLibraryElementError: Unable to find role="heading" and name "測項 6.1.1 機體盤查・UAV"

FAIL src/pages/ProjectInspectionWorkMode.test.tsx > ...共同檢測直接顯示...
Unable to find an element with the text: 測項 6.1.2 地面站盤查・UAV＋GCS
```

（合併執行共 26 個失敗，部分為機器負載造成的 5 秒逾時；逐檔重跑後僅剩標題契約的失敗。）

原因：頁首仍是「檢測作業」眉列＋「測項 8.1.4・UAV」＋獨立名稱三層，沒有名稱與對象的組合標題。

## Result

- `ProjectInspectionWorkTab.tsx`：頁首改為單一 `<h2 className="inspection-work-header__title">`，內容由 i18n `workHeading`（`測項 {{testItemId}} {{name}}・{{target}}`）或空名稱時 `workHeadingWithoutName` 組合；沿用 `stripLeadingTestId` 移除名稱開頭重複編號；`title` 屬性保留完整標題。
- 移除可見的「檢測作業」眉列、`inspection-work-header__identity` 與獨立名稱段落；儲存狀態與作業更多操作 portal 位置不變。
- `styles.css`：頁首改為 `flex` + `flex-wrap`，標題 `flex: 1 1 280px`、單行 `ellipsis`；移除 `74px` 最小高度、固定雙欄與 1080px 預先換列規則，只有標題與控制真的放不下時才換列；高度由單行標題、控制與緊湊內距決定。
- i18n 以 `workHeading`／`workHeadingWithoutName` 取代舊 `workTitle`，中文標點與欄位順序留在資源檔。
- 測試涵蓋一般名稱、名稱已含編號（6.1.3 身分鑑別）、UAV＋GCS 共同作業、單一 heading 與完整 `title`、無眉列與獨立名稱段落、儲存狀態與更多操作仍可見。

驗證（逐檔）：WorkTab 16、Navigation 11、Mode 6、Period 4、SidePanel 4、Copy 5 tests 全數通過；`npx tsc --noEmit` 無錯誤。

## Comments

單行截斷、各支援寬度的實際列數、完整名稱取得方式與頁首高度增加畫布可用空間，由票 06 的瀏覽器驗收。

