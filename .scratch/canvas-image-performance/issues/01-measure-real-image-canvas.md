# 01: 量測真實照片下的畫布效能

**What to build:** 在既有 `frontend/perf` harness 上建立一份可重現的量測，用 20 張 4000x3000 的 JPEG 與 40 個圖組引用（一半帶編輯狀態），量出首次載入、拖曳、平移、存檔重繪與記憶體的基準線，並與現有 1x1 PNG 樣本對照。

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] 產生 20 張不同的 4000x3000 JPEG（品質約 85），不進版本控制。
- [x] 沿用既有 65 節點、63 連線、56 編輯器、4 圖組、6 情境框的樣本，建立 40 個圖片引用，分散在 20 張素材上。
- [x] 其中 20 個引用帶編輯狀態：裁切約 10% 內縮、旋轉 5 度、3 個矩形標註。
- [x] 同一份樣本另跑一次現有 1x1 PNG 版本作為對照。
- [x] 冷啟動：停用瀏覽器快取，記錄 `/materials/content` 請求數、傳輸位元組、首次可互動時間、畫布 idle 時間。
- [x] 暖啟動：同一 context 重新載入，記錄相同指標。
- [x] 拖曳單一操作節點與 Ctrl 平移：p50、p95、最大值、超過 16.7／33／50ms 的影格數。
- [x] 放手存檔（dropCommit）與一次圖說 autosave：p50、p95、最大值。
- [x] 記錄 JS 堆積變化與可取得的圖片解碼資訊；取不到就註明。
- [x] 每次執行輸出 JSON 到 `frontend/test-results/`，並在票面貼表格。
- [x] 同機至少跑兩次，兩次結果都列出，不挑選。
- [x] 報告區分實測與推論，並註明背景負載。

## Result

### 樣本

- 真實照片組：20 張不同的 4000x3000 JPEG，品質 85，單張 4.20 至 5.47 MiB（平均 4.84 MiB，合計 96.74 MiB）。量測前由 `frontend/perf/generate-sample-images.ps1` 以 PowerShell `System.Drawing` 即時產生到 `frontend/test-results/perf-canvas-images/sample/`，不進版本控制；檔案已存在時重複使用。
- 兩組樣本都沿用 65 節點、63 連線、56 文字編輯器、4 圖組、6 情境框。真實組有 40 個圖片引用（20 個 `<img>`、20 個帶編輯狀態的 SVG `<image>`），每張素材各被使用兩次，其中一次帶編輯狀態：裁切內縮 10%（400,300,3200,2400，原圖像素座標）、旋轉 5 度、3 個矩形標註。控制組是既有 1x1 PNG 的 6 個引用、無編輯狀態。
- 後端會把編輯狀態正規化（旋轉後最小遮蓋比例、顏色轉小寫），量測讀到的是正規化後的狀態。

### 執行指令

實際使用的埠為 8180 至 8183；指定的 8150／8151 在此機器被系統拒絕綁定（WinError 10013），因此改用相鄰可用埠。每次執行都會重啟 production build 伺服器並重置測試資料。

```powershell
cd C:\Users\user\.local\share\opencode\worktree\e7750c\ticket-canvas-image-perf\frontend

# T1
$env:PLAYWRIGHT_PORT="8180"; $env:PERF_IMAGE_MODE="tiny"
npx playwright test -c perf/playwright.config.ts --grep "image load"

# R1
$env:PLAYWRIGHT_PORT="8181"; $env:PERF_IMAGE_MODE="real"
npx playwright test -c perf/playwright.config.ts --grep "image load"

# T2
$env:PLAYWRIGHT_PORT="8182"; $env:PERF_IMAGE_MODE="tiny"
npx playwright test -c perf/playwright.config.ts --grep "image load"

# R2
$env:PLAYWRIGHT_PORT="8183"; $env:PERF_IMAGE_MODE="real"
npx playwright test -c perf/playwright.config.ts --grep "image load"

# 既有 drag/pan 基準回歸（共用 harness 重構後）
$env:PLAYWRIGHT_PORT="8178"; Remove-Item Env:PERF_IMAGE_MODE -ErrorAction SilentlyContinue
npx playwright test -c perf/playwright.config.ts --grep "heavy canvas"
```

JSON 檔名（均在 `frontend/test-results/perf-canvas-images/`）：

- T1 `tiny-2026-12-04T06-32-30-969Z.json`
- R1 `real-2026-12-04T06-33-16-153Z.json`
- T2 `tiny-2026-12-04T06-33-49-727Z.json`
- R2 `real-2026-12-04T06-34-33-735Z.json`

