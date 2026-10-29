# UAVShield

無人機資安檢測專案管理工具。Windows 單機瀏覽器應用程式，後端只監聽回環位址。

## 環境需求

- Node.js 24 LTS 與 pnpm
- uv（會依 `backend/pyproject.toml` 使用 Python 3.14）

## 安裝

```powershell
uv sync --project backend
pnpm install
pnpm --filter uavshield-frontend exec playwright install chromium
```

## 開發模式

開兩個 PowerShell 視窗，分開跑，分開停。視窗一：

```powershell
pnpm dev:api
```

視窗二：

```powershell
pnpm dev:web
```

- 前端：<http://127.0.0.1:5173>
- 後端：<http://127.0.0.1:8000>
- Vite 將 `/api` 代理至後端，前後端分開啟動。
- 要停就在各自視窗按 Ctrl+C。不要用會一次開兩個的 `pnpm dev`，
  它在 Windows 下 Ctrl+C 常常只停外層，裡面的 API 會變孤兒一直跑，
  只能用工作管理員或 `Stop-Process` 收。分開跑就不會有這個問題。

## 生產模式

```powershell
pnpm build
pnpm start
```

- <http://127.0.0.1:8000> 由 FastAPI 同源提供建置後的前端與 API。
- 重新整理任一前端路由皆由後端回傳 `index.html`。

## 專案命令

| 命令 | 用途 |
| --- | --- |
| `pnpm lint` | Ruff、ESLint、Prettier 檢查 |
| `pnpm typecheck` | Pyright、TypeScript strict 檢查 |
| `pnpm test` | pytest 與 Vitest |
| `pnpm test:e2e` | 建置前端後執行 Playwright 冒煙測試 |
| `pnpm verify` | 依序執行以上全部，並檢查前端 API 型別未漂移 |
| `pnpm api:types` | 從 FastAPI OpenAPI 重新產生前端型別 |
| `pnpm api:types:check` | 重新產生型別並確認與提交內容一致 |

## 目錄

- `backend/`：FastAPI 後端，套件位於 `backend/src/uavshield`
- `frontend/`：React、TypeScript、Vite 前端
- `docs/`：領域文件、ADR、技術基線與驗證紀錄
- `.scratch/`：本機議題與票券
