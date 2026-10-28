# 前端使用 React、TypeScript 與 Vite

瀏覽器前端使用 React、TypeScript 與 Vite。React 負責規範編輯、專案資訊、自我宣告表檢查及後續檢測畫布等互動畫面；TypeScript 用來明確定義前後端資料契約與複雜編輯狀態；Vite 負責開發伺服器與正式前端資產建置。前端不得直接存取專案檔案或共用資料，所有持久化操作仍經由本機 FastAPI 後端完成。

基礎元件庫使用 Ant Design，優先採用其表單、驗證、表格、樹狀目錄、頁籤、對話框、狀態提示、日期與上傳元件。Ant Design 只提供行為完整的基礎元件；產品仍須建立自己的主題與畫面配置，避免大量卡片與制式後台外觀，且所有使用者可見文字必須來自語系資源，不得直接寫死在 JSX 中。

前端固定使用 Node.js 24 LTS，套件與工作區使用 pnpm 管理，並提交 `pnpm-lock.yaml` 鎖定完整相依版本；以 `.node-version` 及 `package.json` 的 `engines` 宣告支援的 Node.js 主版本，不得同時提交或混用 npm、Yarn 等其他套件管理工具的鎖定檔。Node.js 24 的修補版本可隨安全及錯誤修正版更新，但不得未經相依套件驗證便跨越主版本。
