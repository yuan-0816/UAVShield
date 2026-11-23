# 24 — 建立受限 QR Code 外部上傳入口

**What to build:** 讓檢測人員在專案開啟期間取得 QR Code 與可複製連結，使同一區域網路的其他設備只能向本次專案的合法測項及檢測對象上傳素材，而不暴露主要本機後端能力。

**Blocked by:** 03 — 支援分開檢測與 UAV＋GCS 共同檢測；15 — 完成大型批次上傳與檔案室同步

**Status:** resolved

- [x] 在實作前新增 ADR，記錄受限 ingress 與既有 loopback-only 後端的邊界、綁定位址、Windows 防火牆行為、token 生命週期及禁止端點。
- [x] 主要 FastAPI 與所有專案、規範、設定及檔案管理 API 繼續只監聽回環位址。
- [x] 每次成功開啟專案建立新的高熵工作階段 token；QR Code 與複製連結使用同一網址，不另要求驗證碼。
- [x] 關閉專案、開啟另一專案或退出後端時立即撤銷 token；重新開啟同一專案取得新連結。
- [x] 工作階段 token 只存在程序記憶體，不寫入專案成為永久憑證。
- [x] 外部頁只列出本專案目前範圍內可上傳的測項與啟用檢測對象，不回傳專案路徑、既有素材內容或其他專案資料。
- [x] 上傳目的地由後端以測項及作業 ID 驗證；不存在、已停用或已離開範圍的目的地拒絕上傳。
- [x] 外部入口只提供上傳所需能力，不能瀏覽、下載、修改或刪除既有素材，也不能接受任意檔案路徑。
- [x] 外部單檔上傳重用本機素材的串流、內容分類、命名與原子提交服務。
- [x] 安全測試驗證有效、過期、錯誤專案 token、路徑注入、禁止讀取及主要後端區域網路不可達。
- [x] 瀏覽器或雙 client 測試可透過 QR 工作階段向指定作業上傳一個素材並在正式專案中讀回。

## Answer

### 實作前的 ADR

`docs/adr/0035-restricted-lan-upload-ingress.md`（第一個 commit，先於任何 ingress 程式碼）記錄威脅邊界（能做／不能做）、綁定位址（偵測到的 LAN IPv4，非 `0.0.0.0`，偵測失敗退回回環）、Windows 防火牆行為（不建立規則、入站被擋只影響其他設備）、token 生命週期（每次開啟專案的高熵 session、關閉／切換／退出撤銷、只存程序記憶體）與明確禁止的端點。未修改 ADR 0015。

### 關鍵路徑

- 後端新模組 `backend/src/uavshield/upload_ingress/`：
  - `sessions.py`：`UploadSessionRegistry`（`secrets.token_hex` 產生 session id 與 token、`hmac.compare_digest` 驗證、單一作用中工作階段、同一專案持續開啟期間保留 token 使背景重複查詢不會使 QR 失效、`revoke` 立即停止監聽）。
  - `listener.py`：`detect_lan_ip()` 與 `ThreadedInressListener`（背景執行緒跑 uvicorn，專案開啟時啟動、最後工作階段撤銷時停止）；`ingress_port_from_environment()`（主要埠 + 1，`UAVSHIELD_INGRESS_PORT` 可覆寫）。
  - `app.py`／`router.py`／`service.py`：第二個 FastAPI 應用，只有 `GET /upload/api/destinations` 與 `POST /upload/api/materials`（`X-Upload-Token` 標頭）；`/` 與 `/upload` 只回上傳頁 index、`/assets` 靜態，其餘 404；`docs_url`／`openapi_url` 關閉。
  - `events.py`：`UploadEventInbox`，上傳成功後同程序發布 `MaterialUploadedEvent`，ingress 從不直接連線或推播到瀏覽器（即時事件端點屬 ticket 25）。
  - `service.py` 重用 `InspectionWorkService.upload_material`（串流寫入、內容分類、命名、原子提交與專案序列鎖），目的地由 `_locate` 以測項 ID 作業 ID 驗證。
