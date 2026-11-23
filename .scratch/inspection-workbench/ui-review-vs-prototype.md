# 正式檢測作業工作台 vs Prototype A 已驗證決策：偏離報告

日期：2026-11-20
範圍：`frontend/src` 正式前端（唯讀檢查），對照已確認決策與已驗證 Prototype 行動。
用途：驅動重工票券清單。本報告不修改任何程式碼。

## 依據來源（依優先順序）

1. `GLOSSARY.md`（已確認領域決策），重點段落：專案總覽（31-66 行）。
2. `C:\Users\user\AppData\Local\Temp\uavshield-prototype-a-reconciliation-handoff-2026-11-17.md`（36-52 行差異清單）。
3. `C:\Users\user\AppData\Local\Temp\uavshield-prototype-a-validation-handoff-2026-11-17.md`（26-43 行「已完成的 Prototype A 對帳」）。
4. `.scratch/inspection-workbench/spec.md`：工作區與導覽（264-271 行）、畫布與決策樹（283-298 行）、User Stories 1-16、33-53、58-96（29-124 行）、Further Notes（397-400 行）。
5. Prototype 視覺與互動參考（非需求來源）：`frontend/src/pages/InspectionWorkbenchPrototype.tsx`、`InspectionWorkbenchPrototype.css`。

---

## 一、逐項偏離清單

