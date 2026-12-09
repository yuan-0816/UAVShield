# 01: 穩定外部上傳工作階段與多網路入口

**What to build:** 檢測人員開啟專案後，可以從回環或自行選擇的私人網路位址取得穩定的外部上傳網址與 QR Code；主畫面重新整理不會換網址，開發模式可實際開啟上傳頁，工作階段期間 Windows 不會進入系統睡眠。

**Blocked by:** None (can start immediately).

**Status:** resolved

- [x] 相同後端程序持續開啟同一檢測專案時，重複開啟工作區、重新整理或關閉主畫面瀏覽器都沿用相同 token。
- [x] 明確關閉專案、切換專案或結束後端時撤銷工作階段，使舊 token 無法再使用。
- [x] 開發模式可從外部入口載入完整上傳頁，不再回傳 `frontend_not_built`。
- [x] 外部入口修正後仍只提供上傳所需能力，不能讀取或代理主要專案 API。
- [x] 系統同時提供 `127.0.0.1` 與所有啟用中的私人 IPv4，並排除公開 IPv4、斷線介面及 `169.254.0.0/16`。
- [x] 部分網路位址無法綁定時，其他合格位址仍可使用，介面能說明不可用的位址。
- [x] 檢測人員可選擇 QR Code 與複製網址使用的位址；改選位址不會更換 token。
- [x] 系統記住最後選擇的可用位址；該位址消失時要求重新選擇，不產生看似可用的網址。
- [x] 工作階段有效時 Windows 保持系統喚醒但允許關閉螢幕；工作階段終止後確實解除要求。
- [x] 自動化驗證涵蓋 token 生命週期、多網卡篩選、部分 bind 失敗、位址選擇、防睡眠邊界，以及同機一般／無痕視窗可開啟相同網址。
- [x] 依工程測試規範保存本票 red-before-green、精準測試與相關回歸測試證據。

## Comments

- 2026-12-09 red：`uv run --project backend pytest backend/tests/test_upload_ingress.py -k "repeated_open or changing_the_displayed or private_ipv4 or system_wake or one_bind_fails or development_ingress" -q` → 6 failed（`create_app()` 尚無 `sleep_inhibitor`、`enumerate_private_ipv4` 不存在、listener 尚無 `endpoints`）。
- 2026-12-09 green：`uv run --project backend pytest backend/tests/test_upload_ingress.py -q` → 31 passed。
- 2026-12-09 green：`pnpm --filter uavshield-frontend vitest run src/components/ExternalUploadQr.test.tsx` → 6 passed。
- 2026-12-09 green：`pnpm --filter uavshield-frontend typecheck` → 通過；`uv run --project backend pyright --project backend` → 0 errors。
- 2026-12-09 e2e：`pnpm --filter uavshield-frontend build` 後執行 `$env:PLAYWRIGHT_PORT=8124; npx playwright test e2e/upload-ingress.spec.ts` → 1 passed。桌面與外部裝置使用兩個獨立 BrowserContext，驗證同機一般視窗可開啟相同固定網址並完成上傳；關閉專案後 token 失效。
- 實作：`UploadSessionRegistry` 同一專案沿用 token；`ThreadedIngressListener` 每個位址獨立 uvicorn server，部分 bind 失敗只標示該位址不可用；`WindowsSleepInhibitor` 以專用執行緒持有 `ES_SYSTEM_REQUIRED`；開發模式在沒有 dist 時由 ingress 提供載入 Vite 上傳路由的頁殼。
