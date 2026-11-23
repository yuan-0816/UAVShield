# 13 — 完成專案工具清單與作業工具選擇

**What to build:** 讓檢測人員在專案內集中維護本案工具，再於每份檢測對象作業選擇實際使用工具或 N/A，並防止相同工具同時存在兩個版本。

**Blocked by:** 03 — 支援分開檢測與 UAV＋GCS 共同檢測；04 — 建立 revision 保護與統一自動儲存；12 — 建立全域工具、測項工具設定與專案快照

**Status:** resolved

- [ ] 專案工作區提供獨立檢測工具頁籤，集中顯示與編輯專案工具，不在此頁選擇作業實際使用工具。
- [ ] 可搜尋全域工具並帶入目前最新名稱與版本；也可建立只屬於本專案的工具。
- [ ] 兩種新增方式都只修改目前專案，不提供寫回全域工具清單。
- [ ] 新增專案工具預設加入當下測項候選；其他測項需明確加入同一工具，不建立重複資料。
- [ ] 相同來源 ID 必視為同一工具；無來源 ID 時以整理後、不分大小寫的完整名稱判斷相同。
- [ ] 同一專案同一工具只允許一個版本；嘗試新增不同版本時引導修改既有工具。
- [ ] 修改名稱或版本同步更新本專案全部引用；任一受影響作業已完成時阻擋並列出需重新開啟的作業。
- [ ] 仍被作業使用的專案工具不能刪除，並列出測項及檢測對象引用位置。
- [ ] 每份作業具有未確認、使用工具、N/A 三種互斥狀態；使用工具至少一項，N/A 不能同時選工具。
- [ ] 右側本作業使用工具固定展開並依名稱排序；切換檢測對象後顯示其獨立選擇。
- [ ] 未確認工具狀態可保存進行中資料，但在完成檢測時形成缺漏。
- [ ] 測試驗證 UAV、GCS、共同作業彼此隔離，停用方式不參與目前結果但資料保留。

## Answer

### 實作內容

- 後端「專案工具」領域（新模組 `backend/src/uavshield/inspection_tools/project_tools.py`）：
  - `ProjectToolsService`：清單依整理後名稱不分大小寫升冪排序；`add_tool` 以「相同來源 ID 必為同一工具、無來源 ID 時以整理後不分大小寫的完整名稱判斷」決定身分，同身分同版本只把新測項加入 `test_item_ids`（200，不建重複資料），不同版本回 409 並附既有工具名稱版本引導修改；從全域加入時帶入目前最新名稱與版本（忽略送入值）、停用工具不可加入、來源不存在回 404；兩種新增方式都只寫入該專案 `project.json`，不寫回全域清單。
  - `update_tool`：改名稱或版本同步全部引用（作業以 `tool_id` 引用），任一引用作業已完成即 409 並以 issues 列出需重新開啟的測項與檢測對象；同專案同名工具衝突也阻擋。`delete_tool`：仍被任何 UAV／GCS／UAV＋GCS 作業勾選即 409 並列出引用位置，否則 204。
  - 契約模型 `models.py` 新增 `ProjectToolsResponse`、`ProjectToolAddRequest`、`ProjectToolUpdateRequest`、`WorkToolReference`；`router.py` 新增 `GET/POST /api/inspection-tools/project` 與 `PUT/DELETE /api/inspection-tools/project/{tool_id}`，並補專案層錯誤轉譯；`main.py` 組裝 `ProjectToolsService`。
  - 鎖共用：新增 `backend/src/uavshield/project_locks.py`，`project_lock` 從 `inspection_work/service.py` 移入，專案工具編輯與作業儲存共用同一把每專案鎖；同時移除 `inspection_work/__init__.py` 對 service 的急切再匯出，解除與 `projects.models` 的循環 import。