| # | 區域 | handoff/spec 期望（引用出處行號） | 正式實作現況（file:line） | 嚴重度 |
|---|------|-----------------------------------|---------------------------|--------|
| 1 | 整體版面（A 章節導航工作台三欄） | GLOSSARY.md:38-40「左側專案主導覽、測項導覽、中央決策畫布、右側素材區」；Prototype A 三欄 grid 184px / 1fr / 330px（InspectionWorkbenchPrototype.css:447-452，結構見 tsx:2140-2150） | 只有「專案主導覽＋內容」兩欄 grid（styles.css:548-557），測項導覽、作業面板、畫布、素材區全部直向堆疊（ProjectInspectionWorkTab.tsx:360-441、477-563、2413-2797），全檔無任何三欄 workbench grid | 高 |
| 2 | 測項導覽為獨立左欄且保持展開 | GLOSSARY.md:40「最左側專案主導覽預設收合，內層測項導覽維持展開」；spec.md:267-268、US7-US11（35-39 行） | 測項導覽是堆在作業區上方的一個 nav（ProjectInspectionWorkTab.tsx:362-408），無欄位化、無收合狀態、styles.css 無對應選擇器（僅有 .project-nav、.standard-editor-nav、.catalog-sidebar-nav） | 高 |
| 3 | 測項列狀態顯示（各對象三態、可辨識） | GLOSSARY.md:44「每個測項須顯示各檢測對象自己的狀態，不得只以單一圓點代表」；spec.md:268、US12（40 行） | 三段 span 直接相連：item.name（388）、item.test_item_id（389）、target 加 status（390-398），無分隔、無狀態樣式、無對象分組，實際呈現即使用者截圖的「6.2.1 身分鑑別6.2.1GCS 進行中」 | 高 |
| 4 | 測項列資訊重複與順序 | spec.md:268「依章節、測項陣列順序顯示」；US13（41 行）點擊整列 | 名稱在前、編號在後（ProjectInspectionWorkTab.tsx:388-389），編號與章節標題（367-375）重複出現，列內無層級區隔 | 中 |
| 5 | 右側固定區（工具、判定、照片區、檔案室） | spec.md:271「右側區域固定屬於目前檢測對象，包含流程問題、本作業使用工具、本作業判定、照片區與檔案室」；reconciliation handoff:50；validation:40 | 工具區（ProjectInspectionWorkTab.tsx:2450）、判定區（2500）、備註（2559）、期間（2571）都在畫布（2653）之前直向堆疊，素材區 ProjectInspectionWorkMaterials 在 WorkEditor 之後（555-562），完全沒有右欄 | 高 |
| 6 | 流程問題清單位於右側素材區上方 | reconciliation handoff:43「右側素材區上方展開定位清單」；spec.md:271；US94-US95（122-123 行） | InspectionFlowProblemList 與 InspectionCompletionProblemList 渲染在 WorkEditor 最底部（ProjectInspectionWorkTab.tsx:2784-2796），畫布之下、素材區之上 | 中 |
| 7 | 中央畫布為工作台主體 | GLOSSARY.md:38「中央為決策畫布」；US33（61 行）一張完整畫布；US34（62 行）顯示全部 | 畫布容器固定 height 480px（styles.css:723-728），置於一長串直向區塊之間，非可伸縮中央畫布 | 中 |
| 8 | 專案身分為固定頁首 | GLOSSARY.md:28「工作區固定頁首顯示專案識別碼、目前資料夾路徑及綁定規範」 | 專案識別碼／路徑／規範以內容區 dl 逐行堆疊（ProjectWorkspacePage.tsx:811-818），其後接儲存狀態 Tag（820-836）與 QR Code 區塊（838），皆隨內容捲動 | 中 |
| 9 | 情境框自動擴張（含移動節點） | GLOSSARY.md:62「新增節點、增加分支或移動節點接近邊界時自動擴張」；spec.md:293；US50-US51（78-79 行） | 框尺寸由固定常數估算（inspectionCanvasLayout.ts:227-247），計算只取已儲存 node.position，完全忽略拖曳中的 dragPositions（InspectionWorkCanvas.tsx:1481-1512 只更新位置、不重算框）；無 DOM 量測 | 高 |
| 10 | 節點固定寬度、依內容自動增高 | US78（106 行）「同類節點維持固定寬度並依內容自動增高」；spec.md:285 | 所有節點 style.width/height 釘死為估算常數（InspectionWorkCanvas.tsx:1665-1670、1788-1790），.inspection-canvas-node 未設 overflow（styles.css:778-788），內容（textarea 3 列、按鈕、錯誤清單、圖組）實際超出盒外 | 高 |
| 11 | 連線箭頭可見 | validation:34、37（手動連線與淡化分支都要看得見）；spec.md:286、292 | 邊線本身有建立與箭頭設定（InspectionWorkCanvas.tsx:1880-1910，markerEnd 為 MarkerType.ArrowClosed），但情境框不透明白底蓋住邊線圖層（根因四，styles.css:842） | 高 |
| 12 | 節點文字輸入體驗（含注音組字） | US59（87 行）操作節點內直接編輯多行文字；spec.md:346「連續輸入只更新本機狀態」；validation:43 文字輸入區保留編輯用途 | 受控 textarea 每個字元都改頁面級 structure state（ProjectInspectionWorkTab.tsx:1541-1556），每鍵重繪整張畫布；存檔期間全部文字控制項 disabled（963 對應 InspectionWorkCanvas.tsx:1845、551）；全專案無任何 onCompositionStart/End 處理（grep 0 筆） | 高 |
| 13 | 共用步驟可手動連到新情境第一個操作節點 | validation:34 與 49 行「使用者可在選取狀態下從共用步驟右側端點拖到新情境第一個操作節點」 | canConnect 要求來源與目標都在同一情境內（inspectionConnections.ts:58-68），共用步驟不屬於任何情境，一律拒絕；外層線由系統產生（inspectionCanvasLayout.ts:329-357） | 中 |
| 14 | 檢測方式為二態滑桿 | GLOSSARY.md:126「二態滑桿切換」；spec.md:269「滑桿兩端須直接顯示兩種方式名稱」 | 使用 AntD Segmented（ProjectInspectionWorkTab.tsx:219-228），兩端名稱齊全（zh-TW.ts:1150-1151）但不是滑桿控件 | 低 |
| 15 | 章節群組首次只展開所在章節 | GLOSSARY.md:42、US11（39 行） | 初始 expandedChapters 為空（ProjectInspectionWorkTab.tsx:300），點選測項時才展開所在章節（331-336）；未選測項前所有章節全收合 | 低 |
| 16 | 技術性文字外露 | validation:29-31 描述的已驗證畫面未包含 revision 等內部資訊 | 作業區頂部顯示作業版本 revision（ProjectInspectionWorkTab.tsx:2428）與專案工作區的儲存狀態、QR 區塊（ProjectWorkspacePage.tsx:820-838）佔據畫面上方 | 低 |
已核對且符合的項目（不列入偏離）：七組工具列順序與不折行（InspectionCanvasToolbar.tsx:79-216、styles.css:740-752）、完成檢測為最右側主要按鈕（InspectionCanvasToolbar.tsx:203-216）、情境就地命名與「新增第一個步驟」（InspectionWorkCanvas.tsx:720-729、765-770，zh-TW.ts:1173、1175）、節點加號直接新增五類節點（InspectionWorkCanvas.tsx:1740-1760）、拖曳把手（275-284、230-231、1646、1696）、起始／最終／情境容器不可拖曳（1633、1675、1873）、同寬與下方情境下移（inspectionCanvasLayout.ts:266-291）、情境移出與恢復入口（InspectionWorkCanvas.tsx:731-757、InspectionCanvasToolbar.tsx:174-179）、流程問題阻擋完成並自動展開（ProjectInspectionWorkTab.tsx:1138-1143）、進入作業 fitView 顯示全部（InspectionWorkCanvas.tsx:1949）、總覽進度分子分母與進行中數（ProjectWorkspaceOverview.tsx:22-47、99-110）、預設對象規則（ProjectInspectionWorkTab.tsx:137-141）。

