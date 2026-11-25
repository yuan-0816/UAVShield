# 35 — 正式專案工作區完整對齊已驗收 Prototype A

**What to build:** 將正式專案工作區的介面、布局、顏色與風格一對一對齊 2026-11-24 已驗收的 Prototype A，同時保留正式 API、持久化、驗證與錯誤處理。這不是把 Prototype 元件換成正式路由，而是以正式元件重現相同的使用者可觀察結果。唯一明確的視覺調整是依使用者追加決策，把「測項導覽」與「素材與工具」切換按鈕移到畫布左上角與右上角；Prototype 本身不再修改。

視覺驗收基準：

- URL：`http://127.0.0.1:5173/projects/workspace?prototype=inspection&variant=A&screen=inspection`
- 應用程式內路徑：`/projects/workspace?prototype=inspection&variant=A&screen=inspection`
- 畫面來源：`frontend/src/pages/InspectionWorkbenchPrototype.tsx`
- 樣式來源：`frontend/src/pages/InspectionWorkbenchPrototype.css`
- 文字來源：`frontend/src/i18n/zh-TW.ts`

主要修改：

1. `frontend/src/App.tsx`：讓既有 `app-header` 支援單列專案模式，整合系統名稱、專案名稱與摘要、總覽、專案資訊、檢測工具、檢測作業、儲存狀態、外部上傳及系統管理；窄寬度只把低頻操作收進選單。
2. `frontend/src/components/WorkspaceShell.tsx`、`frontend/src/pages/ProjectWorkspacePage.tsx`：正式專案工作區不再渲染 `workspace-header`、`workspace-project-header` 或左側 `ProjectMainNav`；專案識別碼、路徑及規範改放摘要 popover 並提供複製。
3. `frontend/src/components/ProjectMainNav.tsx`：確認沒有其他使用者後，從正式專案布局退役或移除；同步更新依賴它的測試及選取器。
4. `frontend/src/pages/ProjectInspectionWorkTab.tsx`：把檢測作業改成占滿頁首以下視窗的自適應工作台。寬版兩側常駐；一般版右側覆蓋且預設開啟；精簡版兩側覆蓋、一次只顯示一側，選定測項後按先前狀態恢復素材工具。兩側不得移到畫布下方。
5. 在畫布可視區左上角加入固定浮動「測項導覽」按鈕，右上角加入固定浮動「素材與工具」按鈕。兩者位於 React Flow transform 之外、不占版面高度、位於覆蓋面板之上，並提供可存取名稱及展開狀態。
6. `frontend/src/pages/InspectionWorkCanvas.tsx`、`frontend/src/pages/InspectionCanvasToolbar.tsx`：將工具列固定浮在畫布內底部中央；不得折行或水平捲動，窄寬度以圖示或「更多」收納低頻操作，直接保留情境定位、新增情境、顯示全部及完成檢測。
7. `frontend/src/styles.css`：依 Prototype A 對齊正式工作區的布局、色彩、字體、間距、圓角、邊框、陰影及層級；鎖定 document 無捲軸，只有測項導覽、素材工具面板、各頁主內容與對話容器能在需要時捲動。
8. `frontend/src/i18n/zh-TW.ts`：補齊新控制項與選單的繁體中文可及名稱，不在元件寫死顯示文字。
9. 正式功能不得匯入 `InspectionWorkbenchPrototype`，不得使用 Prototype 假資料或記憶體保存。可以抽取純設計 token 或重現已驗收的樣式數值。

**驗收標準:**

- [x] 正式專案工作區只顯示單列專案模式 `app-header`，沒有 `workspace-header`、`workspace-project-header` 或左側專案主導覽
- [x] 正式路由在 1600×900、1200×800、800×700 的介面、布局、顏色與風格一對一符合已驗收 Prototype A
- [x] 三種 viewport 的 document 都沒有水平或垂直捲軸；只有規格指定的內容區能捲動
- [x] 「測項導覽」固定浮在畫布左上角，「素材與工具」固定浮在畫布右上角；平移、縮放及開關面板後仍在原位且狀態可由輔助技術辨識
- [x] 素材與工具預設展開，面板內操作不會自動收合；一般與精簡寬度以覆蓋面板呈現且不移到畫布下方
- [x] 面板開合及 viewport 跨布局模式後保留畫布中心點與縮放比例
- [x] 畫布工具列固定浮在底部中央，無換行或水平捲軸，且不被左右面板遮蔽
- [x] 項目名稱、目前檢測對象與儲存狀態保持可見，作業控制最多兩列，低頻操作收進「更多」
- [x] 正式畫面繼續使用真實 API、專案資料與自動儲存；沒有匯入 Prototype 元件、假資料或記憶體資料模型
- [x] 更新受影響的 App、ProjectWorkspace、ProjectInspectionWork、SidePanel、CanvasToolbar、樣式合約及正式 E2E 測試；相關 Vitest、typecheck、lint、build 與定向 Playwright 全部通過
- [ ] 使用者以正式路由手動確認畫面與 Prototype A 一致（本機自查截圖已比對，待使用者最終確認）

