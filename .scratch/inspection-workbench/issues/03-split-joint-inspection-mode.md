# 03 — 支援分開檢測與 UAV＋GCS 共同檢測

**What to build:** 讓同時適用 UAV 與 GCS 的測項可在「分開檢測」和「UAV＋GCS 共同檢測」間切換，同時保留被停用作業的完整資料並確保只有一種方式參與目前檢測。

**Blocked by:** 01 — 打通單一檢測對象作業的正式讀寫

**Status:** resolved

- [x] 規範只適用單一對象時，只建立並顯示該作業，不顯示檢測方式滑桿。
- [x] 規範同時適用 UAV 與 GCS 時，第一次進入預設建立 UAV、GCS 分開作業並啟用分開檢測。
- [x] 二態滑桿兩端完整顯示分開檢測與 UAV＋GCS 共同檢測名稱，不以不明確的開／關表示。
- [x] 第一次切換到尚不存在的方式時建立空白作業，不自動複製或合併來源內容。
- [x] 切換前顯示將停用及啟用的作業；已有完成作業時仍可在再次確認後切換。
- [x] 被停用作業完整保存內容、素材關聯、工具、狀態及判定，但不參與目前進度、完成驗證或正式結果。
- [x] 切回原方式時直接恢復原作業及其鎖定狀態，不重新初始化或自動合併。
- [x] 進入測項時，單一對象直接顯示該對象；分開方式預設 UAV；共同方式顯示 UAV＋GCS。
- [x] 後端拒絕同一測項同時啟用分開與共同方式，前端不能只靠顯示狀態維護互斥。
- [x] 整合測試重新開啟專案後仍保留目前方式及所有啟用、停用作業資料。

## Answer

**實作內容**

- 後端切換為獨立命令介面：`POST /api/inspection-work/mode`（`backend/src/uavshield/inspection_work/models.py` 的 `InspectionModeSwitchRequest`、`router.py` 端點、`service.py` 的 `switch_mode`）。切換只改 `mode` 欄位；停用方式的既有作業一律不動，第一次切到尚不存在的方式時由 `_ensure_works` 建立空白作業（新 `work_id`、`not_started`、空備註），不複製不合併。
- 互斥由後端強制：`_locate` 先以 `legal_work_targets` 檢查對象是否為規範允許（非法對象仍 404），再以 `active_targets(item, mode)` 檢查該作業是否為目前啟用方式；停用方式的作業讀寫一律回 409 `inspection_work_inactive`，所以前端無法只靠顯示狀態維護互斥。單一對象測項切換方式回 422 `inspection_mode_not_applicable`；`mode` 值不在 `separate`/`joint` 由 Pydantic 拒絕（422 `validation_error`）。回傳值為該測項最新 `InspectionTestItemNav`（含 `mode` 與各作業 `is_active`）。
- 前端二態滑桿：`frontend/src/pages/ProjectInspectionWorkTab.tsx` 的 `ModeSwitcher`（antd `Segmented`），只在 `item.targets.length > 1` 時顯示；兩端為「UAV 與 GCS 分開檢測」與「UAV＋GCS 共同檢測」完整名稱。點擊另一端開啟確認 Modal，列出將停用與將啟用的作業（尚不存在者顯示「將建立空白作業」）；涉及已完成作業時須勾選「我已了解切換的影響」才可確認。成功後以回應更新 workspace 快取並把選取對象重設為新方式的預設（分開→UAV、共同→UAV_GCS）；失敗時錯誤顯示在 Modal 內且保留原方式。
- 進入測項的預設對象沿用 `defaultTarget`（單一對象→該對象、分開→UAV、共同→UAV_GCS），共同方式下不再顯示 UAV/GCS 對象切換。
- API 型別由 `pnpm api:types` 產生（`frontend/src/api/generated.ts` 新增 `/api/inspection-work/mode` 與 `InspectionModeSwitchRequest`）；`frontend/src/api/inspectionWork.ts` 新增 `switchInspectionMode`。所有文字經 `frontend/src/i18n/zh-TW.ts` 的 `inspectionWork.mode`、`inspectionWork.modeSwitch` 與 `errors.inspectionWork.{inactiveWork,modeNotApplicable}`。
- 整合 `integration/inspection-workbench`（票 01/02/04/12）：`service.py` 衝突以票 04 的 `project_lock`＋`_resolve`/`_load` 結構為基礎重放 `switch_mode`；`ProjectInspectionWorkTab.tsx` 衝突合併兩側 import 與 autosave 流程；票 02 的章節預設收合改以先展開章節更新本票測試；票 02 共同檢測測試原以「畫面無任何 radio」表達「無對象切換」，改為精確斷言無 UAV/GCS 對象 radio 且滑桿保持共同檢測選取，保留兩側意圖。

**驗證命令與結果**

- `uv run --project backend pytest backend` → 341 passed。
- `uv run --project backend pytest backend/tests/test_inspection_work_mode.py` → 7 passed（涵蓋：切到共同建立空白共同作業且分開資料不動、切回還原原作業含已完成鎖定狀態、停用方式讀寫回 409、單一對象切換回 422 且不落盤、未知測項 404、非法 mode 值 422、重新開專案保留方式與全部啟用/停用資料、OpenAPI 端點存在）。
- `pnpm --filter uavshield-frontend exec vitest run src/pages/ProjectInspectionWorkMode.test.tsx src/pages/ProjectInspectionWorkTab.test.tsx src/pages/ProjectInspectionWorkTabNavigation.test.tsx src/pages/ProjectWorkspacePage.test.tsx src/pages/ProjectWorkspaceLiveCatalog.test.tsx` → 5 檔 40 passed（依 `docs/engineering/testing.md` 逐檔執行受影響測試）。
- `pnpm typecheck` → 通過（pyright 0 errors、tsc 無錯誤）。
- `pnpm --filter uavshield-frontend lint`（eslint）通過；`uv run --project backend ruff check backend` 與 `ruff format --check backend` 通過；本機新增/修改檔案以 prettier 重算內容與現況一致，僅既有 CRLF 基線差異（同票 01 記錄）。
- `pnpm api:types:check` → exit 0（重跑 `pnpm api:types` 與已提交 `generated.ts` 一致）。
- `pnpm --filter uavshield-frontend exec vitest run`（整包）→ 6 failed，全為既有 5 秒逾時 flake（含未接觸的 RocDatePicker、App、ProjectCreatePage 等）；失敗檔逐檔重跑皆全過，依 `docs/engineering/testing.md` 以逐檔結果作為驗收。
- `pnpm test:e2e` → `pnpm build` 成功；23 passed、7 failed。7 個失敗全為整合分支既有問題、與本票無關：以同一命令在整合分支尖端 `81e9d50`（不含本票任何變更）重跑同樣 4 個 spec，失敗完全相同的 7 個測試（`project-atomic-save` 2、`project-open-save` 2、`standard-metadata-binding` 2、`unsaved-navigation-guard` 1）；這 4 個 spec 未涵蓋檢測作業頁，票 02/04/12 的紀錄亦未執行過 E2E。本票涉及範圍的 Vitest 逐檔測試全過（見上）。
- `git merge integration/inspection-workbench` → 已合併 `81e9d50`（含票 02/04/12），衝突以保留兩側意圖解決：`service.py` 以票 04 的鎖結構重放 `switch_mode`、`ProjectInspectionWorkTab.tsx` 合併 autosave 與滑桿、票 02 的測試改為精確斷言。