---

## 二、四個具體問題的根因

### 1. 整體難操作、與 Prototype 差異太大

根因：正式版只實作了「專案主導覽收合」這一項 A 方案元素，A 方案的三欄工作台骨架完全沒有落地。`ProjectInspectionWorkTab` 的回傳結構是 `<div>` 內先放 `<nav>`（測項導覽）再放 `WorkPane`（ProjectInspectionWorkTab.tsx:360-441、413-424），`WorkEditor` 內部又把儲存狀態、revision、工具區（2450）、判定區（2500）、備註（2559）、期間（2571）、畫布（2653）、流程問題（2784）依序直向堆疊；樣式層只有 `styles.css:548-557` 的兩欄 `project-layout`，沒有任何三欄 grid，畫布又被 `styles.css:723-728` 鉗在 480px。測項列因 `ProjectInspectionWorkTab.tsx:388-398` 用三個相連 span 且無樣式選擇器，造成編號重複、狀態擠成一團。對照已驗證 Prototype：三欄結構在 `InspectionWorkbenchPrototype.tsx:2140-2150` 與 `InspectionWorkbenchPrototype.css:447-452`（ItemNavigation / canvas / MaterialPanel）。

修復方向：在檢測作業區建立三欄骨架（測項導覽欄、畫布、素材面板），測項列改為有層級與狀態標籤的清單，畫布改為可伸縮主體。

### 2. 操作步驟節點內注音中文輸入很怪

根因（三個疊加，皆有 file:line 證據）：

