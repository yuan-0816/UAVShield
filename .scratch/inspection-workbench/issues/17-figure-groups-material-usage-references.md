# 17 — 建立報告圖組、素材使用與圖號引用

**What to build:** 讓操作節點直接整理一組或多組圖片證據，從照片區拖入或貼上截圖，管理圖說與排序，並以結構化引用即時顯示穩定圖號。

**Blocked by:** 06 — 完成操作節點、結果節點與基本連線；11 — 建立專案欄位與結構化欄位引用；14 — 建立檢測對象素材區與單檔上傳

**Status:** resolved

- [x] 操作節點可有零個、一個或多個報告圖組；沒有圖組的文字步驟合法。
- [x] 每個圖組具有穩定 ID、單欄或雙欄排列、有序圖片位置及一段共用圖說。
- [x] 可從目前檢測對象照片區把素材拖入節點內指定圖組，並建立使用關聯。
- [x] 可在圖組位置貼上剪貼簿影像；系統先以 PNG 保存為照片素材，再建立使用關聯。
- [x] 同一照片可在同一作業多個圖組使用；照片只要至少有一個引用即顯示已使用。
- [x] 可在圖組內排序圖片、排序圖組或把圖片移至同作業另一圖組，且自動保存。
- [x] 畫布縮圖顯示簡短順序標記；完整圖說可從適當檢視或編輯入口操作。
- [x] 只要圖組至少有一張照片，共用圖說在完成前必填；空圖組本身不阻擋完成。
- [x] 操作文字內可插入同一測項及同一檢測對象作業的圖組引用，不得跨 UAV、GCS 或共同作業。
- [x] 引用只保存目標圖組 ID；圖號依共用步驟、情境、有效路徑與非空圖組順序即時計算。
- [x] 指向空圖組的引用顯示未解決問題；仍被引用的圖組禁止刪除並列出引用位置。
- [x] 從圖組移除圖片只解除該使用位置，不刪除照片區原始素材。
- [x] 測試驗證排序後圖號更新、跨情境引用、空圖組、圖說缺漏、貼上失敗原子性與素材使用狀態。



## Answer

**實作內容**

