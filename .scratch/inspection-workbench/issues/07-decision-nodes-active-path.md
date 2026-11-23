# 07 — 完成判斷節點與有效路徑

**What to build:** 讓情境決策樹支援具有自訂單選分支的判斷節點，保存檢測人員答案並清楚呈現有效、待選與未啟用路徑，且保留未選分支資料。

**Blocked by:** 06 — 完成操作節點、結果節點與基本連線

**Status:** resolved

- [x] 從「＋」可新增或插入判斷節點；新增時建立兩個空白選項。
- [x] 判斷問題及選項直接在節點內編輯，使用單行純文字且不允許欄位引用。
- [x] 可新增、重新命名、刪除及排序選項；每個選項使用穩定 ID 與專屬輸出連接點。
- [x] 每個選項最多一個後續，可連到操作、判斷或既有結果節點。
- [x] 專案執行時選項顯示單選控制；保存答案成功後才更新有效路徑。
- [x] 尚未回答的判斷後方分支顯示為待選擇，不直接標成未啟用。
- [x] 已選分支顯示為有效路徑，其他分支淡化但保持可見、可移動、可改線及可編輯本案內容。
- [x] 修改答案不要求確認、不刪除原分支資料；重新選回時恢復既有文字、欄位與證據狀態。
- [x] 保存答案失敗時維持原答案與原有效路徑，不能讓畫面先行切換。
- [x] 刪除目前答案所屬選項時清除答案並回到待選狀態；預設只刪除選項與其連線，不連帶刪除後方節點。
- [x] 路徑狀態除顏色外另有線型、透明度、外框或文字提示，並提供簡單圖例。
- [x] 後端整合測試驗證答案、有效路徑及未啟用資料於重開後完整保存。

## Answer

### 實作內容

後端（FastAPI 領域模組）：

- `backend/src/uavshield/inspection_work/models.py`
  - 新增 `InspectionDecisionOption`（`option_id` + `text`）；`InspectionCanvasNode` 增加 `question` 與 `options`（`question` 以 `default_factory` 建立，使 OpenAPI 欄位維持可選）；`InspectionConnection` 增加 `source_option_id`（判斷分支歸屬選項）；`InspectionScenario` 增加 `answers`（判斷節點 ID → 選項 ID）。
  - 新增請求模型 `InspectionScenarioOptionRequest`、`InspectionScenarioOptionDeleteRequest`、`InspectionAnswerRequest`；`InspectionScenarioNodeRequest.kind` 擴及 `decision` 並帶 `source_option_id`；`InspectionScenarioConnectionRequest` 帶 `source_option_id`。
- `backend/src/uavshield/inspection_work/service.py`
  - `validate_canvas`：情境節點允許 `decision`；判斷節點問題／選項僅存在於判斷節點（`questionOnlyOnDecision`／`optionsOnlyOnDecision`）、判斷不得指定結果類型；選項 ID 納入全域唯一 ID 檢查；`answers` 必須指向存在的判斷節點選項（`answerNodeInvalid`／`answerOptionInvalid`）；連線規則改為「每節點或每個選項最多一條後續」（`sourceOptionRequired`／`sourceOptionInvalid`／`sourceOptionNotAllowed`／`duplicateSuccessor`），禁止匯入判斷節點（`mergeIntoDecision`）。問題／選項的「至少兩項、非空白、不分大小寫唯一」屬完成驗證規則，保存時依 GLOSSARY.md 允許暫時狀態，由畫布標示結構錯誤。
  - `wire_new_node`：`kind=decision` 建立帶兩個空白選項的節點；來源為判斷時必須指定存在的選項；追加時連接來源 → 新判斷，插入時移除原後續連線（原目標保留資料、暫時未連接），符合「插入判斷只建立來源 → 新判斷」。
  - `remove_scenario_node`：只有操作節點才自動接回；刪除判斷節點不猜測接回並清除其答案；中段操作自動接回時保留 `source_option_id`。
  - 新命令 `add_decision_option`（後端鑄造穩定選項 ID）、`delete_decision_option`（移除選項、其分支連線，答案指向該選項時一併清除，不刪除後方節點）、`answer_decision`（revision 保護下保存單選答案）。
- `backend/src/uavshield/inspection_work/router.py`：新增 `POST`／`DELETE /api/inspection-work/decision-option` 與 `POST /api/inspection-work/answer`。
- 答案與問題／選項納入 `structure_signature`，回答與選項編輯會使作業轉為進行中並受 revision 保護；保存時以 `normalize_single_line` 整理問題與選項（單行純文字，不解析欄位引用）。

前端（React / React Flow）：

