# 01 — 校正已結案票券與現行文件

**Status:** resolved

**What to build:** 重新稽核先前已標為 `resolved`、但缺少完成核取或證據的票券，並依現行程式、測試、領域正典與已確認決策修正票券及技術文件，使追蹤紀錄能如實區分已完成、已被取代與仍待處理的內容。

- [x] 逐項稽核 `.scratch/declaration-template-titles-and-unknown-rows/issues/` 內 5 張票券的 35 個核取項目；只有具備程式、測試或人工確認證據的項目才可勾選。
- [x] 在每張被校正的票券補上完成證據與日期；不得只以 `Status: resolved` 代替完成度，也不得由測試結果推論需要人員操作的手動確認已完成。
- [x] 若舊需求已被後續決策取代，須在原票券或規格明確記錄取代來源與現行行為，不得把已過時的敘述假裝成照案完成。
- [x] 若稽核發現實際功能缺漏，將原票券恢復成符合現況的分類，或另開獨立實作票券；本票不得順便修改產品行為來掩蓋追蹤缺口。
- [x] 校正 `.scratch/` 規格與 `CONTEXT.md`、現行程式及測試之間的矛盾，包括空白 Tag 顯示位置、內容控制項標題與未知 Tag 列的現行規則。
- [x] 更新 `docs/technical-stack.md` 中已過時的路徑選擇器實作敘述，反映目前使用 Win32 `IFileDialog` 與 `GetOpenFileNameW` 的實作。
- [x] 為已被後續決策取代的 ADR 補上適當狀態與取代關係；保留歷史決策原文，不直接改寫成彷彿當時即採用現行方案。
- [x] 檢查本次涉及的規格狀態、ADR 交叉引用及文件連結，確保沒有把尚待 Windows 實機人工驗收的項目描述為已完成。
- [x] 完成後於本票 `Comments` 記錄已更新檔案、採用的證據、仍保留的人工驗收項目，以及另開的任何實作票券。

## Comments

2026-11-04：

- 逐項稽核 35 個原驗收條件：31 項由現行程式與測試直接證明，4 項已被後續「掃描表狀態欄與過濾」需求取代；5 張票券均補上完成核取、日期、證據與取代說明。
- 更新兩份相關規格的狀態與後續取代註記，並修正 `CONTEXT.md` 的 Tag 候選來源，使其符合目前由全部相容且未占用 Tag 建立候選的行為。
- 更新 `docs/technical-stack.md`、受控 Windows 清單及 picker 歷史驗證註記；ADR-0013 標為由 ADR-0031 取代，ADR-0031 與 ADR-0034 補上 accepted 狀態及雙向交叉引用。
- 第一里程碑票券 17 原本誤把人工清單與自動驗證一起勾成完成；現已拆開，改為 `ready-for-human`，所有受控 Windows 人工項目仍保持未勾。
- 稽核發現空白 Tag 多控制項尚不能依領域正典逐一展開定位，已另開 `.scratch/declaration-template-control-details/issues/01-expand-blank-tag-control-details.md`，本票未修改產品行為。
- 驗證：後端目標測試 80 項通過；前端目標測試 60 項通過；`declaration-template-titles.spec.ts` Playwright 1 項通過；`git diff --check` 無空白錯誤。

2026-11-04（code-review follow-up）：

- 新增兩份規格：`.scratch/tracker-and-doc-reconciliation/spec.md`（`resolved`）與 `.scratch/declaration-template-control-details/spec.md`（`ready-for-agent`）。
- 舊票原文已恢復：`02-unknown-tags-in-main-table.md` 第 5 項、`03-blank-tag-issue-details.md` 第 2、4 項、`05-milestone-acceptance.md` 第 2 項還原 Git 歷史原始文字並保留歷史完成的 `[x]`；取代關係另行記於各票「後續取代」段，不把舊需求改寫成現行行為後再勾完成。
- ADR-0031 維持 `status: accepted`，未使用未定義的 `partially-superseded`；文件前段新增目前範圍狀態：DOCX 的 `GetOpenFileNameW` 決策仍有效，資料夾的 `SHBrowseForFolderW` 已由 ADR-0034 的 `IFileDialog` 取代。ADR-0013 保持由 ADR-0031 取代，ADR-0034 保持 accepted 並連回 ADR-0031。
- 逐項測試證據已補齊：01 至 05 各票 Comments 列出具體 pytest `test_*`、Vitest `it(...)` 或 Playwright 測試名稱；只有程式碼證據而無直接測試者已明確寫出；未把自動測試當成人工驗收證據。
- 技術基線漂移屬本次範圍：稽核期間直接發現 `docs/technical-stack.md` 缺少 React Router Data Mode、`createBrowserRouter`、`RouterProvider` 與 `useBlocker` 敘述，修正文件使其符合現行程式，沒有因此修改前端程式碼，不需回退。
- 仍保留人工驗收未完成：票券 17 維持 `ready-for-human`，`docs/controlled-windows-checklist.md` 人工項目全未勾，未代勾任何 Windows 或 Word 人工項目。
- 仍開放新功能票：`.scratch/declaration-template-control-details/issues/01-expand-blank-tag-control-details.md` 為 `ready-for-agent`，逐一展開每個控制項仍未完成。