- 後端資料模型（`backend/src/uavshield/inspection_work/models.py`）：新增 `InspectionFigureUsage`（`usage_id` + `material_id`）、`InspectionFigureGroup`（穩定 `group_id`、`layout` single/double、共用 `caption`、有序 `usages`），掛在 `InspectionCanvasNode.figure_groups`（只有操作節點合法）；`InspectionWorkResponse` 新增 `figure_numbers` 投影欄位；新增四個命令請求模型 `InspectionFigureGroupCreateRequest`／`InspectionFigureGroupDeleteRequest`／`InspectionFigureUsageCreateRequest`／`InspectionFigureUsageDeleteRequest`（共用 `InspectionFigureNodeAddress` 位址，`scenario_id` 空值代表共用步驟）。
- 結構化圖號 token（`backend/src/uavshield/inspection_work/field_tokens.py`）：沿用 U+E000／U+E001 私用字元與 `f:` 欄位 token 同一套模式，新增 `g:` 種別（`serialize_figure_token`、`figure_ids_in`）；`normalize_node_text` 改為同時保護 `f:` 與 `g:` token，手動輸入的 `g:xxx` 純文字不會被解析為引用。
- 圖號投影（`service.py` 的 `figure_numbers(work)`）：共用步驟 → 參與情境依存檔順序 → 各情境有效路徑（`effective_operation_ids` 走訪，答案未定即停止）的操作節點 → 圖組順序，只為非空圖組編號；每次讀回與保存回應都即時計算，情境排序、答案切換、增刪圖片後重新編號。
- 保存驗證（`service.py`）：`validate_figure_groups` 檢查圖組僅限操作節點、圖組 ID 與使用位置 ID 全作業唯一、每個使用位置必須指向本作業照片區存在的照片；`validate_figure_references` 檢查文字 token 必須指向本作業內存在的圖組（跨 UAV／GCS／共同作業一律不解析）、且只有操作文字可帶圖號引用；兩者接在 `save_work` 與 `_apply_structure_change` 的既有驗證鏈後面。`_replace_work` 內建 `_reconcile_material_usages`：每次結構寫入都由已保存圖組重算該作業素材的 `usage_ids`，移除使用位置不會留下懸空關聯。
- 圖組與使用位置命令（`service.py` + `router.py`）：`POST /api/inspection-work/figure-group`（後端鑄 `group_id`）、`DELETE /api/inspection-work/figure-group`（仍被任何文字引用時回 409 `inspection_figure_group_in_use` 並以 `figureGroupInUseLocation` 逐項列出引用位置；情境刪除與情境節點刪除同樣先以 `figure_reference_locations` 攔截，只跳過會隨刪除一起消失的內容）、`POST /api/inspection-work/figure-usage`（後端鑄 `usage_id`，素材不存在回 422）、`DELETE /api/inspection-work/figure-usage`（只解除該位置，素材與其他圖組不動）。素材刪除的 `MaterialInUseError` 改以 `usage_locations` 回傳可讀位置（「共用步驟 1 / 圖組 1」），找不到對應位置時退回原本的 usage id，既有測試不受影響。`figure_completion_issues(work)` 為票 22 準備的完成檢查接縫：只檢查共用步驟與參與情境的有效路徑，非空圖組缺圖說回 `figureCaptionRequired`，token 指向空圖組（或不存在的圖組）回 `figureReferenceUnresolved`，空圖組本身不產生任何問題。`build_scenario_impact.figure_group_count` 改為真實圖組數。
- 前端 token 與投影（`frontend/src/pages/inspectionFieldTokens.ts`、`inspectionFigureNumbers.ts`）：解析器同時解析 `f:` 與 `g:` token（區段型別新增 `{ type: "figure"; groupId }`），新增 `insertFigureSegment` 與 `figureIdsIn`；`figureNumbers(structure)` 以後端相同的走訪規則即時計算圖號，`collectUnresolvedFigureIds` 收集指向空圖組或不存在圖組的引用，`FigureTarget`／`FigureActions`／`FigureContext` 為共用型別。
- 畫布 UI（新檔 `frontend/src/pages/InspectionNodeFigures.tsx`，由 `InspectionWorkCanvas.tsx` 的共用步驟與操作節點渲染）：每節點可有零到多個圖組，每組顯示圖組標題、即時圖號、單欄／雙欄 Radio、上移／下移圖組、刪除圖組（確認對話框）、縮圖（含 1、2… 順序標記、上移／下移、移至其他圖組選單、移除圖片）、拖放區（`FIGURE_MATERIAL_MIME` 載荷）與共用圖說輸入（有照片且圖說空白時顯示紅色 `role="alert"` 提示）；`新增圖組` 為節點唯一入口。節點高度由 `inspectionCanvasLayout.ts` 的 `figureBlockHeight` 依圖組數、排列欄數與縮圖列數成長（共用步驟與情境節點、情境框內容計算同步採用）。`NodeTextArea` 渲染圖號 chip：有號顯示「圖 N」、未編號顯示「尚未編號」、未解決顯示「圖號引用未解決」並可一鍵移除；插入選單新增「插入圖號引用」分組，列出本作業全部圖組（有號以圖號標示，無號以「共用步驟 N 的圖組 M」「情境名的圖組 M」標示）。
- 作業編輯器（`ProjectInspectionWorkTab.tsx`）：圖說、排列、圖組排序、圖片排序、跨圖組移動走既有的 `scheduleSnapshot` 自動儲存（含票 20 新增的 `judgment` 判定參數）；新增／刪除圖組、加入／移除使用位置為明確後端命令（`runCommand`／`applyWorkUpdate` 採用回應並同步 revision），刪除圖組的 409 會組合 `translateApiIssues` 顯示引用位置；加入使用位置與貼上前先 `autosave.waitUntilSaved()`，貼上流程先以 XHR 把剪貼簿影像（非 PNG 先經 canvas 轉檔）送進照片區、成功後才建立使用關聯，上傳或轉檔失敗只顯示錯誤、不建立任何引用，並 invalidate 共用的 `inspection-materials` 查詢使「已使用」即時更新。`WorkEditor` 與素材區共用同一 queryKey，縮圖以 `inspectionMaterialContentUrl` 取圖、`display_name` 作為 title。
- 素材區拖曳（`ProjectInspectionWorkMaterials.tsx`）：照片列新增 `inspection-material-drag` 手柄（`aria-label`「拖曳加入圖組」），拖曳時寫入 `FIGURE_MATERIAL_MIME` 載荷。
- i18n（`frontend/src/i18n/zh-TW.ts`）：`errors.inspectionWork.figure*` 13 個後端訊息鍵、`inspectionWork.figures.*` 30 個 UI 鍵、`inspectionWork.materials.dragToFigure`，全部繁體中文，無硬編碼顯示字串、無表情符號。OpenAPI 重新產製（`pnpm api:types`）。
- 合併與連帶修正：`git merge integration/inspection-workbench`（含票 08 流程問題、09 工具列／ELK 排列／復原歷史、20 作業判定）在 7 個檔案衝突，全部雙邊保留解決（`generated.ts` 以 `pnpm api:types` 重產、`zh-TW.ts` 與 `styles.css` 自動合併）；整合引入的 `elkjs` 需要 `web-worker` 才能通過 `vite build`（其 lockfile 未含此相依），補上 `web-worker` 依賴後建置恢復，屬整合分支既有問題、非本票引入。

