# 領域文件

本文件說明工程技能探索程式碼庫時，應如何使用本專案的領域文件。

## 探索前應讀取

- 專案根目錄的 `GLOSSARY.md`
- 若根目錄存在 `GLOSSARY-MAP.md`，則依其指引讀取與目前主題相關的各個 `GLOSSARY.md`
- `docs/adr/` 中與目前工作範圍相關的架構決策紀錄
- 在 multi-context 專案中，亦應檢查 `src/<context>/docs/adr/` 的領域專屬決策

若上述檔案不存在，直接繼續，不需特別指出缺少檔案，也不要預先建議建立。`/domain-modeling` 技能會在術語或決策確定後，於需要時建立相關文件。

## 檔案結構

本專案採用 single-context 配置：

```text
/
├── GLOSSARY.md
├── docs/adr/
│   ├── 0001-event-sourced-orders.md
│   └── 0002-postgres-for-write-model.md
└── src/
```

若未來改為 multi-context 配置，根目錄會以 `GLOSSARY-MAP.md` 指向各領域的 `GLOSSARY.md`：

```text
/
├── GLOSSARY-MAP.md
├── docs/adr/
└── src/
    ├── ordering/
    │   ├── GLOSSARY.md
    │   └── docs/adr/
    └── billing/
        ├── GLOSSARY.md
        └── docs/adr/
```

## 使用詞彙表中的用語

輸出內容提及領域概念時，例如議題標題、重構提案、假設或測試名稱，應使用 `GLOSSARY.md` 定義的詞彙，不應改用詞彙表明確排除的同義詞。

若需要的概念尚未出現在詞彙表中，應重新確認是否使用了專案沒有採用的語言；若確實存在領域缺口，則記錄並交由 `/domain-modeling` 處理。

`GLOSSARY.md` 只負責領域術語及一至兩句概念定義，不是功能規格、實作說明或需求歷史的權威來源。詳細行為以目前功能的 spec、ADR、程式碼、測試及設定為準；可以直接由程式碼、測試或設定得知的資訊，不在詞彙表重複保存。

尚未實作且尚未定案的共用步驟範本、情境範本與 Word 報告功能參考，保存在 `docs/reference/deferred-template-and-report-features/README.md`。只有規劃這些延後功能時才讀取；其內容不是已核准規格，開始實作前必須重新確認並整理成正式 spec。

## 指出與 ADR 的衝突

若輸出內容與既有 ADR 衝突，應明確指出，不得直接覆蓋既有決策。例如：

> 與 ADR-0007（事件溯源訂單）衝突，但值得重新檢視，因為……
