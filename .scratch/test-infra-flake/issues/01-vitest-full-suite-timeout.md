# Vitest 整包一次跑超時浮動

**Status:** needs-triage

**What to build:** 讓 `pnpm --filter uavshield-frontend test --run` 在本機一次跑完全部 13 個檔案都穩定通過。

## 現象

- 逐檔跑全過（本輪 01–05 所有目標測試檔皆綠）。
- 整包一次跑（workers=1）隨機 7–20 個失敗，幾乎全是 5 秒超時，散落在沒動過的檔案（ProjectCreatePage、ProjectOpenPage、Workspace 系列等）。
- 乾淨樹（main，未含本次變更）同樣炸 7 個同類超時，證實與本次變更無關，是環境／負載問題。

## 疑似原因

- 本機負載高時 jsdom + antd 渲染慢，5 秒 testTimeout 不夠。
- 13 檔順序跑在單一 worker，後段檔案餓死。

## 可試方向

- 只加長超時（治標，需確認 CI 機器是否也炸）。
- 按測試檔拆 job 平行跑，或 workers 調高。
- 抓最慢的幾個檔案（StandardEditorPage、WorkspacePage）看能否降渲染成本。

## 證據

- 本輪：整合分支整包跑 20 失敗／103 通過；乾淨樹基線 7 失敗／116 通過，失敗同為分散式超時。
- e2e 不受影響（另起 server，隔離跑全過）。

## Comments
