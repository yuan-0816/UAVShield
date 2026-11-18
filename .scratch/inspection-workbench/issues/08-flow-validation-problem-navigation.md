# 08 — 建立流程驗證與問題定位

**What to build:** 即時檢查專案共用步驟與每個情境決策樹的結構問題，在畫布標示、統計並提供可定位的問題清單，防止不完整流程被完成。

**Blocked by:** 07 — 完成判斷節點與有效路徑

**Status:** resolved

- [x] 後端與前端使用相同領域規則檢查入口、循環、跨情境、唯一後續、判斷選項、結果可到達性及空白操作內容。
- [x] 編輯中允許保存不完整結構，重新開啟後問題仍可繼續修正。
- [x] 問題節點使用紅色外框或文字，問題連線使用紅色虛線，且不能只依顏色表達。
- [x] 下方工具列持續顯示流程問題數量，但新增或修改時不自動展開清單。
- [x] 點擊問題數量後，在右側素材區上方展開完整問題清單。
- [x] 每個問題包含可理解原因及穩定定位資訊；點擊後平移、縮放並選取相關節點或連線。
- [x] 若問題同時涉及來源與目標，定位後能同時看到兩端。
- [x] 問題修正後，畫布標記、數量與清單即時更新。
- [x] 嘗試完成而仍有流程問題時被阻擋並自動展開清單。
- [x] 問題清單 API 回應為結構化資料，不要求前端解析後端文字猜測位置。
- [x] 測試涵蓋至少空白入口、未接結果、孤立結果、循環、跨情境、判斷選項不足與重複選項。

## Answer

**實作內容**

- 後端驗證核心在 `backend/src/uavshield/inspection_work/flow_validation.py` 的 `collect_flow_problems(common_steps, scenarios)`：以 12 種 `problem_type` 回報入口缺失、空白操作（共用步驟與可到達操作）、未接結果（情境沒有可到達的結果節點）、孤立結果、循環、跨情境連線、連線端點無效、重複後續、判斷問題空白、選項不足、選項空白與選項重複（不分大小寫）。每個問題是結構化資料：`message_key`（i18n 資源鍵）、`scenario_id`（共用步驟為 null）、`element_kind`（scenario／node／connection）與 `element_ids`（後端產生的穩定識別碼），前端不必解析訊息文字即可定位。移出本次檢測的情境不參與檢查；演算法、正規化與產出順序與前端模組逐條對齊。
- 結構化清單 API：`GET /api/inspection-work/flow-problems`（`router.py` 端點、`service.flow_problems`、模型 `FlowProblem` 與 `InspectionFlowProblemsResponse`），回傳專案／章節／作業識別、revision、問題陣列與 count，附 OpenAPI schema 回歸測試。後端是驗證權威：`validate_canvas` 只擋結構非法的保存，流程問題在編輯中照常保存、重新開啟後仍可繼續修正，供票 22 的完成命令直接重跑同一函式。
- 前端同規則模組 `frontend/src/pages/inspectionFlowProblems.ts` 鏡射後端演算法：`collectFlowProblems(structure)` 從目前結構即時計算；`locateTargets(structure, problem)` 對連線問題回傳每條連線的來源與目標節點；`guardCompletionByFlowProblems(problems, expandProblemList)` 是票 22 的完成閘門（有問題時展開清單並回報阻擋），`WorkEditor` 內已留接縫註解指向該用法。
- 畫布標示（`frontend/src/pages/InspectionWorkCanvas.tsx`）：問題節點加紅色虛線外框（`inspection-canvas-node--error`、情境框 `inspection-canvas-scenario--error`）與節點內錯誤文字清單（共用的 `NodeErrorList`）；問題連線加 `inspection-path--error` class（紅色虛線 CSS）與文字徽記「問題」（`ScenarioEdge` 的 `data.hasProblem` → `inspection-canvas-edge-problem`），不只依顏色表達。原票 07 的 `decisionErrors` 與四個重複 i18n key 移除，判斷節點改由同一份流程問題驅動。
- 工具列與清單：畫布下方工具列新增「流程問題 N」按鈕（`aria-expanded`，數量本身即文字訊息），新增或修改只更新數量與標記、不自動展開清單；點擊後在素材區（`ProjectInspectionWorkMaterials`）上方展開 `InspectionFlowProblemList`，每項含可讀原因（`inspectionWork.flow.*`）與所屬情境脈絡（共用步驟或情境名稱），點擊送出 `locateRequest`，畫布以 `fitView` 平移縮放並選取目標節點或連線，連線問題的定位同時納入來源與目標兩端。標記、數量與清單都由同一份計算結果派生，問題修正後即時更新。
- 使用者可見文字全數位於 `frontend/src/i18n/zh-TW.ts` 的 `inspectionWork.flow.*`；API 型別由 `pnpm api:types` 產生。

