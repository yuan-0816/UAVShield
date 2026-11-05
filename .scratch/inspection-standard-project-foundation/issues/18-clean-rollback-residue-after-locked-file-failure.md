# 18 — 清除檔案鎖定失敗後的回滾殘留

**What to build:** 修正「儲存專案」在目前自我宣告表被 Word 鎖定時的檔案回滾，確保失敗交易不會在宣告表封存區或照片垃圾區留下本次交易產生的副本，同時保留本次待提交照片與宣告表供使用者修正後重試。

**Blocked by:** None

**Status:** resolved

- [x] 以已有正式照片與正式自我宣告表的專案重現：Word 保持開啟目前宣告表，另行暫存照片與宣告表替換後儲存失敗。
- [x] 儲存失敗後，`project.json`、正式照片與目前宣告表內容及路徑維持交易前狀態。
- [x] 儲存失敗不在 `documents/declarations/archive/` 留下本次交易建立的宣告表副本，也不在 `trash/` 留下本次交易建立的照片副本；連續重試失敗亦不得累積殘留。
- [x] 本次 `.pending-photos/` 與 `.pending-declaration/` 暫存仍保留，讓前端未儲存選擇可修正、重試或放棄。
- [x] 回滾涵蓋 Windows 鎖定下「目的端副本已建立、來源刪除失敗」的部分完成狀態，不依賴只有完整 `shutil.move` 成功後才記錄回滾目標。
- [x] 自動化測試覆蓋單次與連續兩次失敗，斷言正式檔、封存區、垃圾區與暫存區全部符合上述狀態；成功替換時的唯一封存與垃圾保留行為不得回歸。
- [x] 受控 Windows 人工清單重新執行儲存交易兩項，並由實際操作者勾選。

## Comments

2026-11-05（受控 Windows 人工驗收）：

- 在正式照片 `uav.front.png` 與正式宣告表 `atomic-customer-a.docx` 已存在時，以 Word 鎖定目前宣告表，前端暫存照片與宣告表替換後執行儲存。
- 前端正確顯示儲存失敗並保留專案名稱、照片與宣告表未儲存選擇；`.pending-photos/` 與 `.pending-declaration/` 各保留 1 檔。
- `project.json`、正式照片與正式宣告表 SHA-256 均與失敗前相同。
- 兩次失敗嘗試在 `documents/declarations/archive/` 留下 2 份正式宣告表副本，並在 `trash/project-information/UAV/` 留下 2 份正式照片副本；副本雜湊分別與目前正式檔相同，證明是失敗交易殘留而非成功歷史。
- 現場尚未清理，第 17 票儲存交易人工項目維持未勾，第 14 項放棄變更驗收暫停。

2026-11-05（代理人修復，TDD）：

- 成因：`shutil.move` 在 Windows 鎖定下會先 `copy2` 成功再 `unlink` 失敗，留下目的端副本；`move_to_trash`／`move_to_archive` 只在完整成功後記錄回滾目標，失敗的副本永遠洩漏。另 `_apply_declaration_files` 把 `OSError` 轉為 `ProjectWriteError`，外層 `except (OSError, ValueError)` 接不到，照片垃圾移動成功後不再回滾。
- 修復：`photos.move_to_trash` 與 `declarations.move_to_archive` 在來源仍存在時刪除目的端殘留副本後重拋；`service.save_project` 新增 `except ProjectWriteError` 回滾照片與宣告；`copy2` 失敗時僅刪除事前不存在的新檔（已存在的鎖定目標保留）；回滾 `shutil.move` 部分完成時，若正式檔已還原則刪除垃圾／封存側重複副本。
- 新增 `backend/tests/test_projects_save_rollback_residue.py` 2 項（先失敗後通過）：模擬封存 `copy2` 成功＋`unlink` 失敗的 Windows 部分狀態，斷言單次與連續兩次失敗皆 `project.json` 不變、正式照片與宣告表位元組不變、`archive/` 與 `trash/UAV` 為空、未產生新正式檔、兩側暫存保留。
- 驗證：新檔 2 項通過；`test_projects_atomic_save` 13 項通過（含成功唯一封存／垃圾保留）；相關逐檔共 87 項通過；Ruff 全過；`pyright src tests` 0 錯誤；`git diff --check` 通過。
- 待實際操作者重驗（未代勾）：以 Word 鎖定目前宣告表重現儲存失敗，確認不殘留且暫存保留；受控 Windows 人工清單儲存交易兩項。

