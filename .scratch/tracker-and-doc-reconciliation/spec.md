# 追蹤紀錄與文件校正

Status: resolved

## Problem Statement

先前部分已標為 `resolved` 的票券缺少完成核取或證據，規格、`GLOSSARY.md`、當時的技術基線文件與 ADR 和現行程式及測試存在矛盾，另有文件隨實作漂移而未同步的情況。追蹤紀錄無法如實區分已完成、已被取代與仍待處理的內容。

## Solution

重新稽核 `.scratch/declaration-template-titles-and-unknown-rows/issues/` 內 5 張票券的 35 個核取項目，只以程式、測試或人工確認證據勾選。在被校正票券補上完成證據與日期，不以 `Status: resolved` 代替完成度，不由測試結果推論人工確認已完成。

舊需求被後續決策取代時，在原票券或規格明確記錄取代來源與現行行為，不把過時敘述改寫成現行行為後再勾完成。稽核發現的功能缺口另開獨立實作票券，本次不修改產品行為。

校正規格與 `GLOSSARY.md`、現行程式及測試的矛盾，更新當時的技術基線文件中的路徑選擇器實作敘述，為被取代的 ADR 補上狀態與取代關係，保留歷史決策原文。該技術基線文件後續已移除，現行技術以 manifests、鎖定檔、程式碼與 ADR 為準。

## Scope

- 修正稽核期間直接發現的技術基線漂移屬本次範圍。例如當時技術基線文件的 React Router Data Mode、`createBrowserRouter`、`RouterProvider` 與 `useBlocker` 敘述是現行事實，修正文件使其符合現行程式屬文件校正，未修改前端程式碼，不需回退。該文件後續已移除。
- 明確排除產品程式碼變更。
- 明確排除代勾任何 Windows 或 Microsoft Word 人工驗收項目。第一里程碑人工清單仍保持未勾，由實際操作者完成。

## Further Notes

- 另開實作票券見 `.scratch/declaration-template-control-details/issues/01-expand-blank-tag-control-details.md`。
- 人工驗收仍開放：`.scratch/inspection-standard-project-foundation/issues/17-atomic-project-save-and-milestone-acceptance.md` 維持 `ready-for-human`。
- 本次驗證以後端與前端逐檔測試及 `git diff --check` 為準，不依賴整包一次跑完。