- 每個字元都走頁面級狀態：`onChange` 到 `editNodeText` 再到 `setStructure`（ProjectInspectionWorkTab.tsx:1541-1556），`InspectionWorkCanvas` 每次 render 重建 `buildCanvasLayout`、全部 nodes、edges 與 flowProblems（InspectionWorkCanvas.tsx:1211、1880-1910；ProjectInspectionWorkTab.tsx:852、950-958 的深度比較也在每次輸入時執行），組字期間整棵 React Flow 樹反覆重繪，輸入延遲與跳字感直接反映在注音選字上。
- 存檔期間輸入框被停用：`commandsBlocked = phase !== "saved"`（ProjectInspectionWorkTab.tsx:963）經節點資料 `blocked: commandsBlocked`（InspectionWorkCanvas.tsx:1845）到 `<textarea disabled>`（551）。失焦提交後到伺服器回應前（unsaved 到 saving）所有節點文字框都是停用狀態，快速重新點入輸入會打不出字。
- 沒有組字事件防護：全專案 grep `onCompositionStart`、`onCompositionEnd`、`isComposing` 為 0 筆；同時 `onSelect` 到 `trackCursor` 每次選取變更讀取 `selectionStart`（InspectionWorkCanvas.tsx:557、347-359），組字期間持續觸發。Prototype 用節點內 local state 與 `defaultValue`（InspectionWorkbenchPrototype.tsx:341-346、475），因此沒有這些問題。

修復方向：文字編輯改為節點本地狀態、失焦才提交；存檔期間不停用正在編輯的控制項；補上 composition 事件防護。

### 3. 情境框線會小於步驟

根因：框尺寸以固定常數估算節點大小（inspectionCanvasLayout.ts:103-126 的 CANVAS_LAYOUT、159-178 的 nodeSize、227-247 的 placeScenario），節點本身又被釘死為同一組常數（InspectionWorkCanvas.tsx:1788-1790），但 `.inspection-canvas-node` 內容（3 列 textarea、操作按鈕、錯誤清單、圖組）實際高度超過常數且未設 `overflow`（styles.css:778-788），內容便溢出盒外壓過框線；此外 `placeScenario` 只讀已儲存位置，拖曳中的 `dragPositions` 完全不參與計算（InspectionWorkCanvas.tsx:1481-1512）。Prototype 則以 `node.measured` 實際量測並在每次 nodes 變動時重算框（InspectionWorkbenchPrototype.tsx:107-119、122-171）。

補充：常數與實際內容的落差可直接估算，操作節點固定 132px（inspectionCanvasLayout.ts:113），但內容為拖曳把手約 8px、標籤約 18px、3 列 textarea 約 71px、按鈕列約 24px、gap 與內距約 28px，合計已超過 140px，加上流程錯誤清單（`.inspection-canvas-node__errors`，styles.css:1367）與報告圖組（inspectionCanvasLayout.ts:138-156 只補償圖組、不補償其他內容）後差距更大。

修復方向：改以 React Flow `measured` 尺寸（或 ResizeObserver）計算框寬高，並把拖曳中的位置納入。

### 4. 箭頭顯示不出來

根因：React Flow 的 DOM 順序是 `EdgeRenderer`（`.react-flow__edges` svg）在前、`NodeRenderer` 在後（@xyflow/react dist/esm/index.js 內 GraphView 的 children 順序：EdgeRenderer、ConnectionLineWrapper、edgelabel-renderer、NodeRenderer），情境框節點 `zIndex: 0`（InspectionWorkCanvas.tsx:1712）且背景為不透明白色 `background: #ffffff`（styles.css:833-843，842 行），於是所有畫在框內的邊線被框底蓋住；內層節點 `zIndex: 1`（InspectionWorkCanvas.tsx:1787）所以節點看得到、箭頭看不到。邊線本身設定正常（InspectionWorkCanvas.tsx:1884、1886、1902、1906 的 smoothstep、scenarioFlow 與 MarkerType.ArrowClosed；樣式 styles.css:1409-1422、1474-1478）。Prototype 的框底是半透明 `rgb(233 241 243 / 56%)`（InspectionWorkbenchPrototype.css:942），所以箭頭透得出來。

修復方向：讓情境框背景透明（僅保留框線與標題列底色），或把框改為不參與節點圖層的背景元素。

---

## 三、Prototype 已驗證行為逐條核對

出處：validation handoff「已完成的 Prototype A 對帳」28-43 行。