負載與時序皆為 `performance.now()` 相對 navigation start 的毫秒；「扣工作點擊」是減去點擊檢測作業導覽的時刻。idle 定義為 65 個節點都出現後，連續 1 秒沒有 long task，再經過兩個 animation frame。

### R1：真實照片，第 1 次（06:33:16Z，port 8181）

| 載入指標 | 冷啟動（cache disabled） | 暖啟動（cache enabled） |
| --- | ---: | ---: |
| `/materials/content` 網路請求數 | 20 | 20 |
| transferSize 合計 | 96.74 MiB | 96.74 MiB |
| 首個 content 請求開始 | 1534.2 ms | 496.1 ms |
| 最後 content 回應結束 | 3738.1 ms | 2987.3 ms |
| 首個畫布節點 | 1543.4 ms | 988.9 ms |
| 65 個節點齊全 | 1543.4 ms | 988.9 ms |
| 畫布 idle | 5272.9 ms | 5151.3 ms |
| idle（扣工作點擊） | 4685.1 ms | 4976.1 ms |
| long task 次數／總長／最長 | 9／3251／719 ms | 9／3535／859 ms |

| 手勢 | n | p50 | p95 | max | >16.7 | >33 | >50 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 拖曳 40 步 | 132 | 16.7 | 16.7 | 33.4 | 49 | 1 | 0 |
| Ctrl 平移 40 步 | 319 | 16.7 | 16.8 | 66.6 | 118 | 4 | 2 |
| dropCommit | 15 | 16.7 | 383.3 | 383.3 | 9 | 3 | 3 |

圖說 autosave：n=10，p50=16.7 ms，p95=max=333.4 ms，整個存檔視窗 1185 ms，PUT 往返 361 ms。

| JS 堆積時點 | usedJSHeapSize |
| --- | ---: |
| 冷啟動 idle | 91.3 MiB |
| 暖啟動 idle | 109.7 MiB |
| 手勢前 | 127.7 MiB |
| 手勢後 | 394.6 MiB |

### R2：真實照片，第 2 次（06:34:33Z，port 8183）

| 載入指標 | 冷啟動 | 暖啟動 |
| --- | ---: | ---: |
| 網路請求數 | 20 | 20 |
| transferSize 合計 | 96.74 MiB | 96.74 MiB |
| 首個 content 請求開始 | 1508.5 ms | 437.5 ms |
| 最後 content 回應結束 | 3794.5 ms | 2654.0 ms |
| 首個畫布節點 | 1520.3 ms | 928.8 ms |
| 65 個節點齊全 | 1520.3 ms | 928.8 ms |
| 畫布 idle | 5182.5 ms | 4681.3 ms |
| idle（扣工作點擊） | 4567.7 ms | 4524.5 ms |
| long task 次數／總長／最長 | 8／3171／816 ms | 6／3131／806 ms |

| 手勢 | n | p50 | p95 | max | >16.7 | >33 | >50 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 拖曳 40 步 | 145 | 16.7 | 16.7 | 16.8 | 50 | 0 | 0 |
| Ctrl 平移 40 步 | 410 | 16.7 | 16.8 | 49.9 | 156 | 9 | 0 |
| dropCommit | 31 | 16.7 | 433.4 | 433.4 | 20 | 6 | 6 |

圖說 autosave：n=7，p50=250.0 ms，p95=max=433.3 ms，存檔視窗 1452 ms，PUT 往返 472 ms。

| JS 堆積時點 | usedJSHeapSize |
| --- | ---: |
| 冷啟動 idle | 90.2 MiB |
| 暖啟動 idle | 111.1 MiB |
| 手勢前 | 130.3 MiB |
| 手勢後 | 80.1 MiB |

### T1：1x1 PNG 對照，第 1 次（06:32:30Z，port 8180）

| 載入指標 | 冷啟動 | 暖啟動 |
| --- | ---: | ---: |
| 網路請求數 | 1 | 1 |
| transferSize 合計 | 368 B | 368 B |
| 首個 content 請求開始 | 1352.0 ms | 428.6 ms |
| 最後 content 回應結束 | 1377.7 ms | 435.6 ms |
| 首個畫布節點 | 1357.8 ms | 734.6 ms |
| 65 個節點齊全 | 1357.8 ms | 734.6 ms |
| 畫布 idle | 2741.8 ms | 2118.7 ms |
| idle（扣工作點擊） | 2141.4 ms | 1944.9 ms |
| long task 次數／總長／最長 | 4／1009／533 ms | 3／760／424 ms |

