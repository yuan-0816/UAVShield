# 21: 節點連接點只保留左進右出

**What to build:** 情境內節點只保留左側 target 與右側 source 連接點，移除上／下連接點；判斷節點本體只保留左側 target，選項列各自保留右側 source，不再有額外的右側 target。舊資料若存有上／下連接點，載入時自動正規化，不讓連線消失。

**Blocked by:** None

**Status:** resolved

- [x] 操作、結果、判斷與共用步驟節點不再渲染上／下連接點。
- [x] 一般節點只有左側 target 與右側 source。
- [x] 判斷節點本體只有左側 target；每個選項列有右側 source，本體沒有額外右側 target。
- [x] 建立新連線時只能使用左進右出的端點。
- [x] 載入既有連線時，來源 `top`／`bottom` 正規化為 `right`，目標 `top`／`bottom`／`right` 正規化為 `left`，畫面與資料都不遺失。
- [x] 正規化後的連線在下一次保存寫回新 handle 值。
- [x] 元件測試斷言各節點 handle 數量與方向，以及舊資料載入仍可顯示；先看到紅燈。
- [x] 瀏覽器流程驗證實際連線仍可建立、舊連線可見且方向正確。

## Exclusions

- 不改變連線驗證、循環或重複後繼規則。
- 不改變連線顏色、箭頭或路徑樣式。
- 不新增連接點種類。

## Comments

2026-12-01：由使用者回報上下連接點多餘、判斷節點本體多一個右側連接點建立。

## Red-first evidence

先改測試、尚未改實作（`InnerHandles` 仍渲染四向 target／source，`normalizeWorkStructure` 與 `buildInnerEdges` 直接沿用儲存的 handle）。

指令一：`cd frontend; npx vitest run src/pages/ProjectInspectionWorkDecision.test.tsx`

```text
FAIL  src/pages/ProjectInspectionWorkDecision.test.tsx > 連接點只保留左進右出（票 21）> 操作、結果、判斷與共用步驟節點只留下左側 target 與右側 source
AssertionError: expected [ ... ] to deeply equal [ ... ]
- Expected
+ Received
+ { "id": "top", "side": "top", "type": "target" },
+ { "id": "bottom", "side": "bottom", "type": "target" },
  { "id": "left", "side": "left", "type": "target" },
+ { "id": "right", "side": "right", "type": "target" },
+ { "id": "top", "side": "top", "type": "source" },
+ { "id": "bottom", "side": "bottom", "type": "source" },
+ { "id": "left", "side": "left", "type": "source" },
  { "id": "right", "side": "right", "type": "source" }
  at expect(handlesOf("entry-1")).toEqual(plainHandles)
Tests  1 failed | 6 passed (7)
```

指令二：`cd frontend; npx vitest run src/pages/inspectionCanvasLayout.test.ts`

```text
FAIL  ... > 舊資料的上下連接點在載入與建立邊線時正規化為左進右出
AssertionError: expected { source_handle: "bottom", target_handle: "top" } to match object { source_handle: "right", target_handle: "left" }
  at expect(structure.scenarios[0]?.connections[0]).toMatchObject(...)

FAIL  ... > 判斷選項連線保留選項連接點，其餘來源與目標正規化為右進左出
AssertionError: expected [ { targetHandle: "right" } ] to deeply equal [ { targetHandle: "left" } ]
Tests  2 failed | 32 passed (34)
```

指令三：`cd frontend; npx vitest run src/pages/ProjectInspectionWorkDecision.test.tsx -t "舊連線"`

```text
FAIL  ... > 載入含上下連接點的舊連線仍可顯示，下一次保存寫回左右
AssertionError: expected { id: "conn-1", targetHandle: "top" } to match object { sourceHandle: "right", targetHandle: "left" }
- Expected: "left"
+ Received: "top"
Tests  1 failed | 7 skipped (8)
```

## Result