**測試範圍**

- 後端 `backend/tests/test_inspection_work_flow_problems.py`（6 tests）：結構化空清單、空白入口／空白共用步驟／空情境（含重開後仍回報）、未接結果與孤立結果、判斷問題與選項四類、循環／跨情境／端點無效／重複後續（API 無法持久化的狀態以函式 seam 直測）、OpenAPI schema。
- 前端規則模組 `frontend/src/pages/inspectionFlowProblems.test.ts`（10 tests）：與後端相同的案例對齊、排除情境、定位目標（含連線兩端）、完成閘門的阻擋與展開。
- 元件 `frontend/src/pages/ProjectInspectionWorkFlowProblems.test.tsx`（6 tests）：工具列持續顯示數量且修改即時更新但不自動展開、點擊數量後清單在素材區上方展開並列出原因與情境、點擊項目平移縮放並選取節點、連線問題定位同時看到兩端並選取連線、問題節點紅色外框與錯誤文字、問題連線紅色虛線與文字標記。

**驗證命令與結果**

- `uv run --project backend pytest backend -q` → 485 passed（含整合 `integration/inspection-workbench` 後的全部測試）。
- `uv run --project backend pyright --project backend` → 0 errors；`uv run --project backend ruff check backend` → All checks passed；`ruff format --check backend` → 101 files already formatted。
- `pnpm typecheck` → 通過（pyright 0 errors、tsc 無錯誤）。
- `pnpm --filter uavshield-frontend lint`（eslint .）→ 通過。
- `pnpm api:types:check` → exit 0（`generated.ts` 由 `pnpm api:types` 重新產生，未手工合併）。
- 受影響測試依 `docs/engineering/testing.md` 逐檔執行，全數通過：`inspectionFlowProblems` 10、`ProjectInspectionWorkFlowProblems` 6、`ProjectInspectionWorkCanvas` 15、`ProjectInspectionWorkDecision` 與 `ProjectInspectionWorkScenarioLifecycle`（同批 5 檔共 44 passed）、`ProjectInspectionWorkMode` 6、`ProjectInspectionWorkTabNavigation` 6、`ProjectInspectionWorkTab` 14、`ProjectInspectionWorkPeriod` 4、`ProjectInspectionWorkFields` 11、`ProjectInspectionWorkMaterials` 通過。其中 6 檔整批跑一次出現已知的 5 秒逾時 flake（`.scratch/test-infra-flake`），逐檔重跑全數通過。
- 本票新增與修改的檔案皆通過 `prettier --check`；整批 `format:check` 因本機 `core.autocrlf=true` 使未接觸檔案的工作副本為 CRLF 而失敗，已以未接觸的 `src/errata.ts` 在本 worktree 與主倉庫複現，屬票 01／03 記錄的既有基線，非本票變更造成。
- `pnpm test:e2e` 依指示略過：現有 e2e spec 未涵蓋檢測畫布，本票不新增 spec。
- `git merge integration/inspection-workbench` → 已合併（含票 11、19），衝突檔保留兩側：`models.py`／`router.py`／`service.py` 同時保留 FlowProblem 模型、端點與欄位／期間模型及 import，`InspectionWorkCanvas.tsx`／`ProjectInspectionWorkTab.tsx` 同時保留流程問題與欄位 props，`frontend/src/api/generated.ts` 以 `pnpm api:types` 重新產生，合併後重跑全部後端與受影響前端測試。
