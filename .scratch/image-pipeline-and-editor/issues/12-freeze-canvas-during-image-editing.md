# 12: 圖片編輯期間凍結畫布

**What to build:** 圖片編輯器開啟時，編輯狀態照常自動儲存，但畫布不再跟著每次存檔重繪；關閉編輯器且最後一次儲存成功後，才套用一次最新結果。原始照片不變，也不產生新檔案。

**Blocked by:** None (can start immediately)

**Status:** resolved

- [ ] 編輯器開啟期間，每次放手仍會自動儲存編輯狀態，儲存狀態正常顯示。
- [ ] 存檔成功後不把後端正規化後的整份流程結構套回畫布，編輯期間畫布維持凍結。
- [ ] 關閉編輯器時等待最後一次儲存；成功後套用一次最新結果並關閉。
- [ ] 存檔失敗時不套用、不關閉，保留本機狀態與重新儲存。
- [ ] 編輯器的圖片網址、名稱與初始狀態在開啟期間保持穩定；存檔狀態只更新標題列，不重新掛載舞台。
- [ ] 編輯期間不因每次存檔讓工作區查詢失效；關閉時再更新一次查詢快取。
- [ ] 元件測試：開啟編輯器、完成一次編輯、等待存檔，斷言畫布結構與節點縮圖在關閉前沒有被替換；關閉後才更新一次。
- [ ] 瀏覽器測試：編輯期間背景節點縮圖不變，關閉後更新；存檔失敗時編輯器保持開啟且可重試。
- [ ] 既有旋轉、裁切、標註、存檔狀態與專案資訊照片行為不退化。

## Comments

2026-12-06：使用者選擇先做凍結；真正只更新單一節點留給節點 identity 工作。

## Result

2026-12-07：完成編輯期間凍結。編輯器開啟時存檔成功只排隊，不套用結構、不刷新工作區查詢；關閉時等待最後一次存檔，套用一次並通知外層快取一次。存檔失敗保持開啟與重試。

驗證：完整序列 Vitest 766 passed（70 files）；E2E 29 passed（正式 tracer 15、bugfixes 8、viewport 6）；typecheck、build、lint 通過。已知限制：關閉時仍可能重繪一次整個畫布，單一節點更新留給 identity 工作。

2026-12-07：合併並驗證（整合分支 3eb10e0；完整序列 766 passed、E2E 29 passed、typecheck/build/lint 通過）。標為 resolved。

2026-12-07 驗證補記（整合分支 b749fdd 重跑）：

- 紅燈證據：先在未套用修正的 `ProjectInspectionWorkTab.tsx` 上執行新增的「編輯期間畫布維持凍結，關閉後才套用一次最新結果」與「存檔失敗時畫布不套用排隊結果，重試成功並關閉後才套用」；兩者都在編輯器仍開啟時，節點縮圖已由 `<img>` 被替換成 SVG 投影而失敗。套用修正後，`ProjectInspectionWorkImageEditor.test.tsx` 13 passed。
- 前端完整序列 Vitest：1 failed | 765 passed（70 files）。唯一失敗是與本票無關的 `InspectionToolsPage.test.tsx` 逾時（Test timed out in 5000ms）；單獨重跑該檔為 6 passed（1 file）。其他既有前端測試皆通過。
- E2E：29 passed。`formal-inspection-tracer.spec.ts` 15 passed（埠 8273）、`image-editor-bugfixes.spec.ts` 8 passed（埠 8272）、`image-editor-viewport.spec.ts` 6 passed（埠 8271）；viewport 的畫布案例會斷言編輯期間縮圖節點與網址不變、工作區查詢不失效，關閉後縮圖才換成 SVG 且查詢只刷新一次。
- `npx tsc --noEmit`、`pnpm api:types:check`、`pnpm build`、`pnpm lint` 皆通過。
- 限制：關閉編輯器時仍可能整批重繪一次畫布；單一節點更新留給節點 identity 工作。