| 行 | 已驗證行為 | 判定 | 證據 |
|----|------------|------|------|
| 28 | A 方案仍是選定方案；B、C 與底部方案切換器保留 | 異化 | 正式版無方案切換器與 B、C（ProjectWorkspacePage.tsx:152-157 僅 DEV Prototype 入口）；spec.md:386 將搬用 Prototype 結構列為 Out of Scope，故非正式需求 |
| 29 | 單一檢測作業畫布，無模式切換 | 正式版已實作 | spec.md:285-287；InspectionWorkCanvas.tsx 全檔無模式狀態 |
| 30 | 下方工具列七組順序 | 正式版已實作 | InspectionCanvasToolbar.tsx:79-216（選取／拖移、復原重做、縮放顯示全部、自動排列、情境定位與管理、流程問題、完成檢測） |
| 31 | 排列目前與排列全部；窄畫面水平捲動不折行 | 正式版已實作 | InspectionCanvasToolbar.tsx:141-153；styles.css:740-752（overflow-x auto、flex-wrap nowrap） |
| 32 | 新增情境建立可就地命名的空白框，按「新增第一個步驟」才建立入口節點 | 正式版已實作 | InspectionWorkCanvas.tsx:720-729、765-770；zh-TW.ts:1173、1175 |
| 33 | 節點加號直接新增操作、判斷、通過、未通過、不適用結果，無獨立結果設定 | 正式版已實作 | InspectionWorkCanvas.tsx:1740-1760；spec.md:290 |
| 34 | React Flow 接上手動建立與重新接線；共用步驟可跨情境連到新情境第一個操作節點 | 部分 | 情境內連線與改接已實作（InspectionWorkCanvas.tsx:1564-1596、inspectionConnections.ts:53-123）；跨情境與共用步驟連線被 canConnect 同情境限制拒絕（inspectionConnections.ts:58-68） |
| 35 | 未連入節點列為流程問題；紅框、工具列數量、右側可展開定位 | 部分 | 標記與數量已實作（InspectionWorkCanvas.tsx:1288-1302、InspectionCanvasToolbar.tsx:186-192、定位 1438-1452）；清單位置在畫布底部而非右側（ProjectInspectionWorkTab.tsx:2784-2796） |
| 36 | 流程問題阻擋完成；歸零後可完成 | 正式版已實作 | ProjectInspectionWorkTab.tsx:1128-1143（後端回結構化問題、自動展開清單）、966 |
| 37 | 未啟用分支保持可見、淡化且可編輯 | 部分 | 樣式齊備（styles.css:1405-1422）但邊線被情境框底蓋住（見根因四），實際上看不見 |
| 38 | 情境移出本次檢測、永久刪除入口、已移除情境查看與恢復 | 正式版已實作 | InspectionWorkCanvas.tsx:731-757（更多選單）、InspectionCanvasToolbar.tsx:174-179（新增情境與已移除情境） |
| 39 | 移除共用步驟時起始直連各情境並顯示「新增共用步驟」；恢復後重建共用連線 | 正式版已實作 | inspectionCanvasLayout.ts:343-356（connect(last, scenario.scenario_id)）、InspectionWorkCanvas.tsx:1673-1686（無共用步驟時的入口節點）；正式連到情境框而非第一個操作節點，依 spec.md:286 外層線系統管理 |
| 40 | 右側固定顯示本作業使用工具、本作業判定與最上方的本作業不適用選項；選擇不適用停用條件並即時計算 | 部分 | 內容與順序正確（ProjectInspectionWorkTab.tsx:2450-2558：不適用在 2502-2510、條件群組 2511-2529、即時工作結果 2350 與 2547-2550），但不在右側（同根因一） |
| 41 | 最終作業結果節點僅顯示結果；完成檢測在工具列 | 正式版已實作 | InspectionWorkCanvas.tsx:643-661；InspectionCanvasToolbar.tsx:203-216 |
| 42 | 情境框同寬、內容擴張、下方情境下移 | 部分 | 同寬與下移已實作（inspectionCanvasLayout.ts:266-291）；擴張用固定常數、無量測、忽略拖曳位置（見根因三） |
| 43 | 操作、判斷、結果節點頂端拖曳把手；文字輸入區保留編輯；起始、最終結果與情境容器維持固定 | 正式版已實作 | DragGrip（InspectionWorkCanvas.tsx:275-284）、dragHandle 選擇器（230-231、1646、1696）、draggable false（1633、1675、1873） |

