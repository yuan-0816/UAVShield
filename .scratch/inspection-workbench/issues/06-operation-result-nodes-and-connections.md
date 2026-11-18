# 06 — 完成操作節點、結果節點與基本連線

**What to build:** 讓檢測人員直接在情境框內編輯操作步驟，從節點「＋」建立或插入後續操作與結果，並手動建立、刪除或改接合法連線。

**Blocked by:** 05 — 建立選填共用步驟與空白情境框

**Status:** resolved

- [x] 操作節點直接顯示並編輯完整多行操作文字，不使用右側文字編輯面板。
- [x] 空白操作節點顯示尚未填寫提示並可保存為編輯中狀態。
- [x] 每個可移動節點具有明確拖曳把手，文字輸入區與未來圖組區不觸發節點移動。
- [x] 操作節點尚無後續時，「＋」可新增操作節點或通過、未通過、不適用結果並立即連線。
- [x] 操作節點已有後續時，可插入新的操作節點並自動改接前後流程；不提供插入結果節點。
- [x] 每個情境同一結果類型最多存在一個結果節點；既有結果可由其他合法來源連入。
- [x] 結果節點直接編輯該結果唯一敘述，且不能具有後續連線或新增入口。
- [x] 有連入線的結果節點不能刪除；沒有連入線時可刪除並移除該結果類型。
- [x] 操作節點最多一個後續；不合法、形成循環或跨情境的連線立即拒絕。
- [x] 連線可從節點四個方向接入或接出；改接只修改原連線，不建立第二條後續。
- [x] 刪除單一連線不刪除節點；刪除中間操作節點只在前後唯一且合法時自動接回。
- [x] 節點與連線操作完成後保存一次並可由 API 重開還原。

## Answer

**Status:** resolved

### 實作內容

後端（`backend/src/uavshield/inspection_work/`）：

- `models.py`：新增 `ScenarioNodeKind`、`ResultType`（pass／fail／not_applicable）、`HandleSide`（top／bottom／left／right）與 `HANDLE_SIDES`；`InspectionCanvasNode` 加入 `result_type` 與 `position`（`CanvasPosition`，情境內為框內相對座標）；`InspectionScenario` 加入 `connections`（`InspectionConnection`：connection_id／source／target／兩端 handle）；新增四個命令請求模型 `InspectionScenarioNodeRequest`、`InspectionScenarioNodeDeleteRequest`、`InspectionScenarioConnectionRequest`（connection_id 為空是建立、存在是原地改接）、`InspectionScenarioConnectionDeleteRequest`。
- `service.py`：`validate_canvas` 擴充情境節點規則（情境只允許操作與結果、結果必填類型且同情境唯一、操作禁帶結果類型）與連線規則（端點必須存在於同一情境、禁止自我連線、結果節點不得為來源、來源最多一個後續、一般操作節點禁止第二條匯入、全圖禁止循環、連線 ID 全作業唯一）；`save_work` 對操作與結果文字只整理前後空白（保留換行）；`structure_signature` 納入結果類型、連線與位置（位置變更計為結構變更）；新增 `add_scenario_node`（無後續即新增並連線，已有後續只插入操作並把原連線改接為「原節點→新節點→原目標」，既有結果類型改為連到同一結果節點）、`delete_scenario_node`（入口不可刪、有連入線的結果不可刪、前後各一且合法時自動接回）、`save_scenario_connection`（建立或原地改接）、`delete_scenario_connection`（只移除連線），`_apply_structure_change` 統一跑 `validate_canvas` 後才落盤；以 `StructureCommandRequest` Protocol 收斂命令參數型別。
- `router.py`：新增 `POST`／`DELETE /api/inspection-work/scenario-node` 與 `POST`／`DELETE /api/inspection-work/scenario-connection`，皆回 `InspectionWorkResponse`。

前端（`frontend/src/`）：

