# 10: 整合驗收與重跑量測

**What to build:** 把圖片管線、編輯器與專案照片整合後做一次完整驗收，並用同一份真實照片樣本重跑量測，確認載入與暖啟動的改善。

**Blocked by:** 06, 08, 09

**Status:** resolved

- [ ] 檢測作業：從圖組縮圖開啟編輯器、裁切、標註、關閉後縮圖更新，重新開啟狀態保留。
- [ ] 專案資訊：點照片開啟、裁切與標註、自動儲存、重新載入後保留、重設回原圖。
- [ ] 1280x720 與 1920x1080 都沒有頁面或編輯器內卷軸，舞台完整可見。
- [ ] 畫布縮圖與專案照片預覽載入縮圖；編輯器載入原圖或顯示副本。
- [ ] 正式 tracer E2E 全部通過，既有圖組、圖說、圖號與素材行為不退化。
- [ ] 後端完整測試、前端相關測試、型別檢查、建置與 lint 全部通過。
- [ ] 用同一份 20 張真實照片樣本重跑冷啟動、暖啟動、傳輸量、拖曳、平移與存檔量測；兩次都列出並與 96.74 MiB、5.2 秒的基準線比較。
- [ ] 更新詞彙表、ADR 與規格狀態；量測 harness 是否併入正式 benchmark 做出決定。
- [ ] 記錄已知限制：存檔重繪仍未縮短、報告輸出未實作、素材區未改版。

## Result

整合驗收與重跑量測完成於分支 `ticket/10-integration-acceptance`（自 `image-pipeline-and-editor` 的 `fecbfc3` 切出）。沒有修改產品行為，只新增一個瀏覽器驗收 spec 與更新文件。

### 驗證指令與結果

- `uv run --project backend pytest backend`：634 passed，1 failed（`test_upload_ingress.py::test_threaded_listener_serves_real_http_and_stops_after_close`，同時跑前端測試與其他 worktree 負載下發生）。該檔單獨重跑 `1 passed in 8.88s`，屬既有環境負載浮動，與本票變更無關。
- `pnpm --filter uavshield-frontend test`：第一次與後端並行執行時 473 passed / 252 failed；單獨重跑仍 478 passed / 249 failed，失敗集中在 worker 啟動逾時與 5 秒測試逾時（既有 `.scratch/test-infra-flake/issues/01-vitest-full-suite-timeout.md` 記錄的整包浮動）。改用 CI 相同的序列模式 `pnpm --filter uavshield-frontend exec vitest run --no-file-parallelism`：69 個檔案、734 個測試全部通過。
- `npx tsc --noEmit`（frontend）：通過，無輸出。
- `pnpm api:types:check`：通過，`frontend/src/api/generated.ts` 沒有差異。
- `pnpm build`：通過，Vite production build 完成（僅有既有 chunk size 警告）。
- `pnpm lint`：通過，ruff、ESLint、Prettier 全部乾淨。
- E2E（各自使用未占用的 `PLAYWRIGHT_PORT`）：
  - `e2e/formal-inspection-tracer.spec.ts`（8170）：15 passed。
  - `e2e/project-open-save.spec.ts`（8171）：3 passed。
  - `e2e/project-atomic-save.spec.ts`（8172）：2 passed。
  - `e2e/project-workspace-layout.spec.ts`（8173）：2 passed。
  - 新增 `e2e/image-editor-viewport.spec.ts`（8174）：3 passed。1280x720、1920x1080 各驗證頁面與 Modal 沒有新增卷軸、舞台完整可見、裁切拖曳與矩形繪製可用、專案照片自動儲存後重載仍在；另在 1280x720 從畫布圖組縮圖開啟編輯器，標註後關閉縮圖更新，重開作業與編輯器後標註仍保留。

### 量測

真實照片兩次（8154、8155）與 1x1 對照一次（8156），皆使用 `npx playwright test -c perf/playwright.config.ts --grep "image load"`。

