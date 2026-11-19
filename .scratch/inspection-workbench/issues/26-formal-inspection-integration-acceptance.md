# 26 — 完成正式檢測作業整合驗收

**What to build:** 將所有正式檢測作業能力整合成可從專案總覽完成實際測項檢測的產品流程，建立跨前端、API 與實際專案資料夾的關鍵瀏覽器驗收，並確認正式功能不依賴拋棄式 Prototype。

**Blocked by:** 09 — 完成畫布工具列、自動排列與復原歷史；16 — 完成素材 trash、還原及跨對象複製；18 — 完成非破壞性圖片編輯器；21 — 完成跨檢測對象流程複製與完全覆蓋；23 — 完成 UAV、GCS 與章節進度總覽；25 — 完成外部批次上傳與電腦端即時更新

**Status:** resolved

- [x] 正式專案工作區使用正式檢測作業路由、API 與持久化資料，不匯入 Prototype 元件、假資料或記憶體 store。
- [x] 完成一條真實瀏覽器 vertical tracer：開啟專案、從總覽進入測項、選擇對象、建立共用步驟與至少兩個情境、建立判斷及結果路徑。
- [x] 同一 tracer 加入本機或剪貼簿證據、整理圖組與圖號引用、選擇工具、設定期間與判定並成功完成作業。
- [x] 完成後回到總覽，UAV／GCS 及章節進度依規則更新；重新開啟專案後，畫布、素材、工具、正式判定、鎖定及進度仍一致。
- [x] 驗證已完成作業保持唯讀，重新開啟後可修改並回到進行中，再次完成後恢復鎖定與進度。
- [x] 完成另一條雙 client tracer：建立 QR 工作階段、外部設備切換目的地並批次上傳、電腦端即時收到素材、關閉專案後連結失效。
- [x] 正式流程至少涵蓋一個單一適用對象測項、一個 UAV/GCS 分開測項及一個共同作業案例。
- [x] 驗證工作區在窄畫面工具列可水平捲動，桌面畫面不折行，主要操作及錯誤訊息可存取且使用繁中 i18n。
- [x] 執行受影響後端整合測試、前端逐檔測試、OpenAPI 產生檢查、型別檢查、Lint、Build 與相關 Playwright 測試。
- [x] 確認完整測試未以 Prototype 入口或 Prototype DOM 作為驗收依據。
- [x] 若保留 Prototype 原始檔供歷史比較，正式建置及正式路由不得引用；若移除，僅刪除確認屬於 Prototype 的檔案，不受使用者其他工作樹變更影響。

## Answer

**已實作（分支 `ticket-26`，基於 integration tip `e621ef7`；`git merge integration/inspection-workbench` → Already up to date）**

1. 正式 vertical tracer（commit `871a493`）：新增 `frontend/e2e/formal-inspection-tracer.spec.ts`，兩條測試全部只走正式路由與正式 API（`/projects/workspace`、`/api/inspection-work/*`、專案資料夾），不觸碰 Prototype。
   - 測試一（單一適用對象測項 6.1.1・UAV）：總覽 → 檢測作業 → 選測項；先以未完成內容觸發完成失敗，斷言繁中缺漏分區顯示（完成清單「完成檢測需要至少一個目前參與情境」、工具區「工具狀態尚未確認…」、期間區「尚未設定有效的作業期間」）；窄畫面（480px）斷言工具列 `overflow-x: auto`、`scrollWidth > clientWidth`、捲動到底可點到「完成檢測」，桌面（1280px）斷言 `flex-wrap: nowrap`；建立共用步驟、情境一與情境二（含判斷問題＋兩個選項＋答案、通過與未通過兩條結果路徑）；本機證據＝素材區上傳 PNG（`照片_001`），剪貼簿證據＝圖組內貼上 PNG（`照片_002`），並驗證圖說必填警示（`有照片的圖組必須填寫圖說`）→ 填圖說後消失、排列切雙欄、插入「圖 1」圖號引用；工具選「使用工具＋Wireshark／4.4.5」、自訂期間兩個「取得台北目前整點」、勾選規範條件（作業判定 未通過 → 通過）；完成 → 「完成檢測成功，本作業已鎖定」→ 唯讀斷言（重新開啟鈕出現、完成鈕消失、工具／期間／判定／節點停用、期間鎖定提示）→ 總覽 UAV 1/1、GCS 0/0、章節 1/1 → `page.reload()` 後畫布文字、情境、圖組圖片、圖說、圖號、工具勾選、期間、作業判定與「正式判定：通過」、素材兩張、鎖定全部一致 → 重新開啟 → 可修改回「進行中」→ 再次完成 → 進度恢復 1/1 → 關閉專案。
   - 測試二（UAV／GCS 分開測項 6.1.2 與共同作業案例）：分開模式斷言 UAV／GCS 目標鈕 → UAV 作業以真工具完成 → 切 GCS 作業以 N/A 完成 → 總覽 UAV/GCS/章節皆 1/1 → 切換「UAV＋GCS 共同檢測」（涉及已完成作業需勾選「我已了解切換的影響」）→ 斷言切換後僅共同作業參與、進度回退 0/1 → 共同作業完成 → 三者恢復 1/1 → 重載後保持已完成與鎖定 → 關閉專案。
   - 雙 client tracer 依票證 25 既有 `frontend/e2e/external-batch-upload.spec.ts` 驗收（QR 工作階段、切換目的地、批次部分成功、電腦端即時提示、關閉後連結失效），本票兩次全量執行皆通過。
