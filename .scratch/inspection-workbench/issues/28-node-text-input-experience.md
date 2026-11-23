# 28 — 修復節點文字輸入體驗（本地輸入、注音組字防護、存檔不停用）

**What to build:** 依偏離報告 `.scratch/inspection-workbench/ui-review-vs-prototype.md` 第二節根因二與票 B 規格，修復操作節點與判斷節點的文字編輯體驗。三個疊加根因：

1. **每鍵重繪**：`ProjectInspectionWorkTab.tsx:1541-1556` 每個字元都走 `editNodeText → setStructure`，整張畫布每鍵重繪。改為節點本地狀態編輯、失焦（或組字結束後的離散時機）才提交到結構快照，走既有自動儲存排程。
2. **存檔期間 `disabled`**：`commandsBlocked = phase !== "saved"`（`ProjectInspectionWorkTab.tsx:963`）→ `disabled`（`InspectionWorkCanvas.tsx:1845、551`），失焦存檔期間點回文字框打不出字。存檔期間不得停用「編輯中」的文字控制項。
3. **無注音組字防護**：全專案 grep 不到任何 `onCompositionStart/End`，且 `onSelect → trackCursor` 在組字期間持續讀 `selectionStart`（`InspectionWorkCanvas.tsx:557、347-359`）。補組字事件防護：組字期間不中斷輸入、不重設游標、不觸發提交。

**驗收標準:**

- [x] 注音中文連續輸入不卡頓、不中斷、游標不跳（模擬 composition 事件的測試）
- [x] 打字過程不會每鍵重繪整張畫布（本地狀態 + 失焦提交）
- [x] 自動儲存進行中，正在編輯的文字框仍可繼續輸入
- [x] 失焦後仍依統一自動儲存協調器保存，四種儲存狀態顯示不變
- [x] 受影響 Vitest 逐檔通過、`pnpm typecheck` 通過

**Blocked by:** None — can start immediately.

**Status:** resolved

## Answer

**做了什麼**（三個疊加根因全部修復，改動集中於 `InspectionWorkCanvas.tsx` 與 `ProjectInspectionWorkTab.tsx`）

1. 每鍵重繪整張畫布 → 節點本地狀態 + 失焦提交（commit `015b94a`）
   - 新增 `useNodeTextDraft` hook 與 `NodeTextInput` 元件：操作、結果、共用步驟 textarea 與判斷問題／選項輸入框在元件內維護草稿。打字只重繪該輸入框本身，失焦時才把整段文字一次提交到結構快照，再走既有 `commitNodeText` → 統一自動儲存排程與 undo burst 記錄；欄位／圖組的插入與移除仍走離散提交。
   - `editQuestion`、`editOptionText` 改為同步寫入 `structureRef`（與 `editNodeText` 既有模式相同），讓「提交 + 失焦」在同一個事件內完成時不會讀到舊結構而漏掉排程。
2. 存檔期間文字框被停用 → 文字控制項只受 `locked` 控制（commit `e27fdd6`）
   - `TextEditData`、`ScenarioData`、`DecisionData` 新增 `textBlocked`：textarea、欄位值輸入、判斷問題／選項、情境名稱輸入框在 unsaved / saving / failed 期間保持可輸入，只有已完成作業（`locked`）才停用；按鈕、選單與結構命令維持原本完整的 `commandsBlocked`。
3. 無注音組字防護 → `onCompositionStart` / `onCompositionEnd` 護欄（commit `564cf13`）
   - 組字期間不提交、不排程儲存、不讀取選取游標（`onSelect` 的 `trackCursor` 跳過）；組字中到來的失焦延後到 `compositionend` 才提交，候選視窗與游標不會被打斷或重設。

**行為變更**

- 流程問題數量與節點紅色標記改為失焦提交後更新（原本逐鍵即時）：結構快照不再逐字元更新，`ProjectInspectionWorkFlowProblems.test.tsx` 兩個案例改為失焦後斷言，與新的提交時機一致。
- 組字結束但未失焦仍不排程保存，符合 spec「連續輸入只更新本機狀態、失焦或 Tab 後保存」；四種儲存狀態（未儲存／儲存中／已儲存／儲存失敗）顯示與失敗保留本機內容、重新儲存的行為不變。
- 未納入本票範圍（不在偏離報告根因引用的行號內）：圖說輸入與作業備註仍為逐鍵頁級狀態。

**驗證（逐檔執行與結果）**

