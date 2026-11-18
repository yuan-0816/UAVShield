import { expect, type Page } from "@playwright/test";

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
