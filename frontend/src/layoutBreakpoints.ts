/** 版面斷點的唯一來源（票 35）。

  `src` 生產碼只在這裡寫死數字；CSS 的 `@media` 無法匯入常數，
  `styles.css` 的同名斷點必須與此處同步（該檔的專案模式區塊已加註對照）。
  e2e 與 `styles.test.ts` 也引用這裡的常數，避免第四份拷貝。 */

/** 非專案模式頁首把系統管理收成下拉選單的寬度（專案模式的四個入口
  在 1080px 收進「工作區選單」，由 styles.css 的 @media 控制）。 */
export const COMPACT_HEADER_PX = 720;
export const COMPACT_HEADER_QUERY = `(max-width: ${COMPACT_HEADER_PX}px)`;

/** 檢測作業切到精簡版（兩側都是覆蓋面板）的寬度。 */
export const COMPACT_LAYOUT_PX = 900;
export const COMPACT_LAYOUT_QUERY = `(max-width: ${COMPACT_LAYOUT_PX}px)`;

/** 檢測作業切到寬版（三欄常駐）的寬度；介於兩者之間是一般版。 */
export const WIDE_LAYOUT_PX = 1321;
export const WIDE_LAYOUT_QUERY = `(min-width: ${WIDE_LAYOUT_PX}px)`;

/** 畫布容器窄到此值時，工具列把低頻操作收進「更多」（CSS 的 @container 門檻）。 */
export const TOOLBAR_COLLAPSE_CONTAINER_PX = 980;