2. 驗收發現並修正的真實缺陷（commit `a3200ec`）：`frontend/src/api/inspectionWork.ts` 的 `uploadInspectionMaterial` 原本把 `path`／`test_item_id`／`target` 放在查詢字串，但後端 `POST /api/inspection-work/materials/upload` 契約是 multipart Form（router `Form()`、OpenAPI `query?: never`、後端測試以 `data=` 傳遞），實際素材上傳一律 422「輸入資料格式不正確」（tracer 首次實跑在素材區抓到「素材上傳失敗」）。修正為三個目的地欄位一併放進 `FormData`；同步把 `ProjectInspectionWorkMaterials.test.tsx` 對舊查詢字串的契約斷言改為表單欄位斷言。
3. 基線 lint 缺陷修復（commit `1369475`，在 `e621ef7` 即存在，`git diff e621ef7 -- backend` 為空可證與本票變更無關）：
   - `backend/src/uavshield/inspection_work/service.py`：ruff I001 import 排序（`ruff check --fix`）。
   - `backend/tests/test_inspection_work_image_edit.py` 與 7 個前端檔案（`RocDatePicker`、`DeclarationTemplateTab`、`ProjectInspectionWorkFields`×2、`ProjectInspectionWorkScenarioLifecycle.test`、`ProjectToolsTab`、`inspectionActivePath.test`）：`ruff format`／`prettier --write` 修復格式漂移，僅排版無語意變更。
4. Prototype 處置：本工作樹內 `frontend/src`、`frontend/e2e`、`backend/src` 以大小寫不敏感搜尋 `prototype` 零匹配（唯一命中是 tracer 自己的「不觸碰 Prototype」註解）；`routes.tsx` 無 Prototype 路由，正式建置無引用。使用者主工作樹的未追蹤 Prototype 檔案不在本工作樹，未刪除、未修改；`prototypes/word-report-generation.prototype.html` 為與本域無關的既追蹤檔案，維持原狀。
5. 驗收判斷（不削弱測試的前提下）：
   - 自動存檔等待改以「先註冊 `PUT /api/inspection-work/work` 回應再執行編輯」（helper `saveAfter`）：本機存檔往返可能快於存檔標籤的第一次檢查，只看狀態標籤會漏掉「未儲存 → 儲存中」瞬間窗口。
   - antd 的 button 型 Radio 與 Segmented 把 input 藏成零尺寸，Playwright 點不到，改點包住 input 的可見標籤（`label.ant-radio-button-wrapper`、`.ant-segmented-item-label`）。
   - 完成缺漏依修正位置分區顯示（工具、期間缺漏不在完成清單內），斷言依實際分區撰寫。
   - 期間鎖定提示實際字串為 `inspectionPeriod.locked`＝「已完成作業的期間已鎖定，須先重新開啟作業後才能修改期間。」（與 `errors.inspectionPeriod.locked` 文案不同）。

**驗證（實際執行與結果）**

| 項目 | 指令 | 結果 |
| --- | --- | --- |
| 後端整合測試 | `uv run --project backend pytest backend -q` | 通過（exit 0，全部用例 100%） |
| 前端逐檔測試 | `pnpm --filter uavshield-frontend exec vitest run <單檔>` × 52 | 51 檔首輪通過；`ProjectCreatePage.test.tsx` 首輪 3 例 5 秒逾時（機器負載浮動，依 `docs/engineering/testing.md` 與 `.scratch/test-infra-flake/issues/01` 歸類），空閒單檔重跑 8/8 通過 → 52/52 |
| OpenAPI 產生檢查 | `pnpm api:types:check` | 通過（exit 0，`generated.ts` 與實際 OpenAPI 一致） |
| 型別檢查 | `pnpm typecheck`（pyright + tsc；修改後重跑） | 通過（pyright 0 errors；`tsc --noEmit` 無錯誤） |
| Lint | `pnpm lint`（ruff check/format + eslint + `prettier --check .`） | 全綠（含上列基線修復） |
| Build | `pnpm build` | 通過（exit 0；僅既有 chunk size 警告） |
| Playwright 全量 | `pnpm test:e2e` 第 1 次 | 32 passed / 2 failed：本票 tracer 一次套件負載下 5 秒逾時浮動（同批浮動類）、`project-atomic-save` 儲存失敗回滾測試 |
| Playwright 全量 | `pnpm test:e2e` 第 2 次 | 33 passed / 1 failed：本票兩條 tracer 與雙 client tracer 全過，僅 `project-atomic-save` 失敗 |
| `project-atomic-save` 判定 | 單獨重跑 → 失敗；另以 `git worktree add --detach <temp> e621ef7`（基線）`pnpm install`＋`pnpm build`＋單跑該檔 | 基線以相同斷言（`project-atomic-save.spec.ts:329`）失敗：project.json 於首次載入工作區時被既有惰性 `_ensure_works` 寫入 `inspection_work` 與 `inspection_period`，與存檔前快照不同 → 既有問題、非本票引入，未在本票修改（超出本票範圍，建議另開票追蹤）；基線 worktree 已移除 |
| Prototype 檢查 | 大小寫不敏感搜尋 `frontend/src`、`frontend/e2e`、`backend/src` | 零匹配（除 tracer 自述註解）；正式路由與建置無引用 |
| 合併 | `git merge integration/inspection-workbench` | Already up to date（integration tip 即 `e621ef7`） |