2026-11-04（第二次 code-review follow-up）：

- 兩份舊 spec 狀態已校正：`.scratch/inspection-standard-project-foundation/spec.md` 由 `ready-for-agent` 改為 `ready-for-human`（票券 17 為 `ready-for-human`，剩餘為受控 Windows 人工驗收）；`.scratch/standard-metadata-and-tag-binding/spec.md` 由 `ready-for-agent` 改為 `resolved`（其 `issues/01` 至 `08` 全為 `resolved` 且無未勾選的有效完成條件）。
- 三處 ADR 死連結已修正：`.scratch/editor-ux-and-template-status/spec.md` 改用 `../../docs/adr/...`；`.scratch/inspection-standard-project-foundation/issues/10-atomic-project-creation.md` 與 `14-scan-self-declaration-template.md` 改用 `../../../docs/adr/...`；只修連結，未改寫歷史內容。
- 票券 02 已補取代說明：第 1、3 項中獨立問題項目／問題清單子句已被 editor-ux 移除，仍有效的是未知 Tag 進主要清單、顯示未定、維持錯誤並阻擋確認；原始核取文字與 `[x]` 未改寫。
- 票券 03 已補歷史與現行前端測試證據：原始 `ScanIssueItem.test.tsx` 三個 `it(...)`（commit `92d25c1` 新增，現由客戶匯入預覽路徑使用）與現行 `DeclarationTemplateTab.test.tsx` 的 `it("狀態欄顯示原因並補齊空白、歷史、停用與非文字欄位 Tag 列")` 分開描述；逐一展開仍由 control-details 票追蹤。
- 票券 05 已補靜態檢查及 E2E 證據：`pnpm typecheck` 與 `pnpm api:types:check` 通過（OpenAPI 無內容差異）；`pnpm lint` 因基線 CRLF 致 `prettier --check` 49 檔 warn 而失敗，故第 6 項核取改回 `[ ]`；E2E 明確寫出 `TAG-E2E-T-PIC` 修正前後皆斷言數量為 0，且無獨立 Vitest `it(...)`。
- `CONTEXT.md` 保持純領域規則，未加入實作進度、票券狀態或 `.scratch` 連結。
- Word 人工驗收仍未勾：票券 17 人工項與 `docs/controlled-windows-checklist.md` 全未勾。
- control-details 功能仍為 `ready-for-agent`，8 項核取全未勾。

2026-11-04（收尾）：

- `frontend/src/api/generated.ts` 已確認無內容差異（`git diff` 無輸出、`--ignore-space-at-eol --exit-code` 通過、`--numstat` 無增減，僅 `pnpm api:types:check` 造成的換行觸碰，且本輪開始前非使用者既有變更），已以授權的單一 `git restore --source=HEAD --worktree` 清除工作樹變更。
- 票券 05 歷史完成狀態判定：commit `cde5127`（2026-11-03）標為 `resolved`，2026-11-04 稽核勾選時證據為沿用 editor-ux 票 06 同日 `resolved` 紀錄（pytest 300 項、Ruff、格式檢查、Pyright、前端 15 檔逐檔、14 支 E2E、OpenAPI 零差異、ESLint）加目標測試重跑；屬當時明確記錄的驗收證據，故第 6 項恢復 `[x]`，原始核取文字未改寫。本次 `pnpm lint` 的 Prettier 49 檔 warn 為既有 CRLF 基線問題，不代表當時未完成。
- 票券 17 自動化核取改為符合史實的描述：列出實際通過的 pytest、Ruff、Pyright、TypeScript、ESLint、Vitest 114 項、Playwright 18 項，Prettier 明確寫為既有 CRLF 基線問題（70 檔，基線同樣失敗），不再宣稱全部通過；狀態維持 `ready-for-human`，人工項仍未勾。
- 本次 Prettier CRLF 基線仍存在，未修復，也沒有修改任何產品程式碼。
- Word 檔仍為使用者既有變更且未碰觸。