JSON：

- `frontend/test-results/perf-canvas-images/real-2026-12-04T13-03-59-136Z.json`
- `frontend/test-results/perf-canvas-images/real-2026-12-04T13-04-54-821Z.json`
- `frontend/test-results/perf-canvas-images/tiny-2026-12-04T13-05-29-351Z.json`

| 指標 | 真實組第一次 | 真實組第二次 | 1x1 對照 | 修正前基準 |
| --- | --- | --- | --- | --- |
| 冷啟動傳輸量 | 0.29 MiB | 0.29 MiB | 736 B | 96.74 MiB |
| 冷啟動首次節點 | 2.17 秒 | 2.20 秒 | 1.56 秒 | 1.52 到 1.54 秒 |
| 冷啟動畫布 idle | 3.93 秒 | 3.91 秒 | 3.27 秒 | 5.18 到 5.27 秒 |
| 暖啟動畫布 idle | 3.37 秒 | 3.01 秒 | 3.30 秒 | 4.68 到 5.15 秒 |
| 暖啟動傳輸量 | 0 B | 0 B | 0 B | 96.74 MiB |
| 拖曳 p95 / max | 16.8 / 83.3 ms | 16.8 / 66.8 ms | 33.3 / 83.3 ms | p95 16.7 ms |
| 平移 p95 / max | 16.8 / 66.6 ms | 16.8 / 83.3 ms | 16.8 / 50.1 ms | p95 16.8 ms |
| dropCommit p95 / max | 666.6 / 666.6 ms | 700 / 750 ms | 516.6 / 516.6 ms | p95 383 到 433 ms |
| 圖說 autosave p95 / max | 450 / 450 ms | 683.2 / 683.2 ms | 449.9 / 449.9 ms | 最長 333 到 433 ms |
| JS 堆積 idle | 158.2 MiB | 153.7 MiB | 120.0 MiB | 真實組約多 23 到 25 MiB |
| 縮圖解碼 probe 合計 | 112.5 ms | 466.7 ms | 無法量測 | 原圖約 1.9 秒 |

判讀：

- 傳輸量降到 0.29 MiB，暖啟動為 0 B；載入與暖啟動的改善成立。
- 剩餘約 3 秒 idle 與 1x1 對照相同，瓶頸已從圖片下載與解碼回到 65 節點畫布本身。
- 拖曳與平移 p95 維持 16.8 ms，沒有退化。
- 存檔重繪沒有改善，本次 dropCommit 與圖說 autosave 甚至高於修正前；仍由節點 identity 不穩定的整批重繪主導。此項不在本輪範圍。
- `performance.memory` 不含解碼點陣圖，堆積只能看趨勢。

### 決定

量測 harness 留在 repo，作為正式效能基準。它已隨 `fecbfc3` 併入 `image-pipeline-and-editor`，不納入 CI，需明確執行 `frontend/perf/playwright.config.ts`。

### 已知限制

- 存檔重繪仍未縮短，dropCommit 與圖說 autosave 的長影格仍存在。
- 報告產生器的圖片輸出未實作，本輪只完成編輯狀態與預覽。
- 素材區（照片區與檔案室）介面未改版。
- 本機 Vitest 整包平行執行仍有已知的 worker 啟動與 5 秒逾時浮動；驗收以序列模式為準。
- 後端完整測試在同時執行其他重型工作時，`test_threaded_listener_serves_real_http_and_stops_after_close` 可能因埠與執行緒排程失敗；單獨重跑通過。

## Comments

2026-12-04：合併並驗證（整合分支 37a8691；正式 tracer 15 passed、專案 E2E 5 passed、新 viewport E2E 3 passed；真實照片傳輸量 0.29 MiB、暖啟動 0 B、拖曳與平移 p95 16.8 ms；存檔重繪仍為已知限制）。標為 resolved。
