# 08: 情境框整欄往左與往上成長

**What to build:** 修正節點拖到情境框左側或上方時仍留在框外的問題。當節點或連線 stub 需要超出左／上固定內距時，整排情境框以相同位移一起往左／往上長；左側最多使用共用步驟流程與情境欄之間的一份 `columnGap`，用盡後節點停在框的固定內距。往上的框頂可到負畫布座標，後續情境維持固定間距，起始點、共用步驟與最終結果依新的垂直範圍重新置中。右／下成長、情境順序、統一寬度與 viewport transform 維持不變。

**Blocked by:** None.

**Status:** resolved

- [x] 節點往左拖曳且需要左側空間時，所有參與情境框一起左移，節點在仍有欄距時留在指標下。
- [x] 左移最多使用共用步驟流程與情境欄之間的一份 `CANVAS_LAYOUT.columnGap`；用盡後框停止左移，節點停在固定內距。
- [x] 節點往左拖曳的連線 stub 超出左緣時，也會推動整欄左移。
- [x] 節點往上拖曳時整欄情境框一起上移，框頂可到負畫布座標。
- [x] 情境欄上移後，後續情境維持固定間距；起始點、共用步驟與最終結果依新的垂直範圍置中。
- [x] 往右與往下拖曳仍按原有內容邊界成長，不改變欄位原點或左／上位移。
- [x] 情境順序、所有情境統一寬度與目前 viewport transform 不因左／上成長而改變。
- [x] 節點放開後保存的相對位置仍落在固定內距內，不會在重新渲染後跳回框外。
- [x] 純版面測試涵蓋左移、欄距用盡、往上成長、外層置中、右／下不變與連線 stub 觸發。
- [x] 畫布元件測試涵蓋實際拖曳位置更新後框緣跟著移動、節點留在指標下或停在內距、外層節點重排與保存相對位置。
- [x] 正式瀏覽器流程涵蓋往左、欄距用盡與往上拖曳，斷言框緣移動、節點位置、viewport 不變與保存結果。
- [x] 規格與票 02 已標記 2026-11-26 修訂，將固定的左上基準改為整欄移動規則。
- [x] 紅燈證據已記錄實際指令與失敗輸出；完成後記錄逐檔測試、型別檢查、建置與瀏覽器流程結果。

## Red-first evidence

指令一：`cd frontend; npx vitest run src/pages/inspectionCanvasLayout.test.ts -t "票 08"`

```
FAIL  src/pages/inspectionCanvasLayout.test.ts > 檢測作業畫布情境框往左與往上成長（票 08） > 節點往左拖時整欄情境框一起左移，節點留在指標位置
AssertionError: expected 532 to be 476
  at expect(layout.scenarios["s1"]?.x).toBe(baseX - 56)

FAIL  ... > 左側可移動的欄距用盡後，節點停在情境框固定內距
AssertionError: expected 532 to be 436

FAIL  ... > 節點往上拖時整欄情境框上移，後續情境與外層節點同步重排
AssertionError: expected +0 to be -116

FAIL  ... > 拖曳節點的連線 stub 超出左緣時也推動整欄左移
AssertionError: expected 532 to be 500
```

修正前框原點固定、只計算內容右緣與下緣，因此左／上位移完全沒有發生。

指令二：`cd frontend; npx vitest run src/pages/ProjectInspectionWorkCanvas.test.tsx -t "票 08"`

```
FAIL ... > 節點拖到左側空間用盡時整欄左移，節點停在固定內距並保存相對位置
（等待 frame x 變小逾時；框沒有跟著節點左移。）

FAIL ... > 節點往上拖時整欄上移，外層節點依新堆疊範圍置中
（等待 frame y 變小逾時；框沒有跟著節點上移。）
```

修正期間有一次測試自身的紅燈：第二個情境建立後的 id 是 `scenario-3` 而非 `scenario-2`，查詢逾時；修正測試選擇器後通過，不是產品缺陷。

## Result

- `inspectionCanvasLayout.ts`：先量未位移的情境堆疊，再依拖曳節點與其連線 stub 的左／上超出量移動整欄。左移上限為 `CANVAS_LAYOUT.columnGap`；用盡後 `placeScenario` 把拖曳節點的 x 夾在 `scenarioPadding`。上移沒有欄距上限，並可再抬高以吸收上方框變高後對下方情境的推擠。
- 外層起始點、共用步驟與最終結果改用目前情境堆疊的 top／bottom 中點；最終結果 x 跟著情境欄左緣移動。
- `innerEdgeBounds` 增加左／上邊界與可選的端點過濾，讓連線 stub 可參與左／上成長判定，右／下計算維持原本行為。
- `InspectionWorkCanvas.tsx`：拖曳位置寫入 state 前以 `clampScenarioNodeX` 夾住左側極限，因此節點在還有欄距時跟著指標、欄距用盡後停止，放開後保存的相對位置仍在固定內距。
- 純版面測試新增 5 個案例；畫布元件測試新增 2 個案例；正式瀏覽器流程加入往左、欄距用盡、往上與保存結果驗證。

驗證（皆實際執行）：
- `npx vitest run src/pages/inspectionCanvasLayout.test.ts` → 1 file，35 tests passed。
- `npx vitest run src/pages/inspectionCanvasAutoLayout.test.ts` → 1 file，5 tests passed。
- `npx vitest run src/pages/ProjectInspectionWorkCanvas.test.tsx` → 1 file，27 tests passed（首次完整執行有 1 個既有測試因負載逾時，重跑後 27 全綠）。
- `npx vitest run src/pages/ProjectInspectionWorkCanvasToolbar.test.tsx` → 1 file，14 tests passed。
- `npx tsc --noEmit` → 無錯誤。
- `pnpm build` → 通過（僅既有 chunk 大小警告）。
- `npx playwright test e2e/formal-inspection-tracer.spec.ts` → 2 passed、1 failed；失敗的是既有「單一對象檢測」在新增共用步驟後等不到節點（5 秒逾時）。單獨重跑 `npx playwright test e2e/formal-inspection-tracer.spec.ts:398` → 1 passed（23.7s），確認是負載造成的既有測試浮動。本票的自適應畫布流程在同次完整執行中 passed（10.2s），另單獨執行亦 passed（9.8s）。

限制：欄位位移是本次頁面工作階段的狀態，重新載入後不會保留負的原點；節點儲存的相對位置仍固定在內距內，重新載入會以基準原點呈現同一內容而不會落在框外。新增／刪除／重排情境或節點時會重設位移；自動排列也會先重設。

## Comments

- 拖曳整個情境框（標題列排序）不觸發欄位位移，避免暫時的框位置推動整欄或干擾排序判定。
- 左側極限以「共用步驟流程右緣 + 固定內距」為準；無共用步驟時沿用既有起始點／新增步驟入口與情境欄之間的 `columnGap`。
- 2026-11-30 票 20：往上成長與負座標框頂已取消，節點到固定上內距即停、框頂與外層節點不動；本票只保留往左成長與 `columnGap` 上限。
