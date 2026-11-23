# GLOSSARY.md 膨脹問題研究（舊名 CONTEXT.md）

研究日期：2026-11-23

## 結論

這不是個別專案才會遇到的問題。mattpocock/skills 已有一個標題與情況幾乎完全相同的 issue：反覆使用 `grill-with-docs` 後，`CONTEXT.md` 持續增長。維護者當時直接建議再次執行 `grill-with-docs`，要求它把文件變得更精簡。[Issue #190](https://github.com/mattpocock/skills/issues/190)

目前上游的正式文件已把問題說得更清楚：檔案大小只是症狀，真正原因是把實作細節、產品規格與決策寫進詞彙表。官方建議先把文件精簡並移除實作細節，只有在精簡後仍然涵蓋兩個讀者不需要同時載入的領域時，才使用 `GLOSSARY-MAP.md` 拆成多個 glossary；直接拆分膨脹文件只會得到多份膨脹文件。[domain-modeling 官方文件](https://github.com/mattpocock/skills/blob/main/docs/engineering/domain-modeling.md)

對 UAVShield 而言，安全做法不是讓 agent 直接刪減目前的 280 KB `GLOSSARY.md`。其中包含大量尚有價值的產品需求，因此應採「先保存、再抽出規格、再精簡詞彙」的遷移順序。

## 找到的相同與相關案例

### 1. 完全相同的膨脹案例

[Issue #190](https://github.com/mattpocock/skills/issues/190) 的提問者表示，每次使用 `grill-with-docs` 都會把內容寫入 `CONTEXT.md`，導致文件變得很大，詢問應如何最佳化。維護者 Matt Pocock 的回答是：

> `/grill-with-docs make CONTEXT.md more concise`

該 issue 隨即以 completed 關閉。這證明其他使用者確實遇過相同問題，但當時的回答只處理「壓縮」，沒有說明如何保存誤放在檔案中的既有產品需求。

### 2. 上游後來承認這是常見失敗模式

目前的 [domain-modeling 官方文件](https://github.com/mattpocock/skills/blob/main/docs/engineering/domain-modeling.md) 明確指出：

- `GLOSSARY.md` 只保存詞彙，以及一至兩句「它是什麼」的定義。
- 不保存實作細節、spec、scratch pad 或一般程式設計概念。
- 模型容易把「寫入 glossary」誤解為「保存訪談中的每一個答案」，最後把 glossary 變成持續增長的規格文件。
- 這是此 skill 在多個模型上最常被回報的問題之一。
- 500、1,000 或 3,000 行不是根因；根因是內容類型錯置。
- 文件應該「變短的次數和變長的次數一樣多」。

官方現在給出的修正指令是：

```text
/grill-with-docs make my GLOSSARY.md more concise and remove any implementation details from it
```

### 3. 另一個「文件成為所有知識垃圾桶」的案例

[Issue #1246](https://github.com/mattpocock/skills/issues/1246) 回報一個 6,000 行 README，內容重複了程式碼。提案希望技能統一規定知識應放在哪裡。維護者回覆：知識放置方式是每個 repo 自己的選擇，應在該 repo 的 `AGENTS.md`／`CLAUDE.md` 或 `docs/agents/domain.md` 中寫清楚。

這表示上游不會替每個專案決定「規格要放哪裡」；專案必須自行建立分類與讀取條件，否則 agent 仍可能把任何長期知識堆入單一文件。

### 4. `CONTEXT.md` 名稱確實造成誤導

[Issue #207](https://github.com/mattpocock/skills/issues/207) 指出，skill 已經規定該文件「是 glossary，而且只能是 glossary」，因此 `CONTEXT.md` 這個名稱容易讓人和 agent 誤以為所有背景資訊都應放進去。這項建議得到多位使用者回應，最後在 1.3.0 完成改名為 `GLOSSARY.md`／`GLOSSARY-MAP.md`。

目前格式規範要求每個 term 只有一至兩句定義，只包含專案特有的領域概念；若有自然群組可在同一 glossary 裡使用小標題。[GLOSSARY-FORMAT.md](https://github.com/mattpocock/skills/blob/main/skills/engineering/domain-modeling/GLOSSARY-FORMAT.md)

### 5. 開發中途升級曾造成兩份來源並存

[Issue #1176](https://github.com/mattpocock/skills/issues/1176) 記錄了 1.2.x 專案升級至 1.3.x 時的實際問題：專案仍有 `CONTEXT.md`，新 skill 卻只尋找 `GLOSSARY.md`，下一次寫入可能在旁邊建立新檔，造成兩個互相分裂的真實來源。

上游最後採用的遷移是：

1. 偵測舊的 `CONTEXT.md`／`CONTEXT-MAP.md`。
2. 提議以 `git mv` 改為 `GLOSSARY.md`／`GLOSSARY-MAP.md`。
3. 同步改寫 `docs/agents/domain.md` 中的檔名。

這項修正由 [PR #1228](https://github.com/mattpocock/skills/pull/1228) 完成。這只解決檔名與指標一致性，不會自動把誤放在 glossary 裡的產品規格搬到其他文件。

### 6. Brownfield 專案的實際使用經驗

[Discussion #1382](https://github.com/mattpocock/skills/discussions/1382) 討論已經有大量既有文件的專案如何導入 skills。回覆者的實際做法是：

- 在 `AGENTS.md` 標示舊文件不是權威來源，遇到衝突以程式碼為準。
- 不一次搬完整個舊文件庫，而是每次只整理目前正在修改的領域。
- glossary 只在詞彙真正解決時逐步成長。
- 舊文件退休後可刪除，因為 Git 歷史仍可復原，避免 agent 日後搜尋到過時內容。

這是社群使用經驗，不是維護者正式規範，但適合作為「開發到一半」的漸進遷移參考。

## 對 UAVShield 的建議遷移流程

以下流程綜合上游規則與本專案現況。當中「先抽出再精簡」是針對 UAVShield 的推論：上游的直接精簡指令適合內容本來就不該保留的情況，但 UAVShield 的 `GLOSSARY.md` 已包含大量有效需求，直接執行可能造成需求遺失。

### 階段一：固定可復原基線

1. 在獨立分支工作。
2. 先提交目前的 `GLOSSARY.md`，讓所有原始內容都有 Git 版本可追回。
3. 在遷移期間，不同時進行大規模功能修改，讓文件 diff 容易審查。

完成條件：可以從一個明確 commit 完整還原遷移前文件。

### 階段二：建立內容去向規則

在 `AGENTS.md` 或 `docs/agents/domain.md` 記錄單一來源：

- 領域詞彙與禁用同義詞：`GLOSSARY.md`
- 尚在開發的功能規格：本專案既有的 `.scratch/<feature>/spec.md`
- 需要長期查閱但不等於程式碼的產品行為：專案選定的產品文件目錄
- 難以逆轉、令人意外且經過真實取捨的決策：`docs/adr/`
- 可由程式碼、測試或設定直接得知的內容：以程式碼、測試或設定為準，不在 glossary 重複

完成條件：每一類知識都有一個權威位置，agent 知道在什麼工作條件下讀取它。

### 階段三：按功能區塊「先複製、後刪除」

從目前最大的條目開始，例如情境範本、報告範本內容控制項、報告圖片編輯、工具清單：

1. 將其中的流程、UI 行為、驗證、資料格式與里程碑要求複製到對應 spec。
2. 比對原文，確認每條規則在新位置都有去向。
3. 把 glossary 條目改成一至兩句定義與 `_Avoid_`。
4. 同一批次只處理少數條目並提交。

完成條件：被 glossary 刪除的每條有效需求，都能在唯一的新權威來源中找到；不是單純消失。

### 階段四：精簡完成後才判斷是否 multi-context

先維持 single-context。精簡後若 glossary 仍包含兩個讀者通常不需同時理解的獨立領域，再建立 `GLOSSARY-MAP.md`。不要按照 `frontend`／`backend` 技術分層拆 glossary；應按領域語言與概念邊界拆分。

完成條件：每個 context 有自己的一套詞彙與明確關係，而且一項工作通常只需載入其中一個 context。

### 階段五：最後處理舊檔名

本專案已將 `CONTEXT.md` 改名為 `GLOSSARY.md`，並同步更新 `docs/agents/domain.md` 與其他有效指標。後續更新 skills 或領域文件時，應持續確認所有 agent 指標只指向 `GLOSSARY.md`。

完成條件：repo 中只有一份 glossary 真實來源，所有 agent 指標與 skills 都指向同一檔案。

## 不建議直接採用的做法

- 直接把現有文件交給精簡指令並接受大量刪除：UAVShield 的文件包含未落地需求，Git 雖可復原，但日後 agent 不會知道哪些需求需要重新搬回來。
- 先建立多個 context 再慢慢整理：官方明確警告這只會把一個膨脹文件變成多個膨脹文件。
- 同時保留 `CONTEXT.md` 與 `GLOSSARY.md`：上游已有實際案例證明這會造成寫入者與讀取者使用不同來源。
- 永久保留沒有權威狀態標示的 legacy 文件：agent 可能透過搜尋重新採用過時內容。

## 最適合本專案的下一步

先做一個小批次遷移，不要一次處理全部 74 個詞彙。第一批只處理「情境範本」，把它的詳細規格抽出、保留一至兩句詞彙定義、加入 AGENTS 讀取指標，再用 Git diff 驗證。這個批次確認流程可靠後，才依相同模式處理其餘大型條目。
