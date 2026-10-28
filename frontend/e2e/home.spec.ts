import { expect, test } from "@playwright/test";

const workspaces = [
  { entry: "建立專案", heading: "建立專案" },
  { entry: "開啟專案", heading: "開啟專案" },
  { entry: "檢測規範管理", heading: "檢測規範管理" },
  { entry: "專案資訊設定", heading: "專案資訊設定" },
];

test("首頁顯示四個入口，且每個入口都能進入對應工作區", async ({ page }) => {
  await page.goto("/");

  await expect(page.getByRole("heading", { name: "系統首頁" })).toBeVisible();
  await expect(page.getByText("正常")).toBeVisible();

  for (const workspace of workspaces) {
    const navigation = page.getByRole("navigation", { name: "主要功能" });
    await navigation.getByRole("link", { name: workspace.entry, exact: true }).click();
    await expect(page.getByRole("heading", { name: workspace.heading, exact: true })).toBeVisible();
    await page.getByRole("link", { name: "回首頁" }).click();
    await expect(page.getByRole("heading", { name: "系統首頁" })).toBeVisible();
  }
});

test("重新整理深層路由仍可載入前端", async ({ page }) => {
  await page.goto("/settings/project-information");

  await expect(page.getByRole("heading", { name: "專案資訊設定", exact: true })).toBeVisible();

  await page.reload();

  await expect(page.getByRole("heading", { name: "專案資訊設定", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "系統首頁" })).toHaveCount(0);
});