| 項目 | 命令 | 結果 |
| --- | --- | --- |
| 新測試 | `pnpm --filter uavshield-frontend exec vitest run src/pages/ProjectInspectionWorkTextInput.test.tsx` | 通過 6/6（本地狀態不重繪畫布、組字期間失焦延後提交、組字不排程保存、判斷問題組字、儲存中與失敗後仍可輸入） |
| 受影響逐檔 | `vitest run <各檔>`：Canvas、Decision、Fields、Figures、FlowProblems、ScenarioLifecycle、Completion、Tab、Materials、Judgment、Period、Mode、Copy、CanvasToolbar、ImageEditor、TabNavigation、autosave | 逐檔全數通過（合併前後各跑一批；期間 3 次 5 秒逾時為已知整包負載 flake，單檔重跑皆通過） |
| 型別檢查 | `pnpm typecheck` | 通過（pyright 0 errors，`tsc --noEmit` 無錯誤） |
| Lint | `pnpm --filter uavshield-frontend exec eslint <本次修改檔>` | 通過；`prettier --check` 在基線即對這些檔案失敗（既有 drift），未整檔重寫以避免與平行票衝突 |
| 合併 | `git merge integration/inspection-workbench`（tip `c3ce3be`） | 無衝突；合併後重跑 Tab、TextInput、Canvas、Decision 皆通過 |
| E2E | `pnpm test:e2e` | 未執行（整合分支為綠，依指示跳過；本次改動由逐檔 Vitest 覆蓋） |

## Addendum — code review 2 修正（第 1、4 項）

- **草稿機制擴到整個工作台文字輸入**：`useNodeTextDraft` 從 `InspectionWorkCanvas.tsx` 抽出為共用模組 `inspectionTextDraft.ts`，另加 `draftInputProps` 讓原生 `input` 與 antd `Input` 共用同一組 value／onChange／onBlur／composition 處理，不再各自複製。原本逐鍵提交的五個控制項改接本地草稿：情境名稱（`ScenarioFrameNode`）、畫布欄位 token 值（新元件 `FieldTokenValueInput`）、管理欄位面板值（`FieldRow`）、圖說（新元件 `FigureCaptionInput`）、作業備註（新元件 `NoteInput`）。打字只重繪該輸入框本身，失焦才提交一次並走既有自動儲存；組字中到來的失焦照舊延後到 `compositionend`。`onCommit` 改回傳已提交文字，備註用它排程保存，避免同一個事件裡讀到上一次渲染的值。
- **同一個 tick 內的「提交＋保存」不再讀到舊結構**：`renameScenario`、`fieldValueInput` 改為經 `updateStructure` 同步寫入 `structureRef`，`commitScenarioRename`、`commitFieldValues` 改讀 `structureRef.current`。`updateStructure` 同時取代全檔散落的 `structureRef.current = next; setStructure(next)` 配對（`editQuestion`、`editOptionText`、`editNodeText`、`updateFigureGroups`、`applyWorkUpdate`、`adoptStructureCommand`、`restoreFromHistory`、`moveNodes`、`deleteCommonStep`、`reorderOption`、`answerDecision`、衝突合併路徑），結構寫入只剩一條路徑。
- **行為變更（規範張力，供審查判斷）**：欄位值的同作用範圍同步由「逐鍵」改為「失焦提交後」——spec.md:304「任一位置變更後同一作用範圍立即同步本機值」與 spec.md:346「文字於失焦或 `Tab` 後保存」互相拉扯，本修正依本票既定的草稿模型取後者。連帶調整：`ProjectInspectionWorkFields.test.tsx` 的「立即同步」案例改為失焦後同步；`ProjectInspectionWorkTab.test.tsx` 與 `ProjectInspectionWorkCopy.test.tsx` 中「打字後立即出現未儲存／停用複製」的斷言改為失焦後成立（複製案例以 `holdWorkPut` 讓保存保持在途）。
- **審查清單**：已合規（本地草稿＋組字護欄）——節點 textarea 與判斷問題／選項（本票原案）、情境名稱、畫布欄位值、面板欄位值、圖說、作業備註。維持原樣——新增／重新命名／刪除欄位對話框名稱（本地狀態，Enter 由 rc-input 的 `isComposing` 護欄擋下）、素材描述（本地草稿＋按鈕送出）、素材回收區搜尋（只篩選不提交）、期間欄位（antd DatePicker 離散值）、圖片編輯器數值欄位（數值草稿，無組字提交）。
- **驗證**：`ProjectInspectionWorkTextInput.test.tsx` 新增 4 例（情境名稱與備註各自「打字不重繪畫布＋失焦保存」與「組字中失焦不保存」）、`ProjectInspectionWorkFields.test.tsx` 新增 2 例組字、`ProjectInspectionWorkFigures.test.tsx` 新增 1 例圖說組字，全部先紅後綠；`pnpm typecheck` 與 eslint 於每次提交前通過。
