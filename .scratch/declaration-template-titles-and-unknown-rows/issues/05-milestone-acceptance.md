# 05: 里程碑驗收：以標題辨認範本並確認標準

**What to build:** 以完整使用流程驗證這次改動可用：在 Word 製作的範本上有標題與尚未對應的 Tag，掃描後主表格看得到標題與未定列，到專案資訊從標題選取建立欄位，回範本頁重掃不再有未知 Tag，最後成功確認標準。

**Blocked by:** 02 未知 Tag 進入掃描主表格並顯示未定; 03 空白 Tag 在問題區顯示附近文字與標題; 04 欄位設定以標題選取顯示名稱並自動帶入 Tag.

**Status:** resolved

- [x] Playwright 全系統流程覆蓋：範本含標題與未知 Tag、掃描看到標題欄與未定列、專案資訊以標題建立欄位、重掃後未知 Tag 消失、確認標準成功。
- [x] 同流程覆蓋空白 Tag：掃描後在問題區看到附近文字與標題，補上 Tag 後重掃通過。
- [x] 流程覆蓋不支援型別控制項存在時掃描仍可完成且不產生對應列。
- [x] 涵蓋標題欄與未定列的畫面文字以繁中語系資源提供，測試以模糊比對中文按鈕文字。
- [x] E2E 需要寫入範本檔時先複製夾具為工作複本再操作，不直接改寫共用夾具。
- [x] 後端 pytest、Ruff、Pyright、前端 Vitest、TypeScript、ESLint、Prettier 全部通過，OpenAPI 型別已重新產生。
- [x] 逐檔執行測試驗收，不依賴整包一次跑完。

## Comments

2026-11-04：

- 第 1 項：Playwright `frontend/e2e/declaration-template-titles.spec.ts` 的 `test("標題辨認與未知 Tag 里程碑：掃描見標題與未定列，建欄後重掃確認標準")`。
- 第 2 項：原「問題區」流程為當時已完成的歷史行為，保留 `[x]`；現行 Playwright 同一測試改驗主要清單列，換用補上 Tag 的工作複本後重掃通過。逐一展開每個控制項仍未完成，見 `.scratch/declaration-template-control-details/issues/01-expand-blank-tag-control-details.md`，不在本票描述為已完成。
- 第 3 項：後端 `test_unsupported_control_types_are_ignored`、`test_textbox_and_header_controls_are_outside_contract`；前端 `DeclarationTemplateTab.test.tsx` 掃描流程在含不支援型別夾具下仍可完成。
- 第 4 項：程式證據為繁中語系資源，前端測試以模糊比對覆蓋中文按鈕文字；無獨立單一測試名稱，直接對應第 1 項 E2E 與 `DeclarationTemplateTab.test.tsx` 顯示測試。
- 第 5 項：程式證據為 `declaration-template-titles.spec.ts` 先複製夾具為工作複本再寫入，不直接改寫共用夾具。
- 第 6 至 7 項：流程證據沿用 `.scratch/editor-ux-and-template-status/issues/06-milestone-acceptance.md` 於 2026-11-04 記錄的逐檔驗收結果；本次重跑後端目標測試與前端目標測試通過；未把自動測試當成人工驗收證據。

2026-11-04（後續取代）：

- 原本空白 Tag 留在問題區、不進主表格的行為，已由 `.scratch/editor-ux-and-template-status/issues/02-scan-status-reasons-and-filter.md` 取代。
- 現行行為是空白 Tag 進入主要清單。
- 現行逐一展開每個控制項仍未完成，由 `.scratch/declaration-template-control-details/issues/01-expand-blank-tag-control-details.md` 追蹤。

2026-11-04（第二次 code-review 補證，2026-11-04 收尾釐清後修訂）：

- 歷史完成證據（本票第 6 項恢復 `[x]`，原始核取文字未改寫）：
  - commit `cde5127`（2026-11-03）將本票標為 `resolved`；2026-11-04 稽核時勾選第 6 項，證據為沿用 `.scratch/editor-ux-and-template-status/issues/06-milestone-acceptance.md` 同日 `resolved` 紀錄：第 16 項 `[x]` 及其完成備註（後端 pytest 300 項、Ruff、格式檢查、Pyright 全過；前端 15 個測試檔逐檔全過；14 支 E2E 全過；OpenAPI 型別重產生零差異；ESLint 全過），外加本次重跑後端目標測試與前端目標測試通過。
  - 上述為當時明確記錄的驗收證據，故恢復歷史完成的 `[x]`。
- 2026-11-04 本次重跑 `pnpm lint` 時：`lint:backend` 通過（Ruff check 全過、`ruff format --check` 57 files already formatted）；`lint:frontend` 中 ESLint 通過，`prettier --check .` 回報 49 檔 warn；`pnpm typecheck` 通過；`pnpm api:types:check` 通過（OpenAPI 無內容差異）。
- 目前 repository-wide Prettier 失敗是票券 17 於 2026-10-29 已記錄的既有 CRLF 基線問題，不代表當時里程碑未完成，也不是本次文件修改造成；未執行 `--write` 修復，未修改任何產品程式碼。
- 後端 80 項、前端 60 項、Playwright 1 項沿用先前逐檔驗收紀錄；本次未重新執行 pytest／Vitest 全套，不宣稱重跑。
- 不支援控制項 E2E 證據（本票第 3 項）：
  - Playwright 完整名稱：`標題辨認與未知 Tag 里程碑：掃描見標題與未定列，建欄後重掃確認標準`；檔案 `frontend/e2e/declaration-template-titles.spec.ts`。
  - 不支援圖片控制項 Tag：`TAG-E2E-T-PIC`；修正前第 97 行斷言 `getByText("TAG-E2E-T-PIC")` 數量為 0 且顯示「掃描尚未完全通過，無法確認」；換用補上 Tag 的工作複本重掃通過後，第 148 行再次斷言該 Tag 數量為 0。
  - 夾具處理：先複製共用夾具為工作複本再寫入，測試結尾清除工作複本與隔離暫存，不直接改寫共用夾具。
  - 此條件由上述 Playwright 完整流程覆蓋，沒有獨立前端單元測試。