**Blocked by:** None — can start immediately.

**Status:** resolved

## Comments

- 2026-11-24：使用者確認不再修改 Prototype，要求進入規格與正式實作；正式專案畫面須照 Prototype A 一模一樣。
- 2026-11-24：使用者追加「測項導覽」與「素材與工具」展開按鈕須像底部工具列一樣固定浮在畫布內，分別位於左上角與右上角。這項要求直接寫入規格，不回頭修改 Prototype。

### Addendum 2026-11-24 完成記錄

- **單列專案頁首**：`App.tsx` 以 `app-header--project` 提供三個頁首插槽，`ProjectWorkspacePage` 經 `Outlet` context 取得插槽後由 `ProjectModeHeader` portal 進去，整合專案摘要 popover（識別碼／路徑／規範＋複製）、四個專案入口、儲存狀態、外部上傳與系統管理；1320px 以下低頻操作收進「更多」、1080px 以下入口收進「工作區選單」。專案頁面不再渲染 `workspace-header`、`workspace-project-header` 與左側 `ProjectMainNav`（元件已刪除，`ProjectSection` 型別移到 `components/projectSections.ts`）。
- **三欄工作台**：`ProjectInspectionWorkTab` 改為「作業頁首 + `workbench-layout-a`」結構，依寬度切換常駐欄與畫布內覆蓋面板（寬版 >1320、一般版 901–1320、精簡版 ≤900），面板狀態提升到專案層（`pages/workspacePanels.ts`），跨頁籤保留、換專案重設；素材與工具預設展開，精簡版選定測項後自動收起測項導覽。
- **浮動控制**：「測項導覽」「素材與工具」以 `.canvas-panel-toggle` 固定在畫布可視區左上／右上（`z-index: 32`，高於覆蓋面板的 30／31），提供 `aria-pressed`；工具列改為底部置中的絕對定位，容器查詢 `@container (max-width: 980px)` 把低頻操作收進「更多」，一般版覆蓋面板打開時額外收合，保證不折行也不水平捲動；路徑圖例上移 72px 避開浮動工具列。
- **樣式與文字**：`styles.css` 以 Prototype A 的色票、字體、間距、圓角與陰影重現正式畫面，並鎖定 `.app-shell--project` 高度與 `body` 捲軸；新控制項文字全部由 `zh-TW.ts` 提供（`itemNavToggle`、`materialsToggle`、`moreActions`、摘要與複製等），Prototype 預覽掛載移到 `pages/ProjectWorkspaceRoute.tsx`，正式頁面不再匯入 Prototype 元件。
- **驗證**：`tsc`、`eslint`、改動檔案的 `prettier --check`、`vite build` 全數通過；Vitest 逐檔執行受影響的 32 個檔案（含新的樣式合約：三欄格線、浮動控制、捲軸鎖定、工具列收合）全數通過；Playwright 全量 36/36 通過，其中新增 `e2e/project-workspace-layout.spec.ts` 於 1600×900、1200×800、800×700 驗證 document 無捲軸、單列頁首、角落按鈕位置與最上層、工具列不溢位、面板開合後畫布中心與縮放不變。
- **測試同步**：`ProjectMainNav` 相關測試改為單列入口斷言；專案識別碼改由摘要 popover 斷言；`formal-inspection-tracer` 改以寬版視窗執行垂直流程（覆蓋行為由佈局規格負責），QR 對話框改用明確關閉按鈕；`styles.test.ts` 的 `ruleBody` 改為忽略 prettier 換行。
- **待使用者確認**：最後一項驗收（以正式路由手動比對 Prototype A）尚未勾選。比對方式：`pnpm --dir frontend dev` 後開啟 `http://127.0.0.1:5173/projects/workspace?path=<專案路徑>` 與 `http://127.0.0.1:5173/projects/workspace?prototype=inspection&variant=A&screen=inspection`，在 1600×900、1200×800、800×700 三種視窗並排比對。