彙總：已實作 9 項、部分 6 項、缺漏 0 項、異化 1 項。部分的 6 項都指向同一批結構問題：右側欄位缺失、流程問題清單位置、情境框量測、邊線圖層與跨情境連線範圍。

---

## 四、建議票券切分

依賴順序由上而下；同層可平行。

1. **票 A：畫布視覺缺陷（高，先修）**
   情境框背景改為可透出邊線（根因四）、節點與框尺寸改用實際量測取代常數（根因三）、補上溢出與自動增高規則（US78）。涉及 styles.css、inspectionCanvasLayout.ts、InspectionWorkCanvas.tsx。無前置依賴，建議最先進。
2. **票 B：節點文字輸入體驗（高，可與票 A 平行）**
   文字編輯改本地狀態並在失焦提交、存檔期間不停用編輯中控制項、補注音組字事件防護與選取游標處理（根因二）。涉及 ProjectInspectionWorkTab.tsx、InspectionWorkCanvas.tsx、autosave 觸發時機。無前置依賴。
3. **票 C：三欄工作台骨架（高，依賴票 A 的畫布尺寸模型）**
   建立「測項導覽欄、中央畫布、右側素材面板」grid，畫布改可伸縮主體，測項列改為有層級與對象狀態標籤的清單（偏離 1、2、3、4、7）。涉及 ProjectInspectionWorkTab.tsx、styles.css。
4. **票 D：右側素材面板整合（中，依賴票 C）**
   工具、判定、照片區、檔案室、流程問題清單移入右欄並固定展開（偏離 5、6；spec.md:271、reconciliation handoff:43）。涉及 ProjectInspectionWorkTab.tsx、ProjectInspectionWorkMaterials。
5. **票 E：頁首與導覽細節（中低，可與票 C 並行）**
   專案識別碼、路徑、規範改為固定頁首；收合主導覽改圖示按鈕；章節展開規則；revision 等技術文字收斂（偏離 8、15、16）。涉及 ProjectWorkspacePage.tsx、ProjectMainNav.tsx、i18n/zh-TW.ts。
6. **票 F：情境框自動擴張完整規則（中，依賴票 A 的量測機制）**
   移動節點即時擴張、推開下方情境、同寬同步（GLOSSARY.md:62-66、US50-US52）。涉及 inspectionCanvasLayout.ts 與 InspectionWorkCanvas.tsx 拖曳流程。
7. **票 G：共用步驟手動連線範圍（中，需先做規格決策）**
   validation:34 與 spec.md:286 衝突（手動跨情境連線對外層線系統管理），須先確認採何者，再決定是否調整 canConnect 或維持現狀並更新驗證記錄。
   已裁決（2026-11-20）：系統管理為準，舊驗證記錄不再適用。
8. **票 H：控件與文案收尾（低）**
   二態滑桿替換 Segmented（GLOSSARY.md:126）、測項列狀態標籤視覺、測項導覽首次展開規則（偏離 14、15）。

關鍵路徑：票 A 到票 C 到票 D 到票 F；票 B、票 E 可在任何時候平行插入；票 G 需規格澄清後排入；票 H 收尾。

---

## 附註

- 本報告僅記錄偏離與重工建議，未修改任何程式碼。
- 四個使用者回報問題的根因皆可在上述 file:line 直接驗證，建議以票 A、票 B 先回應使用者當下體感。
