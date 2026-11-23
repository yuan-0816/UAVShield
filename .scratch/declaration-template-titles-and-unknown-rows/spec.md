# 自我宣告表標題辨認與未知 Tag 進表

Status: resolved

## Problem Statement

維護者在 Word 中製作自我宣告表範本時，會替每個內容控制項填寫標題，方便在文件中辨認是哪個欄位。但目前在系統的範本掃描結果看不到標題，只能靠 Tag 對照，遇到多個外觀相似的欄位時很難確認哪個控制項才是要處理的對象。

未知 Tag 目前只出現在「文件問題」區域，一個 Tag 一行文字，看不到型別、數量、同步狀態與附近文字。當維護者剛開始製作範本、專案資訊欄位還沒建好時，看到的是一整串未知 Tag，卻沒有任何表格資料可以核對，也很難從中判斷該新增哪些欄位。

欄位設定新增或編輯時，顯示名稱與 Tag 必須分別手打。Word 裡其實已經有標題與 Tag，重打一次既費工又容易打錯，而且錯了要等到掃描才發現。

另外，維護者選 Tag 的候選清單目前只包含未知 Tag，已存在欄位使用的 Tag 不會出現，維護者無從得知某個 Tag 已被哪個欄位佔用。

## Solution

掃描時一併讀取每個內容控制項的標題並顯示在主表格的新增欄位，讓維護者不必開 Word 就能辨認控制項。標題只用於顯示與帶入，欄位對應一律以 Tag 為準。

未知 Tag 併入主表格，欄位名稱顯示「未定」，型別、預期與實際數量、XML 同步狀態、附近文字照常呈現，仍列為阻擋確認的錯誤。空白 Tag 維持不進主表，改在文件問題區域顯示附近可見文字與標題以便定位。

欄位設定的 Tag 候選改成涵蓋目前範本所有可綁定的控制項（含已知、未知與歷程 Tag 狀態），並在選取顯示名稱時可從全部控制項標題中挑選：選到有 Tag 的控制項就自動帶入該 Tag，同標題對到多個不同 Tag 時由使用者手動選擇，選到沒有 Tag 的控制項只帶入顯示名稱並讓 Tag 保持空白。

## User Stories

1. As a 維護者, I want each scanned content control to show its Word title, so that I can recognise which control I am looking at without opening Word.
2. As a 維護者, I want unknown Tags to appear as rows in the main scan table, so that I can check their type, count, sync state and nearby text like any other row.
3. As a 維護者, I want unknown Tag rows to show 「未定」 as the field name, so that I can tell at a glance that no catalog field owns them yet.
4. As a 維護者, I want unknown Tag rows to keep blocking template approval, so that a template never gets approved while some controls map to no field.
5. As a 維護者, I want blank-Tag controls to stay out of the main table and appear in the document issues area with nearby text and title, so that I can find and fix them in Word.
6. As a 維護者, I want the title column to list every distinct title when several controls share one Tag, so that I can see all the wording used for that Tag.
7. As a 維護者, I want rows for defined fields that are missing from the document to show an empty title, so that I do not mistake a placeholder for real document content.
8. As a 維護者, I want picture, rich-text, checkbox and other unsupported controls to stay completely out of the scan list, so that decorative images in my template never block approval.
9. As a 維護者, I want the field display-name input to offer every scanned control title, so that I can reuse the wording I already wrote in Word.
10. As a 維護者, I want choosing a title that has a Tag to fill the Tag field automatically, so that I do not have to type the same value twice.
11. As a 維護者, I want to be prompted to choose when one title maps to several different Tags, so that the system never silently picks the wrong one.
12. As a 維護者, I want choosing a title with no Tag to fill only the display name, so that the result is not a field bound to nothing.
13. As a 維護者, I want to edit the display name after choosing a title, so that the final wording stays under my control.
14. As a 維護者, I want the title picker available when editing an existing field as well as when adding one, so that renaming follows the same flow.
15. As a 維護者, I want the Tag candidate list to hide Tags already used by catalog fields (except my own current Tag while editing), so that I can only choose from available Tags.
16. As a 維護者, I want the Tag candidate list to keep filtering by field type, so that date fields only offer date-picker Tags and text fields only offer plain-text Tags.
17. As a 維護者, I want a fallback to manual typing when there is no template or scanning fails, so that field editing is never blocked by a broken template.
18. As a 維護者, I want the scan to keep working when the template contains unsupported controls, so that one decorative image does not hide the whole result.
19. As a 維護者, I want the title shown for repeated Tags from the customer's filled-in document to stay irrelevant to import mapping, so that renaming a title in Word never breaks an existing project.
20. As a 維護者, I want the scan table title column to update on every rescan, so that it always matches the currently saved Word file.

## Implementation Decisions

### 掃描結果資料形狀

- 每個掃描控制項新增標題欄位，來源為 Word 內容控制項的標題屬性（`w:alias`），可為空。
- 主表格新增「標題」欄。單一 Tag 對到多個控制項時，標題欄列出所有相異非空白標題，以固定分隔符連接；全部為空則顯示空白。
- 列仍以 Tag 彙總，一個 Tag 一列；不同 Tag 即使標題相同也各自成列。
- 每列另記錄 `first_seen_order`：同 Tag 取文件中所有控制項的最小出現序號，供匯入預覽照文件順序排序使用；欄位已定義但文件找不到的缺漏列為空。
- 缺漏列（欄位已定義但文件找不到控制項）標題為空。
- 只有純文字與日期選擇控制項進入契約；圖片、Rich Text、核取方塊、下拉等其他型別維持完全忽略，不進表格也不產生問題。