#### 雙軸審查回應（同日）

- **Prototype 打包**：`ProjectWorkspaceRoute` 原本靜態 `import InspectionWorkbenchPrototype`，production bundle 仍會帶上 Prototype（已用 `dist` 特徵字串證實）。改為 `import.meta.env.DEV` 條件下的 `lazy(() => import(...))`，production 是死分支，打包器連 chunk 一起剔除，重建後再以 `dist` 字串複驗。
- **票主要修改 6 提到 `InspectionWorkCanvas.tsx` 而該檔未改**：工具列浮動屬定位問題，落在 `InspectionCanvasToolbar.tsx` 的 DOM 結構與 `styles.css` 的絕對定位；`InspectionWorkCanvas.tsx` 只負責把工具列放在畫布的定位祖先內，本身不需要改動。
- **一般版「測項導覽常駐」與左上按鈕可收合**：兩者不衝突。規格同段寫明寬版「兩側仍可由使用者收合」，而「測項導覽按鈕固定浮在左上角、面板展開後仍可用同一按鈕關閉」是全寬度的要求；因此一般版預設常駐、使用者可按左上角收合，與規格一致。
- **作業頁的專案儲存列**：初版在作業頁一律隱藏，被審查指出「使用者在作業頁存不了專案層修改」。改為「作業頁只有在專案表單有未儲存或儲存失敗時才顯示儲存列」，其餘時間仍把空間全部留給工作台。
- **其餘修正**：摘要複製接上「已複製」與失敗提示（`summaryCopied`、新增 `summaryCopyFailed`），移除無人使用的 `projectWorkspace.workspaceMenu`；`App` 改用共用的 `useMediaQuery`；工具列「更多」收成單一清單（外觀與動作同源）；`ProjectCreatePage.test` 抽出共用的開啟回應；e2e 兩字標籤改回模糊比對，並補上「跨 viewport 保留畫布中心與縮放」與「頁首最多兩列」兩條驗收測試。
- **全量 e2e 追加修正**：`project-atomic-save` 的「已確認未儲存匯入」改精確比對——同區段固定渲染的提示句「同時只允許一份已確認未儲存匯入。」會被子字串比對一起命中，標籤一出現就構成 strict mode 重複，屬既有斷言的時序陷阱；`project-workspace-layout` 的規範識別碼加時間戳，避免同一份檔案的第二個測試撞到規範身份衝突。

#### 第二輪雙軸審查回應（同日）

- **驗收 8 斷言恆真（Spec 軸）**：原本讀 `grid-template-rows`，隱式格線在 computed 裡是 `none`，過濾後永遠 0 列。改成直接量 `.inspection-work-header__controls` 各 child 的 `top`，得到實際換行行數並斷言 ≤2；三種 viewport 都會真的檢查。
- **驗收 4 只驗右上（Spec 軸）**：補上左上「測項導覽」的角落幾何與最上層斷言，並在點「顯示全部」縮放前後比對兩顆切換鈕的 bounding box，驗證它們位於 React Flow transform 之外。工具列的安全區由 `fitView` 的 `padding: 0.2` 預留，路徑圖例已上移 72px 避開浮動工具列。
- **驗收 6 被誤讀**：跨 viewport 測試是在同一個工作階段連續 `setViewportSize`（1600 → 1200 → 800 → 1600），不重新導頁，因此量得到同一份畫布視角。
- **低頻操作收進「更多」（spec 工作區與導覽第 8 條）**：頁首的「管理欄位」與「複製流程結構」改由一個「更多」選單（`aria-label` 作業更多操作）提供，選單項與動作同源；`ProjectInspectionWorkCopy` 改為可受控元件（受控時只保留對話框），被擋下時的原因文字仍顯示在同一列。焦點還原改在 trigger 的 `mousedown` 擷取，關閉面板後仍回到原本的欄位。
- **portal 主題三層轉發（Standards 軸）**：`sideHost` 與 `controlsHost` 改由 `WorkbenchHostsContext` 提供，WorkPane／WorkEditor 直接讀取，props 只剩下真正跨層的資料。
- **保存狀態配色重複**：抽出 `src/saveState.ts` 的 `saveStateTagColor`，頁首與作業頁共用。
- **workspacePanels**：移除沒有呼叫端的 `closeItemNavigation`；`selectItem` 改名 `onItemSelected`（它只在精簡版收面板）；新增「離開精簡版且非使用者收合時恢復常駐」的效應；切換鈕的 `aria-pressed` 改為反映實際可見性（精簡版只有覆蓋層是測項時才算展開）。
- **夾具還原（testing.md）**：`project-workspace-layout` 的 `afterAll` 刪掉自己寫入的共用 `catalog.json`，讓目錄回到預設。
- **判定不改**：`PROJECT_WORKSPACE_PATH`（`/projects/workspace`）與 `routes.tsx` 的相對路徑 `projects/workspace` 字面不同，不算重複；`styles.css` 單檔承載全部樣式是 repo 既有慣例（覆寫 Divergent Change 判斷）；各 e2e 自帶 `seedCatalog`／`seedActiveStandard` 也是既有慣例，只補上夾具還原。

