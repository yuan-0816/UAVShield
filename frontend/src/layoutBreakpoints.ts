/** 版面斷點的唯一來源（票 35）。

  TypeScript 側只在這裡寫死數字；CSS 的 `@media` 無法匯入常數，
  `styles.css` 的同名斷點必須與此處同步（該檔的專案模式區塊已加註對照）。 */

/** 頁首收成「工作區選單」 trigger 的寬度。 */
export const COMPACT_HEADER_QUERY = "(max-width: 720px)";

/** 檢測作業切到精簡版（兩側都是覆蓋面板）的寬度。 */
export const COMPACT_LAYOUT_QUERY = "(max-width: 900px)";

/** 檢測作業切到寬版（三欄常駐）的寬度；介於兩者之間是一般版。 */
export const WIDE_LAYOUT_QUERY = "(min-width: 1321px)";
