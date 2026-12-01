# 22: 圖例收成工具列圖示按鈕

**What to build:** 移除畫布左下角長期顯示的圖例面板，改成工具列上一個緊湊的「圖例」圖示按鈕；點擊或鍵盤操作時以 popover 顯示有效路徑、待選擇、未啟用與結構錯誤四種說明，預設不遮擋畫布。

**Blocked by:** None

**Status:** resolved

- [x] 畫布不再有固定顯示的圖例面板。
- [x] 工具列新增圖例圖示按鈕，約 32×32、單色向量圖示，具 i18n 無障礙名稱與 hover／focus 提示。
- [x] 點擊或鍵盤操作時 popover 顯示四種路徑說明；再次點擊、Esc 或點擊外部可關閉。
- [x] 圖例按鈕與 popover 不與工具列、側邊面板或頁首訊息重疊。
- [x] 展開狀態不寫入資料，重新載入後回到收起。
- [x] 元件與瀏覽器測試涵蓋預設收起、開啟、鍵盤操作、關閉與無障礙名稱，並先看到紅燈。

## Exclusions

- 不改動路徑顏色或連線樣式。
- 不新增其他圖例內容。
- 不改動工具列其他命令與換列規則。

## Comments

2026-12-01：由使用者回報圖例太擋路建立。

## Red-first evidence

先改測試、尚未改實作：新增 `路徑圖例（票 22）` 元件測試，並把瀏覽器流程的固定圖例斷言改為
「畫布沒有 `.inspection-work-canvas__legend`、工具列有圖例按鈕」。

指令一：`cd frontend; npx vitest run src/pages/ProjectInspectionWorkCanvasToolbar.test.tsx -t "路徑圖例"`

```
FAIL  src/pages/ProjectInspectionWorkCanvasToolbar.test.tsx > 路徑圖例（票 22）> 畫布不再固定顯示圖例，工具列按鈕預設收起且具無障礙名稱
TestingLibraryElementError: Unable to find an accessible element with the role "button" and name "圖例"
...
Test Files  1 failed (1)
     Tests  4 failed | 14 skipped (18)
```

四個新測試都因工具列沒有「圖例」按鈕而失敗。

指令二：`cd frontend; npx playwright test e2e/project-workspace-layout.spec.ts -g "四種 viewport"`

```
Error: expect(locator).toHaveCount(expected) failed
Locator:  locator('.inspection-work-canvas__legend')
Expected: 0
Received: 1
  at e2e/project-workspace-layout.spec.ts:490
```

固定圖例面板仍存在，證明修正前的紅燈來自本票要移除的行為。

## Result

- `InspectionWorkCanvas.tsx`：移除左下角 `Panel` 形式的固定圖例與四條線段說明。
- `InspectionCanvasToolbar.tsx`：在「流程問題」群組加入 32×32 圖例圖示按鈕（`NodeIndexOutlined`），
  以受控 Ant Design `Popover` 顯示有效路徑、待選擇、未啟用與結構錯誤四種說明；預設收起，
  第二次點擊、Esc 與點擊外部都關閉，`aria-expanded`、`aria-haspopup="dialog"`、
  無障礙名稱與 hover／focus tooltip 都由 i18n 提供。展開狀態只存在元件 state，不寫回資料。
- Popover 掛在工具列容器內，固定在工具列上緣之外（`inset: auto 0 calc(100% + 8px) auto`），
  因此窄版兩列工具列、左右覆蓋面板與頁首都不會被遮住。
- `styles.css`：刪除固定圖例與其響應式位移規則，新增圖例按鈕、popover 內容與線段樣式；
  為容納新按鈕並維持 1200px 單列，工具列列間距 3→2、群組右內距 4→3、縮放比例最小寬 56→52，
  並在 1200–1320px 多讓出素材面板前的水平空間。
- 元件測試涵蓋預設收起、四種說明、再次點擊關閉、Enter 開啟、Esc 與點擊外部關閉、無障礙名稱、
  hover／focus 提示與畫布沒有固定圖例；瀏覽器流程在四個支援寬度驗證按鈕、popover 四種說明、
  關閉行為、無障礙名稱，並以 bounding box 斷言不與工具列、頁首、素材面板、測項導覽重疊。
- 未改動路徑顏色、連線樣式或其他工具列命令；工具列群組標籤仍為原本六組。

驗證（皆實際執行）：

- `npx vitest run src/pages/ProjectInspectionWorkCanvasToolbar.test.tsx` → 1 file，18 tests passed。
- `npx vitest run src/styles.test.ts` → 1 file，16 tests passed。
- `npx vitest run src/pages/InspectionWorkbenchPrototype.styles.test.ts` → 1 file，4 tests passed。
- `npx tsc --noEmit` → 無錯誤。
- `pnpm build` → 通過（僅既有 chunk 大小警告）。
- `npx playwright test e2e/project-workspace-layout.spec.ts` → 2 tests passed（合併後重跑仍 2 passed）。
- `npx playwright test e2e/formal-inspection-tracer.spec.ts` → 合併前 6 tests passed；合併票 23 後
  7 tests passed。第一次執行曾遇到 `ECONNREFUSED 127.0.0.1:8123`，屬測試伺服器程序中斷；
  待埠釋放後重跑全數通過。

限制：popover 以 CSS 覆寫 Ant Design 的定位，固定貼在工具列上緣；支援的最小視窗高度 700px
仍有足夠空間，但更低的高度可能讓 popover 超出畫布頂端。元件測試在 jsdom 只斷言
`aria-expanded` 與內容存在，實際 popover 可見性與位置由瀏覽器流程驗證。
