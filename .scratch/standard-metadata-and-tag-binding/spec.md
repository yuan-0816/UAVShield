# 規範版本文號日期與宣告表綁定改善

Status: ready-for-agent

## Problem Statement

第一里程碑已可管理檢測規範、專案資訊欄位、自我宣告表範本掃描同步與專案建立儲存，但有兩處與實際作業對不齊。第一，實際規範只有數發部會銜交通部一套，每個版本都有發布日期、數位韌性字號、交航字號，例如 2.0 對應數位韌性字第1155000517號與交航字第11500099111號，系統卻只存名稱與版本，正式報告未來需要這兩個文號時無處可取。第二，Word 範本的 Tag 已在內容控制項填好，回到專案資訊設定還要手打一次，容易打錯；自我宣告表已有日期選擇控制項，但欄位設定只准文字綁 Tag，日期欄位綁了會被擋；綁錯型別目前不會明確阻擋，容易造成讀取錯誤；重複 Tag 被同步後沒有斷開方式，Tag 保留但想各寫各的時無法處理。

## Solution

在規範版本資訊加發布日期、數位韌性字號、交航字號三個附加資料，啟用前必填，鎖定後只能勘誤，管理與檢視顯示完整，建立與工作區維持名稱加版本，舊資料缺值顯示空白並在啟用時阻擋，專案只記版本身分不複製文字，勘誤即時顯示，報告里程碑再取用。欄位 Tag 改為可用選的，從目前範本未知 Tag 候選依型別過濾選取，文字對純文字，日期對日期選擇，混用不列入候選，掃描與匯入對綁錯列型別錯誤並擋核准與套用該欄。開放日期欄位綁日期選擇控制項，日期時間維持手填，日期匯入空白忽略，無效列錯不擋其他欄。XML 同步旁僅重複 Tag 顯示斷開或重連，編輯模式才能按，斷開只清綁定留 Tag 與文字，斷後算未同步擋確認，匯入多值當衝突選一。

## User Stories

1. As a 維護者, I want to record release date and two document numbers on each standard version, so that future formal reports can cite the official issuance.
2. As a 維護者, I want activation to require name, release date, and both document numbers, so that an active version is always report-ready.
3. As a 維護者, I want locked versions to allow errata on these three fields with immediate display in bound projects, so that typos do not require migration.
4. As a 維護者, I want to pick a Tag from unknown tags scanned from the current template instead of retyping, so that Word-first work does not need double entry.
5. As a 維護者, I want candidates filtered by control type and mismatched bindings blocked with clear type errors, so that wrong bindings cannot cause silent read errors.
6. As a 維護者, I want date fields to bind date-picker controls and import YYYY-MM-DD values, so that declaration dates flow into projects.
7. As a 維護者, I want to disconnect or reconnect repeated Tags beside the XML sync display, so that same-Tag controls can be edited independently when needed.

## Implementation Decisions

### Standard version metadata
- `standard_id` 保留，同一套 v1.0 與 v2.0 共用同一值，版本號只存 `1.0`、`2.0` 不帶 `V`，前端亦不帶 `V`。
- 發布日期以 `YYYY-MM-DD` 保存，兩個文號各自保存完整單行文字並套單行空白整理，整理後空白視為未填。
- 三者不參與 `standard_id` 加 `version` 的正式身分，不屬結構鎖定範圍，鎖定後只能勘誤，勘誤即時顯示不改 `project.json`，已輸出報告不回溯。
- 管理清單與規範資訊檢視顯示完整三者，建立專案與工作區維持名稱加版本。
- 舊草稿或已啟用缺值顯示空白，啟用時阻擋，鎖定後以勘誤補齊。

### Tag selection and type matching
- 欄位設定 Tag 輸入可從目前範本未知 Tag 候選選取，候選先依型別過濾，文字只列純文字，日期只列日期選擇，混用同 Tag 不列入候選，已佔用不出現，無範本或掃描失敗維持手打，手動與選取均過格式與唯一檢查，候選僅列 Tag。
- 只有單行文字、多行文字、日期可設 Tag，日期時間、清單、照片組仍不可設；文字只對純文字控制項，日期只對日期選擇控制項，綁錯在掃描與匯入列型別錯誤，不套用該欄，不阻擋其他有效欄位，確認標準時阻擋。
- 日期匯入以 `YYYY-MM-DD` 整理比較，空白或預留忽略不清除既有值，無效日期列型別錯誤並跳過該欄。

### XML disconnect
- 主要清單該 Tag 的 XML 同步欄位旁提供斷開或重連，僅重複 Tag 顯示，單個不顯示，限編輯模式操作，斷完重掃確認。
- 斷開只移除該 Tag 全部控制項的資料綁定並保留 Tag 與文字，不刪控制項，不動未知 Tag 與非系統 XML；斷後視為未同步擋確認，匯入多值視為衝突需選一。

## Testing Decisions
- 後端 pytest 覆蓋版本啟用必填、舊值空白阻擋、勘誤即時顯示、日期綁定與型別不符阻擋、日期正規化與無效處理、斷開重連與未知保留、冪等與失敗回滾。
- 前端 Vitest 覆蓋 Tag 選取過濾、綁錯標示、未儲存離開警告、狀態文字加顏色；全系統 Playwright 覆蓋建立啟用勘誤、範本掃描選 Tag、日期匯入、斷開重連確認、失敗回滾。
- 所有測試使用隔離暫存檔，不讀寫開發者真實共用設定與專案。

## Out of Scope
- 正式 Word 報告產生與報告範本管理，本階段僅保證文號日期可存可勘誤可即時顯示。
- 測項執行、決策樹、測項證據、圖片編輯器、帳號權限、多人協作、資料庫遷移、自動修補。
- 候選清單顯示附近可見文字與數量，依本次確認僅列 Tag。

## Further Notes
- `CONTEXT.md` 為領域正典，本 spec 不覆寫 ADR；實作需同步更新 `CONTEXT.md` 已寫入之文句與前端 i18n 繁中資源。
- 同 Tag 混用純文字與日期選擇時，先不列入候選並維持未知或型別錯誤，請先在 Word 統一後再選。