#### 第三輪雙軸審查回應（同日）

- **規格軸：測項名稱被收合**。`styles.css` 在 `max-height: 720px` 與 `max-width: 720px` 都把 `.inspection-work-header p` 設為 `display:none`，而那個 `p` 正是測項名稱，800×700 下違反驗收 8「項目名稱保持可見」。改為只收眉列（`__eyebrow`），名稱一律保留，並在佈局規格補「頁首含測項名稱」斷言。
- **規格軸：開關面板後的原位斷言**。驗收 4 還要求「開關面板後仍在原位」，原本只驗縮放；補上關閉再展開後重新比對兩顆切換鈕的角落幾何與最上層。兩段角落斷言也抽成 `cornerState` helper，消除重複。
- **規格軸：精簡版工具列被測項導覽遮住**。測項導覽覆蓋面板（左 8px、寬 320px、z-index 31）會蓋住置中的浮動工具列（z-index 8），原本只在素材面板開啟時位移。補一條精簡版規則：覆蓋層是測項導覽時工具列改 `left: calc(50% + 164px)`、`max-width: calc(100% - 344px)`，並在 e2e 斷言工具列左緣不落在面板之下。
- **標準軸：留言區段**。`docs/agents/issue-tracker.md` 規定討論紀錄須附在 `## Comments` 區段，原本的 `## Addendum` 與兩個回應段落改為 Comments 底下的三、四級標題。
- **標準軸：斷點常數**。新增 `src/layoutBreakpoints.ts` 作為 TypeScript 側唯一寫死斷點的地方，`App`、`workspacePanels`、`ProjectInspectionWorkTab` 都改引用它；CSS 的 `@media` 無法匯入常數，`styles.css` 對照處已加註同步要求（判斷性取捨）。
- **標準軸：死分支**。`ProjectInspectionWorkCopy` 與 `ExternalUploadQr` 的非受控分支只為測試存在，生產路徑永遠受控；兩者改成必填 `open`／`onOpenChange`，`ExternalUploadQr` 的測試改用受控包裝層。
- **不處理並說明**：`InspectionWorkbenchPrototype.tsx` 內的 `useMediaQuery` 是 Prototype 自己的副本，本票要求不再修改 Prototype，故不抽取共用。

#### 第四輪雙軸審查回應（同日）

