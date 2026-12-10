# 06: 保留模式切換前的上傳目的地

**What to build:** 檢測人員在分開檢測與一起檢測之間切換時，既有上傳工作與素材保持原目的地，新工作只能使用目前啟用的作業；需要沿用舊素材時，檢測人員可明確複製，而不是由系統自動搬移或合併。

**Blocked by:** 03: 完成外部行動裝置批次上傳; 04: 讓本機上傳跨測項持續執行.

**Status:** resolved

- [x] 分開檢測與一起檢測互換時保留既有檢測對象作業與已提交素材，不自動搬移、合併或刪除。
- [x] 模式切換前已建立的本機與外部上傳工作，繼續完成到入列時固定的原目的地。
- [x] 模式切換後建立的新工作只能使用目前啟用的檢測對象作業。
- [x] 外部頁在分開檢測時只提供 UAV、GCS，在一起檢測時只提供 UAV＋GCS，且畫面更新不改變已入列工作。
- [x] 本機入口同樣拒絕把新工作送往目前停用的作業。
- [x] 上傳中心與外部頁保留停用目的地標示；素材列不顯示停用作業的素材，也不會被誤顯示為目前作業。
- [x] ~~檢測人員可明確將已提交素材複製到目前啟用的作業；複製建立新的素材關聯且不刪除來源。~~（2026-12-10 撤回：使用者不需要停用素材 UI，後端 copy 契約保留。）
- [x] 系統不提供對未完成工作變更目的地的操作，避免同一檔案在傳送途中改變歸屬。
- [x] HTTP 整合測試涵蓋模式切換與建立／完成工作之間的競態，證明舊工作可完成、新工作受目前模式約束。
- [x] Playwright 端對端測試同時涵蓋外部與本機來源、停用目的地標示；~~明確複製流程~~已依 2026-12-10 回饋撤回。
- [x] 依工程測試規範保存本票 red-before-green、精準測試與相關回歸測試證據。

## Comments

### 實作摘要

- `InspectionWorkService` 新增 `_locate_stored_work`：只驗證作業合法存在，不要求目前模式仍啟用。`commit_staged_upload` 改用它，因此切換前入列的本機與外部工作都能完成到原目的地；`copy_material` 的來源也改用它，目的地仍用 `_locate`，所以複製只能進入目前啟用的作業。
- `GET /api/inspection-work/materials` 新增選用 `include_inactive=true`，讓停用作業的已提交素材可被讀取；預設讀取停用作業仍回 `inspection_work_inactive`。
- 素材面板新增「已停用作業的素材」區塊，逐作業標示「UAV（已停用）」等名稱，並提供明確的「複製到目前作業」動作；複製沿用既有 materials/copy 契約，建立新素材且不刪除來源。區塊每 5 秒重讀，讓切換後才完成的工作也會出現。
- 外部上傳頁將已入列但目的地目前停用的工作標示為「（已停用）」；新批次仍只使用 `/upload/api/destinations` 回傳的啟用目標。
- 未新增任何變更未完成工作目的地的端點；`upload_ingress/jobs.py` 未修改。

### Red-before-green

1. 後端競態測試先失敗：

```
uv run --project backend pytest backend/tests/test_upload_mode_switch.py -q
```

失敗重點：切換後完成舊工作回 `409 inspection_work_inactive`；從停用作業複製素材也回 `409 inspection_work_inactive`。修正後 4 個測試全數通過。

2. 外部頁停用標示先失敗（`pnpm --filter uavshield-frontend exec vitest run src/pages/ExternalUploadPage.test.tsx`）：

```
ExternalUploadPage.test.tsx:542
Unable to find a label with the text of: 6.1.2 地面站盤查 · UAV（已停用）
```

3. 素材面板停用區塊先失敗（暫時 `git stash push -- frontend/src/pages/ProjectInspectionWorkMaterials.tsx` 後執行該檔精準測試）：

```
ProjectInspectionWorkMaterials.test.tsx:1849
Unable to find role="region" and name "已停用作業的素材"
```

### 精準測試（通過）

- `uv run --project backend pytest backend/tests/test_upload_mode_switch.py -q`：4 passed。
- `pnpm --filter uavshield-frontend exec vitest run src/pages/ProjectInspectionWorkMaterials.test.tsx src/pages/ExternalUploadPage.test.tsx`：55 passed。
- `pnpm --filter uavshield-frontend exec vitest run src/pages/ProjectInspectionWorkMode.test.tsx`：6 passed（該檔與其他檔案並行時曾因既有負載逾時，單檔重跑通過）。
- `PLAYWRIGHT_PORT=8131 npx playwright test e2e/project-inspection-work-mode-upload.spec.ts`：1 passed，涵蓋外部工作、本機工作、停用標示與明確複製。

### 回歸測試

- `uv run --project backend pytest backend -q --deselect backend/tests/test_upload_ingress.py::test_threaded_listener_keeps_working_addresses_when_one_bind_fails`：全數通過。
- 上述 deselected 測試在本機因 Windows `WinError 10013`（位址被保留／拒絕綁定）失敗，與本票變更無關。
- `pnpm --filter uavshield-frontend exec vitest run` 相關檔案：`ProjectInspectionWorkTab.test.tsx`、`ProjectInspectionWorkLocalUploads.test.tsx`、`ProjectInspectionWorkMaterials.test.tsx`、`ExternalUploadPage.test.tsx` 通過。
- `pnpm --filter uavshield-frontend typecheck`：通過。
- `pnpm --filter uavshield-frontend lint`、`format:check`：通過。
- `uv run --project backend ruff check backend`、`ruff format --check backend`、`pyright --project backend`：通過。
- `pnpm api:types` 已更新 `frontend/src/api/generated.ts` 的 `include_inactive` 查詢參數。

### 未執行項目

- 未執行完整前端 Vitest 全量（依 `docs/engineering/testing.md`，本機全量有既有逾時浮動，改以受影響檔案逐檔驗收）。
- 未執行其他 Playwright 全套；只跑本票新增情境與受影響元件測試。
- 未做 iPhone Safari 實機驗收；依規格留待使用者實機勾選。

### 2026-12-10 使用者回饋

- 使用者確認不需要在素材區看到停用素材清單或任何入口，已移除前端的停用素材列表、複製入口與相關文案；後端 `include_inactive` 與既有 copy API 保留，不影響其他流程。此決定覆寫本票原先「UI 需可明確複製」的呈現方式，複製需求改由既有素材複製流程處理。
