# 01 — 建立可執行的本機應用程式骨架

**What to build:** 讓使用者可在 Windows 本機啟動 UAVShield，從繁體中文首頁進入建立專案、開啟專案、檢測規範管理與專案資訊設定；同一時間只顯示一個主要工作區，並建立後續功能共用的前後端契約與驗證基線。

**Blocked by:** None — can start immediately.

**Status:** resolved

- [x] 開發模式可分別啟動 React 前端與只監聽回環位址的 FastAPI 後端，首頁四個入口皆可導向對應的空白工作區。
- [x] 生產模式由 FastAPI 以同源方式提供已建置的前端資產，重新整理任一前端路由仍可正常載入。
- [x] 健康檢查可回報服務狀態，前端 API 型別由 FastAPI OpenAPI 產生，前後端不得各自維護重複契約。
- [x] 所有可見文字均來自繁體中文語系資源；狀態不得只以顏色表達，且頁面不以大量無意義卡片或說明文字排版。
- [x] 前後端的格式、靜態檢查、型別檢查、單元測試與 Playwright 基本冒煙測試均可由專案命令執行並通過。

## Comments

2026-10-28：

- 後端位於 `backend/`，FastAPI 只綁 `127.0.0.1`，`/api/health` 回報狀態；生產模式由同源提供 `frontend/dist` 並對前端路由回退 `index.html`。
- 前端位於 `frontend/`，首頁四個入口各自導向空白工作區；所有可見文字來自 `zh-TW` 語系資源，後端狀態同時以文字與顏色呈現。
- `pnpm api:types` 由 FastAPI OpenAPI 產生 `frontend/src/api/generated.ts`，錯誤封包由後端 `ApiError` 模型定義。
- 驗證：`pnpm verify` 通過，包含 Ruff、Prettier、ESLint、Pyright、TypeScript、9 個 pytest、4 個 Vitest、2 個 Playwright 測試，以及 OpenAPI 型別漂移檢查。