**驗證（實際執行的命令與結果）**

- `pnpm typecheck` → 後端 pyright 0 errors、前端 `tsc --noEmit` 通過。
- `pnpm --filter uavshield-frontend lint`（eslint）→ 通過；`uv run --project backend ruff check backend` 與 `ruff format --check backend` → 通過。
- Prettier：本票新增與修改過的檔案以 `prettier --check --end-of-line auto` 通過（整包 `format:check` 在本機 CRLF checkout 下對未修改基線檔案即失敗，屬既有環境問題）。
- `pnpm api:types:check` → exit 0（`frontend/src/api/generated.ts` 與實際 OpenAPI 一致）；`pnpm build` → 通過。
- 後端整合測試：`uv run --project backend pytest backend -q` → 全數通過（含新增 `backend/tests/test_inspection_work_figures.py` 12 個測試：圖組往返與素材關聯、圖號投影依共用步驟／情境順序／有效路徑即時更新、保存驗證（重複 ID、未知素材、未知／不允許引用）、跨作業引用攔截、圖組命令與引用保護、使用位置移除、素材刪除可讀位置、完成檢查（圖說缺漏、空圖組、未啟用分支與移出情境跳過）、情境與節點刪除的跨圖組引用攔截、貼上失敗原子性、OpenAPI schema）；`test_inspection_work_scenario_lifecycle.py` 改以真實圖組使用位置種子資料後全數通過。
- 前端 Vitest 逐檔執行（依 `docs/engineering/testing.md` 逐檔驗收）：`ProjectInspectionWorkFigures.test.tsx` → 6 passed（新增圖組／排列／圖說／插入空圖組引用顯示未解決、拖入照片建立關聯與順序標記與已使用、圖片與圖組排序保存、跨圖組移動與移除只解關聯、貼上先存 PNG 再建關聯且失敗不留引用、被引用圖組禁止刪除並列出位置）；`ProjectInspectionWorkCanvas.test.tsx` → 15 passed；`ProjectInspectionWorkTab.test.tsx` → 14 passed；`ProjectInspectionWorkFields.test.tsx` → 11 passed；`ProjectInspectionWorkMaterials.test.tsx` → 16 passed；`ProjectInspectionWorkDecision.test.tsx` → 6 passed；`ProjectInspectionWorkScenarioLifecycle.test.tsx` → 7 passed；`ProjectInspectionWorkTabNavigation.test.tsx` → 6 passed；`ProjectInspectionWorkMode.test.tsx` → 6 passed；`ProjectInspectionWorkPeriod.test.tsx` → 4 passed；`ProjectInspectionWorkFlowProblems.test.tsx` → 6 passed；`ProjectInspectionWorkJudgment.test.tsx` → 4 passed；`ProjectInspectionWorkCanvasToolbar.test.tsx` → 12 passed；模組檔 `inspectionFieldTokens.test.ts` → 9 passed、`inspectionFigureNumbers.test.ts` → 5 passed、`inspectionCanvasLayout.test.ts` → 11 passed、`inspectionFlowProblems.test.ts` → 10 passed、`inspectionJudgment.test.ts` → 7 passed、`inspectionCanvasHistory.test.ts` → 5 passed、`inspectionCanvasAutoLayout.test.ts` → 5 passed；未受影響的基線檔抽查 `StandardEditorPage.test.tsx`＋`ProjectWorkspacePhotos.test.tsx`＋`InspectionToolsPage.test.tsx` → 53 passed。完整 `vitest run` 會重現已知的 5 秒逾時浮動（大量無關檔案同時逾時），依指示以逐檔結果為準。
- E2E：依指示未執行完整 `pnpm test:e2e`；本票未新增或修改 e2e spec，`pnpm build`（e2e 前置）通過。
- 合併：`git merge integration/inspection-workbench` → 整合分支 tip 3e39b4e 已完全合入本分支（7 個衝突檔雙邊保留），合併後重跑上述型別檢查、lint、api:types、build 與逐檔測試皆通過。
