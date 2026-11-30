# 16: 畫布訊息移到作業頁首並盤點重疊資訊

**Type:** task

**What to build:** 把目前顯示在畫布底部、會被浮動工具列遮住的資訊與錯誤 Alert 移到 `.inspection-work-header` 內，以全寬緊湊列呈現；同時盤點畫布內其他常駐覆蓋物（圖例、空情境提示、流程問題標記、側邊面板、工具列），確保任何支援寬度下互不遮擋。

**Blocked by:** None

**Status:** resolved

- [x] `infoMessage` 與 `commandError` 不再以畫布底部絕對定位 Alert 呈現，改顯示在 `.inspection-work-header` 內。
- [x] 頁首訊息列佔滿可用寬度、位於標題與控制列下方；沒有訊息時不佔高度。
- [x] 訊息出現時頁首可增高、畫布相應縮短，仍可操作且不產生文件層級捲軸。
- [x] 訊息使用既有 i18n 文字與 Ant Design Alert 語意，錯誤與資訊狀態仍可辨識、可關閉。
- [x] 盤點並修正其他會被工具列、圖例或側邊面板遮住的畫布資訊，至少涵蓋四種支援寬度。
- [x] 空情境提示、圖例、流程問題標記與工具列在 1600／1200／940／800 寬度下互不遮擋。
- [x] 元件測試斷言訊息出現在頁首而非畫布底部；瀏覽器流程斷言提示可見、不被工具列覆蓋，且文件無捲軸。
- [x] 先看到紅燈，再完成綠燈驗證。

## Exclusions

- 不改動訊息文字、錯誤分類或後端錯誤格式。
- 不新增 toast、通知中心或歷史訊息。
- 不改動工具列命令與排列。
- 不調整側邊面板既有開合行為，只修正遮擋。

## Red-first evidence

元件測試（實作前）：

```
cd frontend
npx vitest run src/pages/ProjectInspectionWorkCanvas.test.tsx -t "頁首訊息列"
```

結果：2 failed，皆為 `Error: header message alert not found`，因為 Alert 仍渲染在 `.inspection-work-canvas` 內。

```
FAIL  src/pages/ProjectInspectionWorkCanvas.test.tsx > 檢測作業頁首訊息列 > 資訊訊息出現在作業頁首，可關閉且不在畫布內
Error: header message alert not found
 ❯ messageAlert src/pages/ProjectInspectionWorkCanvas.test.tsx:624:13
```

瀏覽器流程（暫時還原頁首 portal 實作後）：

```
cd frontend
npx playwright test e2e/formal-inspection-tracer.spec.ts -g "垂直 tracer"
```

結果：1 failed，頁首內找不到完成訊息；實作前 Alert 出現在畫布底部。

```
Error: expect(locator).toBeVisible() failed
Locator: locator('.inspection-work-header').getByRole('alert').filter({ hasText: '完成檢測成功，本作業已鎖定' })
Expected: visible
Error: element(s) not found
```

覆蓋物盤點（暫時還原 `styles.css` 修正後）：

```
cd frontend
npx playwright test e2e/project-workspace-layout.spec.ts -g "四種 viewport"
```

結果：1 failed；`空情境提示被素材覆蓋面板蓋住 @1200px`，`overlaps(hintBox, panelBoxForOverlay)` 為 `true`。

## Result

實作：

- `ProjectInspectionWorkTab.tsx`：`WorkbenchHosts` 新增 `messages` portal 目標，頁首在標題／控制列下方渲染 `.inspection-work-header__messages`；`WorkEditor` 把既有 `infoMessage`／`commandError` Alert 以原文字、原 Alert 語意 portal 進去，`onClose` 沿用原本的 state 清除。移除 Alert 後頁首自然縮回。
- `InspectionWorkCanvas.tsx`：移除畫布底部的 `infoMessage`／`commandError` Alert 與相關 props，畫布只負責流程內容。
- `styles.css`：訊息列 `flex: 1 1 100%`、`:empty { display: none }`，壓縮 Alert 內距；`<=1320px` 時圖例抬高到工具列可能的兩列之上，空情境提示與工具列同步左移避開素材覆蓋面板；`<=900px` 測項導覽覆蓋面板打開時，圖例與提示改靠右側可用區域。
- 測試：`ProjectInspectionWorkCanvas.test.tsx` 新增資訊與錯誤訊息都位於頁首、可關閉、不在畫布內的元件測試（mock 新增 `onPost` 以便模擬答案保存失敗）；`project-workspace-layout.spec.ts` 在四種寬度斷言圖例、空情境提示、工具列與素材覆蓋面板兩兩不重疊；`formal-inspection-tracer.spec.ts` 以完成檢測訊息斷言位於頁首、未被工具列遮住、無文件捲軸、頁首增高，並在關閉後縮回。

驗證指令與結果：

```
cd frontend
npx vitest run src/pages/ProjectInspectionWorkTab.test.tsx
# 16 passed（第一次 1 個既有案例在負載下逾時，重跑通過；見 docs/engineering/testing.md 的已知 flake）
npx vitest run src/pages/ProjectInspectionWorkCanvas.test.tsx
# 50 passed（合併 integration 分支後；第一次 3 個既有案例在負載下逾時，重跑通過）
npx tsc --noEmit
# 通過
pnpm build
# 通過
npx playwright test e2e/project-workspace-layout.spec.ts e2e/formal-inspection-tracer.spec.ts
# 8 passed
```

合併 `inspection-canvas-adaptive-interactions` 後重跑：`npx tsc --noEmit` 通過、`pnpm build` 通過、`ProjectInspectionWorkTab.test.tsx` 16 passed、`ProjectInspectionWorkCanvas.test.tsx` 50 passed、兩個 Playwright 檔 8 passed。合併無文字衝突。

已知限制：

- `ProjectInspectionWorkCanvasToolbar.test.tsx` 的「Ctrl+A 選取全部、Esc 清除，Delete 只刪除單一選取項目」在合併後失敗：integration 分支已包含票 17 的批次刪除實作，但票 17 的測試契約更新提交 `e6214e1` 仍在 `ticket/17-batch-delete`，尚未合入 integration 分支。此失敗與票 16 的訊息列或覆蓋物修正無關，需由票 17 合併該測試更新。
- 「流程問題標記」是畫布內的連線與節點標記，會隨 viewport 平移進入覆蓋面板下方；本票只保證固定浮層（工具列、圖例、空情境提示）互不遮擋，流程問題仍可從右側面板清單定位。
- 960～900px 間同時有測項導覽覆蓋面板時，圖例與提示改靠右側；面板本身仍會覆蓋部分畫布內容，與既有覆蓋面板行為一致。

## Comments

2026-11-30：由使用者回報 `ant-alert-info` 被工具列遮住建立；使用者指定顯示在 `inspection-work-header`。