2026-11-05（複審修復，TDD，未代勾人工項）：

- Standards：`test_projects_save_rollback_residue.py` 頂部改為英文 docstring＋`#` 中文夾具說明，補 `make_sdt` 最小 `w:sdt` 與真實 Word 差異（`w:rPr`／`w:lock`／`w:date`／完整 styles／rels；空白旗標 `w:showingPlcHdr` 在 `w:sdtPr`，本夾具刻意省略使控制視為有值）、`write_docx` 最小三件組非 Word 存檔、`_make_png_variant` 1x1 PNG 僅供位元組區分非相機輸出；Ruff RUF002 與 I001 全過。
- 直接測試垃圾側：新增 `test_move_to_trash_partial_move_cleans_destination`，對 `file_transactions.shutil.move` 注入 `copy2` 成功＋`raise OSError`，斷言來源仍存在且位元組不變、`trash/` 無殘留；已在舊 `move_to_trash`（無清理）下驗紅（`trash/` 留 1 檔），共用 helper 後轉綠。
- 預存目的檔邊界：新增前先紅——`test_rollback_keeps_preexisting_placed_file`／`test_rollback_removes_new_placed_file` 因新模組缺失紅，`test_save_keeps_preexisting_orphan_declaration_on_write_failure` 因舊回滾無條件 `unlink` 刪掉 `orphan.docx` 而紅；修復為 `placed: list[tuple[Path, bool]]` 記錄 `copy2` 前 `existed`，`rollback_files` 僅刪 `existed is False`，預存孤兒檔保留，全部轉綠。
- 成功證據（未重複造測試）：封存由 `test_projects_atomic_save.py::test_save_second_promotion_archives_previous_with_unique_name` 斷言（`archive` 長 1、`startswith("current_")`、位元組等於首版，第三版後長 2 且名互異）；垃圾由 `test_projects_photos.py::test_save_replace_promotes_staged_and_trashes_original`（`trash/UAV` 長 1、檔名含 `uav.front`、副檔名 `.png`）與 `::test_save_remove_moves_original_to_trash_and_keeps_values`（`trash/GCS` 長 1）斷言。
- 收斂：新增 `backend/src/uavshield/projects/file_transactions.py`（`move_no_residue` 供 `photos.move_to_trash`／`declarations.move_to_archive` 共用；`rollback_files(placed, moves)` 供照片與宣告回滾共用，含已還原即清重複副本）；`service.save_project` 的 `ProjectWriteError`／`OSError`／`ValueError` 雙側回滾合併為單一 `except`＋`isinstance` 區分重拋；兩 `copy2 existed` 守衛保留 inline 未抽取，理由為照片與宣告的目標計算（`unique_final_name` vs `file_name`）與後續 `placed/consumed` 登記語境不同，抽取反而遮蔽交易順序。
- 驗證：`test_projects_save_rollback_residue` 6 項通過；`test_projects_atomic_save` 13 項通過；`test_projects_*` 七檔共 91 項通過；`uv run --project backend ruff check` 全過、`ruff format --check` 5 檔全過；`uv run --project backend pyright --project backend` 0 錯誤；`git diff --check` 通過。
- 人工兩項仍未勾：首項重現與末項受控 Windows 清單儲存交易兩項，待實際操作者重驗。

2026-11-05（修復後受控 Windows 人工重驗）：

- 使用全新隔離目錄 `C:/Users/user/Documents/UAVShield-manual-acceptance-after-fix` 建立含正式照片與正式宣告表的專案；重驗前 `archive/`、`trash/` 與兩側 pending 均為 0。
- 實際操作者以 Word 鎖定正式 `atomic-customer-a.docx`，在前端變更專案名稱、照片與宣告表後儲存；前端顯示失敗並保留全部未儲存選擇。
- 失敗後 `project.json`、正式照片與正式宣告表 SHA-256 均與基準相同；`archive/` 與 `trash/` 仍為 0，`.pending-photos/` 與 `.pending-declaration/` 各保留 1 檔。
- 實際操作者按「放棄變更」後，畫面恢復正式名稱、照片與宣告表；兩側 pending 皆清為 0，正式三檔雜湊不變，`archive/` 與 `trash/` 仍為 0。
- `docs/controlled-windows-checklist.md` 最後兩項已由實際操作者完成；票券 18 全部驗收通過並結案。