- **複製入口判定不等價（標準軸，真 bug）**：`copyAvailable` 用「存在另一份目標的作業」推論，但分離模式的 UAV 與 GCS 彼此不是合法來源（只有共同作業才是），會出現點了沒反應的選單項。改成直接呼叫 `ProjectInspectionWorkCopy` export 的 `legalSources`，入口與對話框共用同一份判定，也順勢消除重複。
- **註解失實**：`layoutBreakpoints.ts` 聲稱 `styles.css` 已加對照註解，實際沒有；已在 `styles.css` 專案模式區塊補上與該檔對照的說明（CSS 的 `@media` 無法匯入常數，900／720 改動時兩邊同步）。
- **一個概念三個名字**：`SaveState` 在 `saveState.ts`、`ProjectInspectionWorkTab` 與 `ProjectModeHeader` 各有一份；工作台與頁首統一使用 `saveState.ts` 的 `SaveState`，刪除 `ProjectSaveState` 別名與工作台的本地型別。（`ProjectInformationPage`／`StandardEditorPage` 的本地 `SaveState` 屬既有其他頁面，不在本票範圍。）
- **`panels?` 可選分支**：改成 `WorkspacePanelsContext`，由專案頁面提供、工作台讀取，獨立渲染時退回 context 預設值；`ProjectInspectionWorkTab` 的 props 少一項，18 個測試檔不需改動。
- **面板覆蓋／常駐沒有斷言（規格軸）**：佈局規格補上三種 viewport 對 `data-layout`、`.material-panel` 與 `.item-navigation` 的 `position` 斷言，並斷言面板與畫布垂直重疊（不整塊移到畫布下方）。這同時讓 `data-layout` 成為有使用者的觀測點。
- **`zh-TW` 的四個 `inspectionPrototype.*` 鍵**：屬使用者在本票之前就已修改但尚未提交的 Prototype 文字（`InspectionWorkbenchPrototype.tsx` 的對應修改同屬其未提交工作）。本票只提交共用的 i18n 檔，刻意保留這四個鍵以免破壞該未提交工作；不刪除、也不提交 Prototype 兩檔。
- **工具列收合門檻 980 而非 Prototype 的 900（判斷性）**：量測顯示展開後列寬約 965px；若用900，1200×800 一般版在素材面板關閉時可用寬僅948px，工具列會水平溢位（驗收 7 禁止）。980 讓1600 寬度（畫布約1008px）完整展開七組、其餘收進「更多」；「選取／拖移」標為 secondary 同理（可由「更多」操作，且不屬於規格明定必須直接可用的四項：情境定位、新增情境、顯示全部、完成檢測）。

#### 第五輪（終輪）雙軸審查回應（同日）

- **規格軸：901–965px 帶工具列溢位（真 bug，已實測證實）**。一般版素材覆蓋面板開啟時，工具列 `max-width: calc(100% - 384px)` 在 940px 視窗只有 354px，收合後仍可見的五項內容寬 387px，右端「完成檢測」滑到面板下方（違反驗收 7）。為此在佈局規格新增 940px viewport 並補「工具列右緣不得進入素材覆蓋面板」斷言，先讓測試紅燈；再於素材面板開啟時把情境定位縮到 72px、按鈕 padding 壓到 `5px 4px`，使五項完整放得下。過程中發現 e2e 是對 `dist` 靜態檔跑（`playwright.config.ts` 的 `--static-dir dist`），CSS 改動後必須先 `vite build` 才會生效。
- **標準軸：孤兒鍵**。`projectWorkspace.headerLabel` 已無任何引用（`.workspace-project-header` 與其 CSS 早已刪除），依 `docs/engineering/product-development.md`「直接移除過時的程式路徑」刪除。
- **標準軸：註解失實**。`projectSections.ts` 原本宣稱頁首、專案頁、總覽「共用同一份順序」，實際只有 `ProjectModeHeader` 從 `PROJECT_SECTIONS` 渲染；改為如實描述目前的使用範圍。
- **標準軸：驗證紀錄**。第一輪之後的修正（第 2–5 輪）沒有對應的執行紀錄，依 `docs/engineering/testing.md` 補上「驗證紀錄（第 2–5 輪）」段，逐輪列出實際執行的檢查與測試範圍。
- **不處理並說明**：`InspectionCanvasToolbar` 的 `moreEntries` 與可見按鈕 JSX 各存一份 label／handler、剪貼簿回饋在 `ProjectModeHeader` 與 `ExternalUploadQr` 各一份、六處 `WorkspaceShell title={…} showHeader={false}` 的 `title` 不再渲染——均屬判斷性重複，改動面大於收益，維持現狀。

#### 驗證紀錄（第 2–5 輪，同日）

第 1 輪的驗證範圍見上方「Addendum 完成記錄」。後續四輪逐輪執行的範圍如下，皆為實際執行：