- `InspectionWorkCanvas.tsx`：`InnerHandles` 改為固定一個左側 target，`source` 為真時再渲染一個右側 source；移除 `HANDLE_POSITIONS`、四向 `HANDLE_SIDES` 與不再使用的 `InspectionHandleSide` 匯入。判斷節點本體傳 `source={false}`，因此只剩左 target；選項列維持自己的右側 `option:<id>` source。共用步驟既有固定左 target／右 source 不變。
- `inspectionCanvasLayout.ts`：新增 `normalizeConnectionHandles`，把來源一律落在右側、目標一律落在左側（上／下、以及舊資料的左來源都收斂為右來源），並保留 `source_option_id`。套用於三個公開路徑：
  - `normalizeWorkStructure`：API 載入與命令回傳的結構一進來就正規化，下一次快照以新值保存。
  - `innerEdgeBounds`：情境框幾何以正規化後的方向計算。
  - `buildInnerEdges`：舊資料直接建邊時仍以 `right`／`left`（選項為 `option:<id>`）輸出，連線不會消失。
- `inspectionConnections.ts`：`normalizeCandidate` 對新連線固定寫入 `source_handle: "right"`、`target_handle: "left"`；選項來源仍解析成 `sourceOptionId`。移除已無用途的 `toHandleSide`。`canConnect`、循環與重複後繼規則未改。
- 測試：
  - `ProjectInspectionWorkDecision.test.tsx` 新增「操作、結果、判斷與共用步驟節點只留下左側 target 與右側 source」與「載入含上下連接點的舊連線仍可顯示，下一次保存寫回左右」；斷言 handle 數量、方向、選項 id，且保存內容的 handle 已正規化。
  - `inspectionCanvasLayout.test.ts` 改寫原本允許上／下 handle 直通的案例為正規化案例，並把靠上／下 stub 撐高框的票 03 案例改寫成右側 stub 撐寬框；新增選項來源保留選項連接點的案例。
  - `ProjectInspectionWorkCanvas.test.tsx` 更新 handle 數量（操作節點 2、結果節點 1）與連線撐框方向（寬度）。
  - `formal-inspection-tracer.spec.ts` 新增流程：以正式 API 寫入含 `bottom`／`top` 的舊連線與一個未連接節點，瀏覽器確認每個操作節點只有左 target／右 source、沒有上／下 handle、舊連線仍畫出；改情境名稱觸發保存後，PUT body 的兩個 handle 為 `right`／`left`；再從右 source 拖到左 target 建立新連線，POST body 同為 `right`／`left`，邊線數增加。

驗證（皆實際執行）：

- `cd frontend; npx vitest run src/pages/ProjectInspectionWorkDecision.test.tsx` → 1 file，8 tests passed。
- `cd frontend; npx vitest run src/pages/inspectionCanvasLayout.test.ts` → 1 file，34 tests passed。
- `cd frontend; npx vitest run src/pages/ProjectInspectionWorkCanvas.test.tsx` → 1 file，52 tests passed。
- `cd frontend; npx vitest run src/pages/inspectionConnections.test.ts` → 1 file，14 tests passed。
- `cd frontend; npx vitest run src/pages/inspectionCanvasAutoLayout.test.ts` → 合併前 1 file，5 tests passed；合併票 23 後 1 file，8 tests passed。
- `cd frontend; npx vitest run src/pages/ProjectInspectionWorkFlowProblems.test.tsx` → 1 file，6 tests passed。
- `cd frontend; npx tsc --noEmit` → 無錯誤（合併前後各執行一次）。
- `cd frontend; pnpm build` → 通過（僅既有 chunk 大小警告，合併前後各執行一次）。
- `cd frontend; npx playwright test e2e/formal-inspection-tracer.spec.ts` → 合併前 7 tests passed（50.0s）；合併票 23 後 8 tests passed（1.2m），票 21 流程單獨重跑亦 passed（2.5s）。
- 合併 `inspection-canvas-adaptive-interactions` 無衝突；合併後上述受影響檔案全部重跑通過。

限制：

- 後端資料契約未改，舊檔案不會主動遷移；正規化發生在開啟作業與建立邊線時，實際寫回要等下一次保存。若使用者只開啟不保存，伺服器仍保留舊 handle 值。
- 因為只保留左／右連接點，連線 stub 不再越過節點上／下緣，情境框高度不再由連線撐高；票 03 的「連線參與框尺寸」改由左右 stub 撐寬來驗證。
- `canConnect` 仍接受四向 handle 值（排除條款要求不改驗證）；新連線無法產生上／下值，因為畫面只有左右 handle，且 `normalizeCandidate` 會固定寫入右／左。
- jsdom 量不到 handle 幾何，元件測試以 React Flow 收到的 edge props 驗證連線仍建立；實際畫面由 Playwright 流程驗證。
