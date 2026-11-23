import { expect, test } from "@playwright/test";

const managementWorkspaces = [
  { entry: "檢測規範管理", heading: "檢測規範管理" },
  { entry: "專案資訊設定", heading: "專案資訊設定" },
  { entry: "檢測工具管理", heading: "檢測工具管理" },
];

test("首頁顯示專案操作，標頭管理入口可進入對應工作區", async ({ page }) => {
  await page.goto("/");

  await expect(page.getByRole("heading", { name: "系統首頁" })).toBeVisible();
  await expect(page.getByText("正常")).toBeVisible();
  await expect(page.getByRole("button", { name: "開啟專案" })).toBeVisible();
  await expect(page.getByRole("button", { name: "建立專案" })).toBeVisible();

  for (const workspace of managementWorkspaces) {
    const navigation = page.getByRole("navigation", { name: "系統管理" });
    await navigation.getByRole("link", { name: workspace.entry, exact: true }).click();
    await expect(page.getByRole("heading", { name: workspace.heading, exact: true })).toBeVisible();
    await page.getByRole("link", { name: "UAVShield" }).click();
    await expect(page.getByRole("heading", { name: "系統首頁" })).toBeVisible();
  }

  await page.getByRole("button", { name: "建立專案" }).click();
  await expect(page.getByRole("heading", { name: "建立專案", exact: true })).toBeVisible();
});

test("窄畫面將管理入口收合為系統管理選單", async ({ page }) => {
  await page.setViewportSize({ width: 480, height: 800 });
  await page.goto("/");

  await page.getByRole("button", { name: "系統管理" }).click();
  await page.getByRole("menuitem", { name: "檢測規範管理" }).click();

  await expect(page.getByRole("heading", { name: "檢測規範管理", exact: true })).toBeVisible();
});

test("重新整理深層路由仍可載入前端", async ({ page }) => {
  await page.goto("/settings/project-information");

  await expect(page.getByRole("heading", { name: "專案資訊設定", exact: true })).toBeVisible();

  await page.reload();

  await expect(page.getByRole("heading", { name: "專案資訊設定", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "系統首頁" })).toHaveCount(0);
});