| 手勢 | n | p50 | p95 | max | >16.7 | >33 | >50 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 拖曳 40 步 | 144 | 16.7 | 16.8 | 33.3 | 36 | 1 | 0 |
| Ctrl 平移 40 步 | 119 | 16.7 | 16.8 | 33.3 | 50 | 1 | 0 |
| dropCommit | 29 | 16.7 | 283.4 | 283.4 | 16 | 6 | 6 |

圖說 autosave：n=4，p50=83.4 ms，p95=max=249.9 ms，存檔視窗 610 ms，PUT 往返 260 ms。

| JS 堆積時點 | usedJSHeapSize |
| --- | ---: |
| 冷啟動 idle | 68.5 MiB |
| 暖啟動 idle | 121.9 MiB |
| 手勢前 | 124.1 MiB |
| 手勢後 | 165.6 MiB |

### T2：1x1 PNG 對照，第 2 次（06:33:49Z，port 8182）

| 載入指標 | 冷啟動 | 暖啟動 |
| --- | ---: | ---: |
| 網路請求數 | 1 | 1 |
| transferSize 合計 | 368 B | 368 B |
| 首個 content 請求開始 | 1456.5 ms | 444.9 ms |
| 最後 content 回應結束 | 1468.8 ms | 453.7 ms |
| 首個畫布節點 | 1459.6 ms | 776.5 ms |
| 65 個節點齊全 | 1459.6 ms | 776.5 ms |
| 畫布 idle | 2863.3 ms | 2183.5 ms |
| idle（扣工作點擊） | 2258.2 ms | 2009.0 ms |
| long task 次數／總長／最長 | 5／1165／607 ms | 3／783／443 ms |

| 手勢 | n | p50 | p95 | max | >16.7 | >33 | >50 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 拖曳 40 步 | 140 | 16.7 | 16.7 | 33.3 | 23 | 1 | 0 |
| Ctrl 平移 40 步 | 395 | 16.7 | 16.7 | 33.3 | 138 | 3 | 0 |
| dropCommit | 33 | 16.7 | 300.0 | 300.0 | 16 | 6 | 6 |

圖說 autosave：n=10，p50=16.7 ms，p95=max=316.6 ms，存檔視窗 933 ms，PUT 往返 307 ms。

| JS 堆積時點 | usedJSHeapSize |
| --- | ---: |
| 冷啟動 idle | 66.5 MiB |
| 暖啟動 idle | 120.3 MiB |
| 手勢前 | 139.6 MiB |
| 手勢後 | 173.7 MiB |

### 成本拆分

**網路（實測）。** 20 個素材 URL 被 40 個引用共用，瀏覽器只發出 20 個請求。冷啟動下載 96.74 MiB，從首個請求 1.51 至 1.53 秒開始，最後一個回應在 3.74 至 3.79 秒結束，下載視窗約 2.20 至 2.29 秒。暖啟動重新載入後仍發出 20 個請求、傳輸同樣 96.74 MiB，沒有出現 304 或 0 byte 的快取命中：內容端點沒有 `Cache-Control`，也不處理條件請求，所以同一 URL 的暖啟動等於重新下載。暖啟動的最後回應結束時間反而早了 0.8 至 1.1 秒，原因是應用程式開機較快，不是圖片快取。

**解碼（實測輔助指標，對應關係為推論）。** 以 `fetch` + `createImageBitmap` 逐張解碼 20 張圖，R1 合計 1901.4 ms（平均 95.1、最小 70.4、最大 118.5），R2 合計 1891.3 ms（平均 94.6、最小 77.0、最大 118.7）。這是序列解碼，應用程式實際會平行解碼且部分在背景執行緒，所以不能直接把 1.9 秒加到主執行緒；但它足以解釋最後一個下載結束（約 3.74 至 3.79 秒）到 idle（約 5.18 至 5.27 秒）之間約 1.4 至 1.5 秒的差距：其中包含解碼、貼圖與 1 秒 quiet window。控制組沒有可比較的解碼值（`createImageBitmap` 對該 1x1 PNG 回報 `InvalidStateError`）。

**渲染（實測）。** 40 張縮圖下，持續拖曳與平移的 p95 仍是 16.7 至 16.8 ms，與 1x1 PNG 對照相同；只有零星 33 至 67 ms 影格，拖曳沒有任何超過 50 ms 的影格，平移最多 2 至 3 個。也就是說瓶頸不在「拖曳時每帧重繪縮圖」，而是在載入與存檔後的重繪。