- `main.py`：`create_app(ingress_listener_factory=...)` 組裝共用 registry／inbox／ingress app；`serve()` 改用 `create_app_with_ingress` factory，仍以 `LOOPBACK_HOST = 127.0.0.1` 啟動主要後端。
- 主要 loopback API 新增：`GET /api/projects/upload-session`（回傳 QR 與複製共用的同一網址，無工作階段 404、監聽未啟動 503）與 `POST /api/projects/close`（撤銷）；`POST /api/projects/open` 成功時建立工作階段。
- `openapi.py` 的 `build_openapi_document()` 把 ingress router 併入產生文件（涵蓋兩邊契約），`pnpm api:types` 重新產生 `frontend/src/api/generated.ts`。
- 前端：
  - `frontend/src/components/ExternalUploadQr.tsx`：工作區「外部上傳」按鈕與 Modal（antd QRCode、同一網址文字、「複製連結」剪貼簿按鈕、失效提示），插入 `ProjectWorkspacePage`。
  - `frontend/src/pages/ExternalUploadPage.tsx` 與路由 `/upload`：外部頁以原生 select 列出測項與啟用檢測對象、單檔上傳、逐次結果提示。
  - `frontend/src/api/uploadIngress.ts`、`api/projects.ts`（`fetchUploadSession`／`closeProject`）；`WorkspaceLoader` 在工作區卸載時呼叫 close，使離開專案立即撤銷。
  - 使用者字串全部在 `frontend/src/i18n/zh-TW.ts`（`externalUpload`、`projectWorkspace.qrUpload`、`errors.uploadIngress`、`errors.projects.uploadSession*`）。

### 驗證命令與結果

- `uv run --project backend pytest backend/tests/test_upload_ingress.py` → **21 passed**（有效 token 串流上傳並由主要 API 讀回、缺／錯／已撤銷 token 401、範圍外目的地 404／409、路徑注入拒絕、禁止列舉與下載、路由白名單、關閉立即失效、token 不落盤、合併 OpenAPI 契約、真實 socket 監聽啟停、`serve()` 只綁 `127.0.0.1`）。
- `uv run --project backend pytest backend` → **434 passed**（含併入的 ticket 06／16 測試）。
- `pnpm typecheck` → pyright `0 errors`、前端 `tsc --noEmit` 無錯誤。
- `pnpm lint:backend`（ruff check + format --check）→ 通過；`pnpm --filter uavshield-frontend lint`（eslint）→ 通過。
- `pnpm api:types:check` → exit 0（`generated.ts` 無 diff）。
- Vitest 逐檔：`ExternalUploadPage.test.tsx` 3 passed、`ExternalUploadQr.test.tsx` 2 passed、`ProjectWorkspaceUploadClose.test.tsx` 1 passed；回歸 `ProjectWorkspacePage`／`ProjectWorkspaceNavigation`／`ProjectOpenPage` 共 20 passed（合併後亦重跑）。
- Playwright：`pnpm --filter uavshield-frontend exec playwright test e2e/upload-ingress.spec.ts` → **1 passed**（雙 client：工作區取得 QR 網址、第二個瀏覽器經 ingress 上傳一個素材、主要專案 API 讀回 `照片_001`、關閉專案後連結失效）；回歸 `e2e/project-open-save.spec.ts` 與 `e2e/unsaved-navigation-guard.spec.ts` → 5 passed。未執行完整 `pnpm test:e2e`（依指示跳過）。

### 註記

- 已依流程將 `integration/inspection-workbench`（2da6cd3，含 ticket 06／16）併入本分支；唯一衝突 `frontend/src/api/generated.ts` 以重新執行 `pnpm api:types` 解決，併入後重跑上述驗證。
- token 生命週期語意：每次「開啟專案」動作（關閉後重開、切換到另一專案）都取得新 token；同一專案持續開啟期間，工作區背景重新查詢 `open` 不重新鑄造 token，避免已顯示的 QR 立即失效（記錄於 ADR 0035）。
- 既有環境問題：`pnpm --filter uavshield-frontend format:check` 在整合基準 9293c0e 就對未修改檔案（例如 `src/theme.ts`）回傳失敗，與本票無關；本票新增與修改的檔案均已執行 `prettier --write`。
