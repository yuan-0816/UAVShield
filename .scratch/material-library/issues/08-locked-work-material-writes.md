# 08: 已鎖定作業的素材寫入在後端擋下

**What to build:** 規格要求「已鎖定的作業不能改素材」。前端已停用相關操作，但 API 本身沒有檢查，繞過畫面仍可改。這張票在後端把已完成的作業擋在所有素材寫入之外：上傳、編輯描述、確認遺失、移入回收區、還原、永久刪除、複製到其他檢測對象作業。讀取、掃描與檢視維持可用；作業重新開啟後寫入恢復。

**Blocked by:** None (follow-up of ticket 03)

**Status:** resolved

- [x] 作業狀態為已完成時，上傳素材回傳 409 `inspection_work_completed`。
- [x] 編輯描述、確認遺失、移入回收區、還原、永久刪除、複製在已完成作業上都回傳同一個錯誤。
- [x] 已完成作業仍可列出素材、掃描與檢視內容。
- [x] 作業回到進行中後，同樣的寫入操作恢復正常。
- [x] 前端不需要改動：它已用同一組錯誤碼顯示鎖定原因。

## Answer

commit 見 `main` 的「enforce the locked work on material writes」。素材服務的每個寫入方法在解析作業後呼叫既有的
`require_editable`，因此同一個 `inspection_work_completed` 錯誤與前端文案一併沿用。測試在
`backend/tests/test_inspection_work_materials.py`：

- `test_material_mutations_are_blocked_once_the_work_is_completed`（七種寫入各自 409、讀取仍 200）
- `test_material_mutations_resume_after_the_work_reopens`

驗證：`uv run --project backend pytest` 跑素材相關六個測試檔與 `test_upload_ingress.py`，71 passed；
`ruff check` 與 `ruff format --check` 通過。