- `frontend/src/pages/inspectionActivePath.ts`（新檔）：純函式 `computeScenarioPath` —— 從入口沿答案行走，未回答判斷後方為 `pending`（待選擇），未選分支與入口到不了的節點為 `inactive`（未啟用），其餘為 `active`（有效路徑）。單元測試 `inspectionActivePath.test.ts`（5 例）。
- `frontend/src/pages/inspectionConnections.ts`：`canConnect` 改為判斷節點只能由 `option:<option_id>` 專屬連接埠拉線、每選項一條後續、禁止匯入判斷節點；`normalizeCandidate` 回傳 `sourceOptionId`。
- `frontend/src/pages/inspectionCanvasLayout.ts`：`CanvasScenario.answers`、判斷節點尺寸隨選項數增長、`buildInnerEdges` 以選項連接埠作為線的起點。
- `frontend/src/pages/InspectionWorkCanvas.tsx`：判斷節點元件（問題輸入、每選項單選鈕、文字輸入、專屬輸出 Handle、選項 ＋ 選單、刪除選項、拖曳排序、結構錯誤文字與紅色虛線外框）；操作節點 ＋ 與選項 ＋ 提供新增／插入判斷；節點與連線套用路徑狀態 class；畫布角落圖例（有效路徑粗實線、待選擇灰虛線、未啟用低透明度、結構錯誤紅虛線）；待選擇節點顯示「待選擇」文字徽章。
- `frontend/src/pages/ProjectInspectionWorkTab.tsx`：問題／選項就地編輯與失焦保存、選項新增／刪除（有文字、有分支或為目前答案時列出影響並確認）、拖曳排序（僅改順序、保留 ID）；答案流程 `answerDecision` —— 先 `autosave.waitUntilSaved()`，成功後才送出 `POST /answer` 並採用回應結構；失敗時不改本地答案與路徑，於畫布顯示「保存答案失敗，已維持原答案與原路徑」；成功切換時顯示「原分支資料已保留」提示。
- `frontend/src/autosave.ts`：控制器新增 `waitUntilSaved()`（有待處理或進行中的保存時掛起，成功時解析、失敗時拒絕）。
- `frontend/src/api/inspectionWork.ts`：`addInspectionDecisionOption`、`deleteInspectionDecisionOption`、`answerInspectionDecision` 與對應型別。
- `frontend/src/i18n/zh-TW.ts`：新增判斷節點、選項管理、答案與路徑圖例、後端錯誤訊息等鍵值（無硬編碼顯示字串）。
- `frontend/src/styles.css`：路徑狀態 design token（`--inspection-path-*`）、節點／連線狀態樣式、圖例與判斷節點版面（檔案末尾追加）。

### 測試

- `backend/tests/test_inspection_work_canvas.py`：判斷節點保存與重開往返、內容欄位範圍、選項 ID 唯一、答案驗證、選項連線規則、新增／插入判斷命令、選項增刪與答案清除、答案命令、刪除判斷不自動接回、OpenAPI 回歸（共 21 例）。
- `backend/tests/test_inspection_work_nodes.py`：原「拒絕判斷節點」測試改為「情境允許判斷與結果節點」。
- `frontend/src/pages/ProjectInspectionWorkDecision.test.tsx`（新檔，6 例）：＋ 新增判斷與空白選項及圖例、問題／選項編輯與拖曳排序保存、待選擇 → 有效／未啟用切換、答案失敗維持原路徑、答案前先等自動儲存、選項新增與刪除目前答案回到待選擇且後方節點保留。
- `frontend/src/pages/inspectionConnections.test.ts`：判斷選項連線規則與候選解析（13 例）。

### 驗證命令與結果

- `uv run --project backend pytest backend` → `444 passed`（含整合後全部後端測試）。
- `uv run --project backend pytest backend/tests/test_inspection_work_canvas.py` → `21 passed`。
- `pnpm --filter uavshield-frontend exec vitest run src/pages/ProjectInspectionWorkDecision.test.tsx` → `6 passed`。
- `pnpm --filter uavshield-frontend exec vitest run src/pages/ProjectInspectionWorkCanvas.test.tsx src/pages/inspectionCanvasLayout.test.ts src/pages/inspectionConnections.test.ts src/pages/inspectionActivePath.test.ts` → `5 files / 50 tests passed`。
- `pnpm --filter uavshield-frontend exec vitest run src/pages/ProjectInspectionWorkTab.test.tsx src/pages/ProjectInspectionWorkMode.test.tsx src/pages/ProjectInspectionWorkTabNavigation.test.tsx src/pages/ProjectInspectionWorkMaterials.test.tsx` → `4 files / 42 tests passed`。
- `pnpm typecheck` → pyright `0 errors`、前端 `tsc --noEmit` 無錯誤。
- `pnpm lint:backend`（`ruff check` + `ruff format --check`）與 `pnpm --filter uavshield-frontend lint`（`eslint`）→ 通過。
- `pnpm api:types:check` → exit 0（產生型別與提交版本一致）。
- 我修改的前端檔案以 `prettier --check --end-of-line crlf <檔案>` 驗證格式通過；倉庫的 `prettier --check .` 在此 Windows 檢出（CRLF working copy）下對未修改檔案亦會失敗，屬既有環境問題。
- 已將 `integration/inspection-workbench`（tip `26eadda`）合併進 `ticket-07`，無衝突，合併後重跑上述全部驗證。
- 依指示跳過完整 `pnpm test:e2e`（現有 e2e spec 不涵蓋檢測畫布，未新增或修改 e2e 檔案）。
