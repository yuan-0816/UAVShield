# 由 FastAPI OpenAPI 產生前端 API 型別

後端的 Pydantic 模型與 FastAPI OpenAPI 是前後端 API 契約的唯一來源，前端使用 openapi-typescript 產生 TypeScript 型別，不再手動維護一份重複介面。這能讓欄位新增、刪除或型別改變在建置與型別檢查階段直接暴露，避免複雜專案設定結構在前後端逐漸分歧。
