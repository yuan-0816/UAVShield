# 27 — 修復畫布視覺缺陷（框底透明、實際量測、溢出規則）

**What to build:** 依偏離報告 `.scratch/inspection-workbench/ui-review-vs-prototype.md` 第二節根因三、根因四與票 A 規格修復畫布三個視覺缺陷：

1. **情境框白底蓋掉邊線（根因四）**：`styles.css:842` 框底 `#ffffff` 不透明，React Flow 邊線 svg 在節點圖層之前、框 `zIndex:0`（`InspectionWorkCanvas.tsx:1712`），框內連線全部被蓋住。改為可透出邊線的半透明底（Prototype 參考值 `rgb(233 241 243 / 56%)`，見 `InspectionWorkbenchPrototype.css:942`），只保留框線。
2. **框與節點尺寸用常數估算（根因三）**：`inspectionCanvasLayout.ts:103-126、159-178、227-247` 與 `InspectionWorkCanvas.tsx:1788-1790` 用固定常數（操作節點 132px），實際內容（把手＋標籤＋textarea＋按鈕＋gap）超過 140px，加上錯誤清單與圖組更寬，內容溢出壓過框線且無 `overflow` 規則（`styles.css:778-788`）。改用實際量測（React Flow `measured`／ResizeObserver）計算框尺寸，納入拖曳中的位置。
3. **溢出與自動增高**：同類節點固定寬度、依內容自動增高（US78），框依內容擴張且不裁切節點與連線。

**驗收標準:**

- [ ] 框內的連線與箭頭在畫面上清楚可見（半透明底 + 正確圖層）
- [ ] 框線永遠包住內容，節點不再溢出框外
- [ ] 尺寸由實際量測計算，不用寫死常數；拖曳中的節點位置納入計算
- [ ] 節點寬度固定、高度依內容增高，長文字與圖組不被裁切
- [ ] 相關 Vitest 逐檔通過、`pnpm typecheck` 通過；有幾何行為以 RTL/領域結果驗證

**Blocked by:** None — can start immediately.

**Status:** ready-for-agent