**存檔重繪（實測）。** dropCommit 的 p95 為 383.3／433.4 ms，對照組為 283.4／300.0 ms，真實照片多出約 100 至 133 ms。圖說 autosave 的最長影格為 333.4／433.3 ms，對照組 249.9／316.6 ms，多出約 84 至 117 ms；PUT 往返本身佔 361 至 472 ms（對照 260 至 307 ms），但網路等待不會佔住主執行緒，最長影格反映的是回應後的整批重繪與版面工作。既有 1x1 PNG 樣本已經存在約 250 至 300 ms 的存檔長影格，圖片把這個基線再往上推。

**JS 堆積（實測，僅供參考）。** 冷啟動 idle 時真實組 90.2 至 91.3 MiB、對照組 66.5 至 68.5 MiB，差約 23 至 25 MiB，這只能說明 React/SVG 結構變多。手勢後真實組出現 80.1 與 394.6 MiB 兩個極端值，對照組 165.6 與 173.7 MiB，變異主要來自未強制 GC；而且 `performance.memory` 不包含瀏覽器內部的解碼點陣圖（20 張 4000x3000 RGBA 若全保留約 915 MiB），所以這個數字不能用來判斷圖片記憶體成本。

### 實測與推論

- 實測：請求數、transferSize、PerformanceResourceTiming 的請求和回應時間、畫布節點與 idle 時間、long task、rAF 影格、PUT 往返、`performance.memory`、解碼 probe 的 `createImageBitmap` 時間。
- 推論：把 idle 與下載結束的差距拆成解碼與貼圖；把 dropCommit／autosave 的長影格歸因於存檔後整批重繪；以序列解碼總和推估平行解碼的貢獻。沒有直接量到瀏覽器內部的 image decode、raster 或 paint 時間。
- 未取得：1x1 PNG 的解碼時間；瀏覽器圖片快取的實際記憶體；GPU 記憶體。

### 機器與負載

- Intel Core Ultra 7 155H，22 個邏輯核心，31.3 GiB 記憶體，Windows 11 26100，Chromium 156（Playwright 內建），viewport 1600x1000，DPR 1。
- 每次執行前後以 `Win32_Processor.LoadPercentage` 取樣：R1 0%→2%、R2 15%→0%、T1 20%→3%、T2 0%→5%；量測當下可用記憶體約 7.0 至 7.8 GB。機器未隔離，其他程序仍可能影響單次結果，因此同一模式兩次都列出。
- 另有一次輸出目錄修正前的真實組預跑（06:23:51Z，CPU 起始 33%），cold idle 5464.7 ms、dropCommit p95 450 ms，與正式兩次同量級；檔案在 `superseded/`。修正後的 harness 也另外跑過一次 tiny 驗證（格式化後），通過。

### 限制

- 伺服器與瀏覽器都在同一台機器，走 loopback，沒有網路延遲或頻寬限制；實務上的區網、USB 或手機上傳會更慢。
- 樣本是 4000x3000 的合成雜訊與幾何圖形，大小與解析度貼近實務照片，但語意內容不同；JPEG 解碼成本主要取決於解析度與編碼細節，仍可能與真實照片有差異。
- idle 以 long task（50 ms 門檻）定義，短於 50 ms 的解碼或 paint 不會直接反映；idle 是可操作性的代理指標，不等於所有像素都已呈現。
- 暖啟動是同一 browser context 的重新載入，不是新程序；快取行為已用 CDP 明確切換。
- 解碼 probe 走 `fetch` + `createImageBitmap`，與應用程式自己的 `<img>`／SVG 解碼路徑不同，且端點不支援快取，fetch 可能包含重新下載。
- `performance.memory` 需 `--enable-precise-memory-info`，但仍包含未回收垃圾，且不含圖片點陣圖。
- 手勢量測沿用既有 harness：每次移動間隔 12 ms，拖曳與平移的影格數會受 Playwright 送出事件的節奏影響。

## Comments

2026-12-04：先量測再決定修正方案。這一輪不改正式程式碼，量測 harness 留在分支。

2026-12-04：量測完成。新增 `frontend/perf/specs/canvas-image-load.perf.spec.ts`、`frontend/perf/canvas-harness.ts`、`frontend/perf/generate-sample-images.ps1`，並把既有 drag/pan 量測原語抽到共用 harness。真實組與 1x1 PNG 對照各跑兩次，JSON 在 `frontend/test-results/perf-canvas-images/`（已被 git ignore）。主要結論：20 張原圖共 96.74 MiB，冷啟動 idle 5.18 至 5.27 秒、對照組 2.74 至 2.86 秒；暖啟動仍重新下載同樣 96.74 MiB；dropCommit p95 383 至 433 ms（對照 283 至 300 ms）。
