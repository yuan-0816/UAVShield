import { expect, type Locator, type Page } from "@playwright/test";

/** 畫布 viewport 的平移與縮放；重排不得自行改變它。 */
export async function canvasViewportTransform(
  page: Page,
): Promise<{ x: number; y: number; zoom: number }> {
  return page.locator(".react-flow__viewport").evaluate((element) => {
    const match = /matrix\(([^)]+)\)/.exec(window.getComputedStyle(element).transform);
    if (match === null) {
      throw new Error("畫布 viewport 沒有 matrix transform");
    }
    const parts = (match[1] ?? "1,0,0,1,0,0").split(",").map((value) => Number(value.trim()));
    return { x: parts[4] ?? 0, y: parts[5] ?? 0, zoom: parts[0] ?? 1 };
  });
}

/** 工具列實際佔用的列數：以各操作群組的中心 y 座標分組。 */
export async function toolbarRowCount(toolbar: Locator): Promise<number> {
  return toolbar.evaluate((element) => {
    const centers = new Set(
      Array.from(element.querySelectorAll(".inspection-canvas-toolbar__group")).map((group) => {
        const box = group.getBoundingClientRect();
        return Math.round(box.top + box.height / 2);
      }),
    );
    return centers.size;
  });
}

/**
 * 專案開啟後預設落在專案總覽（spec：工作區與導覽）。需要操作專案資訊
 * 欄位、照片、宣告表或檢測範圍的測試，先經由專案主導覽進入專案資訊。
 */
export async function openProjectInformation(page: Page): Promise<void> {
  await expect(page.getByRole("heading", { name: "專案總覽" })).toBeVisible();
  await page
    .getByRole("navigation", { name: "專案主導覽" })
    .getByRole("button", { name: "專案資訊" })
    .click();
  await expect(page.getByRole("heading", { name: "專案資訊" })).toBeVisible();
}

/**
 * 開啟外部上傳 QR 對話框。單列專案頁首在 1320px 以下把「外部上傳」收進
 * 「更多」選單（票 35），寬度足夠時按鈕直接可見。
 */
export async function openExternalUpload(page: Page): Promise<void> {
  // 頁首內容由專案資料 portal 而來，先等專案載入完成。
  await expect(page.getByRole("heading", { name: "專案總覽" })).toBeVisible();
  // 精確比對：專案名稱本身可能包含「外部上傳」，會誤撞專案摘要按鈕。
  const direct = page.getByRole("button", { name: "外部上傳", exact: true });
  if (
    await direct
      .first()
      .isVisible()
      .catch(() => false)
  ) {
    await direct.first().click();
    return;
  }
  await page.locator(".app-header-more").click();
  await page.getByRole("menuitem", { name: "外部上傳" }).click();
}

/**
 * 開啟頁首的專案摘要 popover：專案識別碼、路徑與綁定規範都放在這裡（票 35），
 * 且每列都有複製按鈕。
 */
export async function openProjectSummary(page: Page): Promise<Locator> {
  await page.getByRole("button", { name: /檢測專案/ }).click();
  const summary = page.locator(".project-summary");
  await expect(summary).toBeVisible();
  return summary;
}

/**
 * 開啟頁首的系統管理入口。專案模式在 1320px 以下把系統管理收進「更多」選單，
 * 寬度足夠時是可直接點擊的連結。
 */
export async function clickManagementEntry(page: Page, name: string): Promise<void> {
  // 非專案模式：頁首本身就是可見的管理入口連結。
  if ((await page.locator(".app-header--project").count()) === 0) {
    await page.getByRole("link", { name, exact: true }).click();
    return;
  }
  // 專案模式：寬度足夠時是「系統管理」選單，1320px 以下收進「更多」。
  const trigger = page.getByRole("button", { name: "系統管理", exact: true });
  const entry = (await trigger.isVisible().catch(() => false))
    ? trigger
    : page.locator(".app-header-more");
  await entry.click();
  await page.locator(".ant-dropdown-menu:visible").getByText(name, { exact: true }).click();
}