### 未知 Tag 進入主表格

- 未知 Tag 除了原有的 `unknown_tag` 問題外，同時產生一列主表格資料：欄位名稱以固定的「未定」字樣呈現，Tag、型別、實際數量、同步狀態、文字狀態、附近文字照常計算。
- 未知 Tag 的列狀態一律為錯誤，確認標準仍被阻擋，行為與現行問題清單一致。
- 未知 Tag 若同時有重複控制項，仍須依現行重複 Tag 規則處理（未同步即錯誤）；因為沒有欄位歸屬，不提供建立或更新 XML 同步的動作。
- 空白 Tag 不產生主表格列，僅保留 `blank_tag` 問題，並在問題項目中附上附近可見文字與標題清單。
- 問題項目的資料形狀需能承載多個控制項的補充資訊（至少附近文字與標題），供前端在問題區域顯示。

### 欄位設定的候選來源

- Tag 候選與標題候選都改為由掃描結果推導，不再只讀 `unknown_tag` 問題。
- Tag 候選依欄位型別過濾：單行文字與多行文字只列純文字控制項，日期只列日期選擇控制項；混用同一 Tag 的型別不列入。
- 已存在於目錄中的 Tag（目前 Tag 與歷程 Tag）不再列為候選並從清單中隱藏；例外是正在編輯的欄位自己的目前 Tag 仍保留顯示；後端整體驗證保留作為寫入前的安全網。
- 標題候選列出目前範本所有可綁定控制項的標題（含已知與未知、含重複），去重後排序；沒有 Tag 的控制項標題也在其中。標題的所有關聯 Tag 都被別的欄位佔用時隱藏該標題；無 Tag 標題永遠顯示；同標題多 Tag 剩下未被佔用的照常進入選擇；正在編輯的欄位自己的目前 Tag 視為可用而不觸發隱藏。
- 選取標題後：該標題只對應一個 Tag 時自動帶入；對應多個相異 Tag 時跳出選擇，選項同時顯示標題與 Tag；對應的 Tag 為空時只帶入顯示名稱。
- 顯示名稱在選取後仍可自由編輯，兩者非連動。
- 沒有範本或掃描失敗時，標題候選與 Tag 候選皆不可用，輸入退回純手動，不影響其他驗證。

### 錯誤呈現

- 候選載入或掃描失敗的錯誤須顯示在觸發操作的彈出視窗內，不得只顯示於會被遮住的頁面。
- 所有新增文案使用繁中語系資源，不得硬編碼於元件中。

## Testing Decisions

- 好測試只驗證外部行為：掃描輸出的資料、掃描畫面看得到的欄位與文字、欄位設定的候選內容與帶入結果，不驗證內部函式呼叫或 XML 走訪細節。
- 後端以既有的範本掃描測試為先例，使用真實 Word 輸出形狀的 DOCX 夾具；若手工夾具與 Word 行為不同（例如標題屬性位置），須在夾具旁註明差異。
- 覆蓋：標題讀取（含空標題）、同 Tag 多標題全部列出、未知 Tag 產生主表格列且仍擋確認、空白 Tag 不產生主表格列但問題帶附近文字與標題、圖片與其他不支援型別完全不產生列或問題、缺漏列標題為空。
- 前端以既有範本頁與專案資訊頁測試為先例，覆蓋：表格標題欄顯示、未定欄位名稱、問題區顯示附近文字與標題、標題候選列出全部控制項、選標題自動帶 Tag、同標題多 Tag 跳出選擇、無 Tag 只帶名稱、被佔用 Tag 直接隱藏且自己的目前 Tag 保留、全部關聯 Tag 被佔用的標題隱藏、無範本時退回手動。
- 全系統流程以既有自我宣告表範本 E2E 為先例，覆蓋一次完整作業：在 Word 製作的範本上有標題與未知 Tag、掃描後於主表格看到未定列與標題、到專案資訊從標題選取建立欄位、回範本頁重掃不再有未知 Tag、確認標準成功。
- E2E 若需寫入範本檔，須先複製夾具為工作複本再操作，不得直接改寫共用夾具。

## Out of Scope

- 客戶填妥的自我宣告表匯入預覽是否顯示標題；標題只用於範本製作與欄位設定，匯入仍以 Tag 對應。
- 由標題反推或自動建立專案資訊欄位；建欄位仍在專案資訊設定中由使用者操作。
- 圖片內容控制項的任何支援、上傳或匯入。
- 內容控制項標題的寫入、批次修改或由系統產生；維護者仍在 Word 中自行填寫。
- 已鎖定版本的規範、專案資料格式、報告產生功能。

## Further Notes

- `GLOSSARY.md` 已同步更新「自我宣告表內容控制項製作」「自我宣告表標籤比對」「未知自我宣告表標籤」與新增的「自我宣告表內容控制項標題」條目；ADR-0028 記錄標題僅供辨認、不參與對應的決策。
- 現行 Tag 候選只列未知 Tag 的行為由本規格取代，不保留舊行為的相容分支。
- 2026-11-04 後續規格 `.scratch/editor-ux-and-template-status/spec.md` 取代本規格中「空白 Tag 不進主表格」及「在表格下方問題區顯示」的行為；現行前端將空白 Tag 問題補成主要清單錯誤列，不保留舊顯示路徑。
