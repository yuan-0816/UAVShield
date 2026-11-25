# 31 — 頁首與主導覽細節重整

**What to build:** 依偏離報告 `.scratch/inspection-workbench/ui-review-vs-prototype.md` 偏離 8、15、16 與票 E 規格：

1. 專案識別碼、目前路徑、綁定規範改為固定頁首資訊，不再與頁面標題、儲存狀態、外部上傳按鈕混堆在內容區頂端（見使用者截圖一）。
2. 「展開主導覽」改為圖示按鈕，取代直向排版的中文按鈕文字。
3. revision 等技術文字（識別碼、術語）收斂為一般使用者可理解的顯示。
4. 章節展開規則與既有票 02 行為保持一致。

**驗收標準:**

- [x] 頁首固定顯示專案識別碼、路徑、規範（技術性文字有可讀呈現）
- [x] 主導覽收合/展開為圖示按鈕，無直向擠壓的按鈕文字
- [x] 儲存狀態、外部上傳入口位置合理且不與識別資訊混淆
- [x] 受影響 Vitest 逐檔通過、`pnpm typecheck` 通過；i18n 全繁體中文

**Blocked by:** None — can start immediately.

**Status:** resolved

## Answer

### 實作內容

1. **固定頁首（偏離 8）**：`frontend/src/pages/ProjectWorkspacePage.tsx` 把專案識別碼、目前路徑、綁定規範從內容區頂端的 `dl` 移入新的 `header.workspace-project-header`（sticky 置頂、`z-index` 低於既有右側面板）。頁首左側是標籤加值的識別資訊，右側 `workspace-project-status` 集中儲存狀態 Tag、未儲存提示、儲存成功訊息與「外部上傳」按鈕，兩區分開呈現，不再與頁面標題混堆。識別值保留完整文字並附 `title`；識別碼以等寬淡色樣式收斂，路徑可自動換行（`overflow-wrap: anywhere`），技術性文字有可讀呈現。
2. **圖示收合按鈕（票 E 第 2 點）**：`frontend/src/components/ProjectMainNav.tsx` 的收合切換改為 32×32 圖示按鈕（內嵌 SVG chevron，收合時指向右、展開時指向左），移除會直向擠壓的中文按鈕文字；`aria-label` 與 `title` 仍為「收合主導覽／展開主導覽」，`aria-expanded` 與四個入口的可及名稱完全不變，既有 Vitest 與 e2e 選取器不受影響。樣式改寫於 `styles.css` 的 `.project-nav-toggle`。
3. **revision 技術文字收斂（偏離 16）**：`frontend/src/pages/ProjectInspectionWorkTab.tsx` 移除作業區頂端獨立的「作業版本 N」段落，改掛在儲存狀態 Tag 的 `title`（i18n 新增 `inspectionWork.revisionHint`：「作業版本 {{revision}}，每次成功保存後自動更新」）。版本資訊仍可由懸停查詢，但不再佔據畫面上方；儲存狀態、失敗重試與其他作業區行為維持原樣。
4. **章節展開規則**：維持票 02 既有行為（首次進入只展開所在章節、切換測項不重設），本票未修改 `expandedChapters` 邏輯；偏離 15 的 US11 細節修正依票券切分屬票 34。
5. **i18n**：新增 `projectWorkspace.headerLabel`（專案工作區頁首）與 `inspectionWork.revisionHint`，全部繁體中文，程式碼與回覆無表情符號。

### 測試

- 新增 `frontend/src/pages/ProjectWorkspaceNavigation.test.tsx` 2 個測試：頁首識別資訊與儲存狀態／外部上傳分區、收合切換為圖示按鈕且保留完整名稱（該檔 7 passed）。
- 更新 `frontend/src/pages/ProjectInspectionWorkTab.test.tsx` 4 處 revision 斷言：改以 `findByTitle`／`getByTitle` 驗證輔助說明，並斷言畫面不再顯示「作業版本」文字（該檔 15 passed）。
- 逐檔執行其餘受影響測試，全部通過：ProjectWorkspacePage 12、ProjectWorkspaceLiveCatalog 6、ProjectWorkspacePhotos 7、ProjectWorkspaceDeclaration 7、ProjectWorkspaceOverview 4、ProjectWorkspacePeriod 4、ProjectWorkspaceUploadClose 1、ExternalUploadQr 2、UploadRealtime 3、inspectionConnections 14、inspectionCanvasLayout 12。
- 補充：ProjectWorkspacePage 在佇列負載下曾有 2 個測試撞上 5 秒逾時（既有 flake），隔離重跑 12/12 通過。

### 驗證命令與結果

- `pnpm typecheck` → pyright `0 errors, 0 warnings`；前端 `tsc --noEmit` 無錯誤。
- `pnpm --filter uavshield-frontend lint`（eslint）→ exit 0。
- `prettier --check --end-of-line auto`（本票 7 個檔案）→ 全部符合程式碼風格。
- 合併 `integration/inspection-workbench`（dd6e369，含票 33）→ 無衝突，合併後重跑受影響測試全數通過。
- E2E 定向執行（未跑全套 `pnpm test:e2e`）：project-open-save 3、unsaved-navigation-guard 2、upload-ingress 1、external-batch-upload 1、formal-inspection-tracer 2，共 9 passed。工作區相關 e2e 選取器（專案主導覽、外部上傳按鈕、已儲存標籤、章節與測項導覽）行為不變，未修改任何 e2e spec。

## Addendum — 2026-11-24 視覺規格覆蓋

- 本票新增的 `workspace-project-header` 與左側專案主導覽已由 `spec.md` 與票 35 覆蓋，正式工作區不再渲染兩者。
- 專案名稱、四個專案入口、儲存狀態與外部上傳整合至既有單列 `app-header`；識別碼、路徑及規範改放專案摘要 popover，不另占固定頁首。