- **第 2 輪**：`tsc`／`eslint`／改動檔案 `prettier --check`／`vite build` 全綠，`dist` 無 Prototype 特徵字串；Vitest 逐檔執行 6 個受影響檔案（`styles`、`App`、`ProjectWorkspaceNavigation`、`ProjectWorkspacePage`、`ProjectCreatePage`、`ProjectInspectionWorkCanvasToolbar`，共 55 個測試）全過；Playwright 全量 37/37（含新增的跨 viewport 保留畫布視角、頁首最多兩列兩條測試）。
- **第 3 輪**：同上的靜態檢查與 build；Vitest 逐檔 24 個受影響檔案全過（含 `ProjectInspectionWorkCopy`、`ProjectInspectionWorkFields`、`ProjectInspectionWorkTab*`、`ProjectInspectionWorkSidePanel` 等）；Playwright 全量 37/37。期間 `project-workspace-layout` 的列數斷言由 `gridTemplateRows`（computed 為 `none`，恆真）改為量測控制列 child 中心點，並修正 `align-items: center` 造成的誤判。
- **第 4 輪**：同上的靜態檢查與 build、`dist` 無 Prototype；Vitest 逐檔執行 `ProjectInspectionWorkCopy`、`ExternalUploadQr`、`ProjectInspectionWorkTab`、`ProjectInspectionWorkFields`、`ProjectInspectionWorkCanvasToolbar`、`styles` 全過；Playwright 全量 37/37。
- **第 5 輪**：`prettier --check`（改動檔案）／`tsc`／`eslint`／`vite build` 全綠，`dist` 無 Prototype；Vitest 逐檔 `styles.test.ts`（13）、`App.test.tsx`（5）、`ProjectWorkspaceNavigation.test.tsx`（5）全過；`project-workspace-layout.spec.ts` 新增 940px viewport 後先紅燈（實測 `scrollWidth 387 > clientWidth 354`，證實規格軸發現），修正 CSS 後該檔 2/2 通過；Playwright 全量 37/37。

註：e2e 是對 `dist` 靜態檔執行（`playwright.config.ts` 的 `--static-dir dist`），每次 CSS 改動後都先 `npx vite build` 再跑，避免測到過時的產物。

#### 第六輪（確認輪）雙軸審查回應（同日）

- **規格軸零發現**：缺失／不對與 scope creep 兩類皆無，逐條對照票 1–9 與驗收 1、3、5、9 均成立。
- **標準軸：`layoutBreakpoints.ts` 註解再次失實**。原稱「TypeScript 側只在這裡寫死數字」，但 e2e 與 `styles.test.ts` 也各自寫死。改成把常數改為可匯入的數值（`COMPACT_HEADER_PX`／`COMPACT_LAYOUT_PX`／`WIDE_LAYOUT_PX`／`TOOLBAR_COLLAPSE_CONTAINER_PX`，查詢字串由數值組成），e2e 佈局規格與 `styles.test.ts` 的 `@container` 門檻都改引用這些常數，註解改為「`src` 生產碼只在這裡寫死數字」。
- **標準軸：`workspace-helpers` 用 `/更多/` 模糊比對再 `.first()`**，可能誤中工具列的「畫布更多操作」。改為直接定位頁首的 `.app-header-more`（兩處：外部上傳入口與系統管理入口）。
- **判定不改**：`useWorkspacePanelsState` 在 context 已提供時仍執行一次 fallback hook，是 Rules of Hooks 的必然（hook 必須無條件呼叫），狀態不會被使用。
- **第六輪驗證**：`prettier --check`／`tsc`／`eslint`／`vite build` 全綠；`styles.test.ts` 13/13；Playwright 全量 37/37（佈局規格標題同步改為「四種 viewport」）。

#### 第七輪（收尾）雙軸審查回應（同日）

- **規格軸零發現**：缺失／不對與 scope creep 兩類皆無；驗收 11（使用者手動比對）仍未勾選，屬票面已載明的待辦。
- **標準軸硬性違規：無**。剩兩則註解失實已修正：
  1. `layoutBreakpoints.ts` 把 720 說成「工作區選單」trigger 寬度——實際專案四入口在 1080px 收合（`styles.css` 的 `@media (max-width: 1080px)`），720 在 TS 只驅動非專案模式的系統管理下拉（`App.tsx`）。註解改為如實描述，並註明 1080 由 CSS 控制。
  2. 佈局規格的列數註解仍寫「三種視窗」而迴圈已跑四種（第六輪只改了測試標題）；`formal-inspection-tracer` 的「三種 viewport」註解一併改為「各 viewport」。
- **判定不改**：`ProjectWorkspaceNavigation.test.tsx` 對原生 button 的精確比對與既有同型斷言一致（非 AntD，不會撞模糊比對慣例）。
- **第七輪驗證**：`prettier --check`／`tsc`／`eslint`／`vite build` 全綠；Playwright 全量 37/37（首跑 `external-batch-upload` 因上傳計數時序 flake 失敗一次，單獨重跑與第二次全量皆通過，與本輪僅改註解的變更無關）。