- 作業工具選擇（屬檢測對象作業聚合，走 revision 保護的既有保存路徑 `PUT /api/inspection-work/work`）：
  - `inspection_work/models.py`：`WorkToolState`（`unconfirmed`／`using`／`na`）、`InspectionWorkData.tools_state` 與 `tool_ids`、`InspectionWorkResponse` 與 `InspectionWorkSaveRequest` 同步擴充（保存為完整作業快照）。
  - `inspection_work/service.py`：`save_work` 驗證三態互斥（使用工具至少一項、N/A 與未確認不得攜帶工具）、工具必須存在於本案清單且已加入目前測項、`tool_ids` 去重；`next_status` 加入保存工具或 N/A 即轉進行中，未確認可保存進行中資料但仍保持未確認（完成檢測的缺漏阻擋由票 22 的完成驗證消費此狀態）。
- 前端：
  - `frontend/src/api/projectTools.ts`（新）與 `frontend/src/api/messages.ts` 的 `translateApiIssues`。
  - `frontend/src/pages/ProjectToolsTab.tsx`（新，含 `ProjectToolsTab.test.tsx`）：專案工作區「檢測工具」頁籤——加入測項選擇器（預設目前測項）、搜尋全域工具帶入最新名稱版本加入、建立專案專屬工具、本案工具清單（來源標籤與可用測項）、編輯 Modal（已完成作業阻擋時於 Modal 內列出需重新開啟的作業）、刪除（列出測項與檢測對象引用）。
  - `frontend/src/pages/ProjectInspectionWorkTab.tsx`：右側「本作業使用工具」固定展開、候選依名稱排序、未確認／使用工具／N/A 三態互斥、使用工具勾選清單與就地缺漏提示；備註與工具選擇合併為同一份快照經 `useAutosave` 自動儲存；新增 `onSelectionChange` 通知目前測項。`ProjectWorkspacePage.tsx` 以 `currentTestItemId` 狀態把目前測項帶給工具頁籤作為預設加入測項。
  - i18n `frontend/src/i18n/zh-TW.ts`：新增 `projectTools.*`、`inspectionWork.tools.*`、`errors.inspectionWork.tools*`、`errors.inspectionTools.project*`；`pnpm api:types` 更新 `generated.ts`。

### 驗證命令與結果

- `uv run --project backend pytest backend` → `362 passed in 123.69s`（含新增 `backend/tests/test_project_tools.py` 7 個案例與 `backend/tests/test_inspection_work_tools.py` 2 個案例：預設加入當下測項、全域最新版本且不回寫、同身分加入其他測項不建重複、版本衝突 409 引導、來源 ID 身分不受全域改名影響、無效測項／停用／未知來源、已完成作業阻擋更新並列出作業、引用中不可刪除、三態互斥與 422 明細、保存持久化、UAV／GCS／共同作業隔離與停用方式資料保留、未確認可保存進行中）。
- `pnpm typecheck` → pyright `0 errors`、前端 `tsc --noEmit` 通過。
- `pnpm lint:backend` → `All checks passed!`、`79 files already formatted`；`pnpm --filter uavshield-frontend lint` → 通過。
- `pnpm api:types:check` → exit 0（`generated.ts` 與 OpenAPI 一致）。
- 前端逐檔驗收（`docs/engineering/testing.md`）：21 個測試檔全數通過，含新增 `ProjectToolsTab.test.tsx`（7 個案例）與 `ProjectInspectionWorkTab.test.tsx`（14 個案例）；整批快速連跑時出現已知的逾時浮動（`.scratch/test-infra-flake`），以逐檔重跑結果為準。
- `git merge integration/inspection-workbench`（4a65208，併入票 14）→ 衝突 4 檔：`inspection_work/models.py`、`inspection_work/service.py`、`api/inspectionWork.ts`、`i18n/zh-TW.ts`，全部雙向保留解決；整合側舊版 `project_lock` 定義移除，統一使用 `project_locks.py`（避免兩把鎖失去互斥）。合併後重跑後端全檔 362 passed、`pnpm typecheck`、雙側 lint、`pnpm api:types:check` 與受影響前端測試全數通過。
- 未執行 Playwright E2E：整合分支已知基線問題於平行分支修正，E2E 由整合驗收票（26）統一執行。