- `pages/inspectionCanvasLayout.ts`：結構型別納入 `connections` 與節點 `position`；情境框依內容向右／向下擴張且同一作業同寬、依高度上下堆疊；節點優先使用已存位置，否則依索引由左至右排入框內；新增 `buildInnerEdges`（含 handle 方向）與 `nodeSize`／`defaultNodePosition`／`scenarioSizes`。
- `pages/inspectionConnections.ts`：`canConnect` 純函式鏡像後端規則（同情境端點、禁自我、禁結果來源、唯一後續、禁止匯入操作、循環、四方向 handle，`ignoreConnectionId` 供改接時忽略原連線）與 `normalizeCandidate`／`toHandleSide`。
- `pages/InspectionWorkCanvas.tsx`：操作節點改為節點內多行 `textarea`（空白顯示「尚未填寫操作內容」、失焦提交）；結果節點顯示類型標籤與敘述編輯區、只有四個入口 handle、沒有「＋」；操作節點四進四出 handle、明確拖曳把手（`dragHandle` selector + `nodrag` 文字區）；「＋」為 antd Dropdown（無後續：新增操作＋三種結果，已有後續：只提供插入操作；既有結果類型改顯示「連接至某結果」）；自訂 `scenarioFlow` 邊（smoothstep＋箭頭、選取後出現「刪除連線」按鈕、`reconnectable`）；接線走 `isValidConnection`（即時拒絕）→ `onConnect`，改接走 `onReconnectStart/End` 忽略原連線後校驗 → 只更新原連線；拖曳以 `onNodesChange` 套用位置、`onNodeDragStop` 提交一次。
- `pages/ProjectInspectionWorkTab.tsx`（WorkEditor）：文字編輯與提交、四個命令的呼叫、刪除節點前依文字與受影響連線數彈出確認、`moveNode` 位置更新後排程一次保存（與整合後的 `scheduleSnapshot` 工具欄位快照一致）。
- `api/inspectionWork.ts` 四個新函式與型別；`i18n/zh-TW.ts` 新增錯誤與畫布文案（全部繁體中文）；`styles.css` 追加拖曳把手、文字區與連線標籤樣式。

整合：已將 `integration/inspection-workbench`（票 13／15）合併進本分支，衝突於 `models.py`、`service.py`、`generated.ts`、`ProjectInspectionWorkCanvas.test.tsx` 與工具欄位快照處以保留雙方內容解決，`pnpm api:types` 重新產生型別。

### 驗證（命令與結果）

- `uv run --project backend pytest backend` → **403 passed**（含 `test_inspection_work_nodes.py` 21 個新案例、`test_inspection_work_canvas.py` 11 個）。
- `uv run --project backend ruff check backend` 與 `ruff format --check backend` → 通過。
- `uv run --project backend pyright --project backend` → 0 errors。
- `pnpm api:types:check` → 通過（`generated.ts` 與後端一致）。
- `pnpm --filter uavshield-frontend typecheck`、`lint`、`prettier --check`（本票變更檔案）→ 通過。
- `pnpm build` → 通過。
- Vitest 逐檔（依 `docs/engineering/testing.md`）：`ProjectInspectionWorkCanvas.test.tsx` **15**、`ProjectInspectionWorkTab.test.tsx` **14**、`ProjectInspectionWorkTabNavigation.test.tsx` **6**、`ProjectInspectionWorkMode.test.tsx` **6**、`ProjectInspectionWorkMaterials.test.tsx` **5**、`ProjectToolsTab.test.tsx` 與 `ProjectWorkspaceNavigation.test.tsx` 與 `inspectionCanvasLayout.test.ts`（11）與 `inspectionConnections.test.ts`（8）合計該批 **40**，全部通過。七檔同批執行曾觸發已知 5 秒逾時浮動（`docs/engineering/testing.md`），逐檔重跑全綠。
- 未執行全量 `pnpm test:e2e`（依票面指示）；本票沒有 inspection workbench 的 E2E spec，`pnpm build` 通過。

### 已知測試限制

React Flow 只在節點幾何量測完成（handleBounds）後才渲染邊線；jsdom 全零尺寸下連線拖曳、改接錨點與「選取連線」按鈕無法以元件測試觸發（實測驗證）。因此：連線合法性「立即拒絕」由 `inspectionConnections.test.ts` 的 8 個純函式案例覆蓋；建立／改接／刪除連線與節點的領域規則由後端 API 測試覆蓋；元件層覆蓋文字編輯、＋選單、節點刪除確認、把手與位置保存一次。邊線刪除按鈕與四方向 handle 的實際拖曳行為待瀏覽器端 E2E（票 26）驗證。
