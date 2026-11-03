import { expect, test } from "@playwright/test";

test("一般欄位型別、必填與停用流程可儲存並重開保留", async ({ page }) => {
  await page.goto("/settings/project-information");
  await expect(page.getByRole("heading", { name: "專案資訊設定" })).toBeVisible();

  await page.getByRole("button", { name: "新增分組" }).click();
  await expect(page.getByLabel("分組 ID", { exact: true })).toHaveCount(0);
  await page.getByLabel("分組顯示名稱", { exact: true }).fill("一般");

  await page.getByRole("button", { name: "新增欄位" }).click();
  await expect(page.getByLabel("欄位 ID", { exact: true })).toHaveCount(0);
  await page.getByLabel("欄位顯示名稱", { exact: true }).fill("單行");

  await page.getByLabel("自我宣告表 Tag", { exact: true }).fill("TAG-E2E-001");

  const combos = page.getByRole("combobox");
  await expect(combos).toHaveCount(5);
  await combos.nth(1).click();
  await page.getByText("建立時必填").click();

  for (let i = 0; i < 3; i++) {
    await page.getByRole("combobox").last().click();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
  }

  await page.getByRole("button", { name: "儲存設定" }).click();
  await expect(page.getByText("已儲存")).toBeVisible();

  await page.getByRole("button", { name: "新增欄位" }).click();
  await expect(page.getByLabel("欄位 ID", { exact: true })).toHaveCount(0);
  const fieldNames = page.getByLabel("欄位顯示名稱", { exact: true });
  await fieldNames.last().fill("日期");

  const combosAfter = page.getByRole("combobox");
  await combosAfter.nth((await combosAfter.count()) - 2).click();
  await page.getByText("日期", { exact: true }).click();

  await expect(page.getByLabel("自我宣告表 Tag", { exact: true }).nth(1)).toBeEnabled();
  await page.getByLabel("自我宣告表 Tag", { exact: true }).nth(1).fill("TAG-E2E-DATE");

  await page.getByRole("button", { name: "儲存設定" }).click();
  await expect(page.getByText("已儲存")).toBeVisible();

  await page.getByLabel("自我宣告表 Tag", { exact: true }).first().fill("TAG-E2E-002");
  await page.getByRole("button", { name: "儲存設定" }).click();
  await expect(page.getByText("已儲存")).toBeVisible();
  await expect(page.getByText("TAG-E2E-001")).toBeVisible();

  await page.getByRole("button", { name: "停用欄位" }).first().click();
  await expect(page.getByText("已停用").first()).toBeVisible();
  await page.getByRole("button", { name: "儲存設定" }).click();
  await expect(page.getByText("已儲存")).toBeVisible();

  await page.reload();
  await expect(page.getByRole("heading", { name: "專案資訊設定" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "一般", exact: true })).toBeVisible();
  await expect(page.getByLabel("分組 ID", { exact: true })).toHaveCount(0);
  await expect(page.getByLabel("欄位 ID", { exact: true })).toHaveCount(0);
  await expect(page.getByLabel("欄位顯示名稱", { exact: true }).first()).toHaveValue("單行");
  await expect(page.getByLabel("欄位顯示名稱", { exact: true }).nth(1)).toHaveValue("日期");
  await expect(page.getByText("已停用").first()).toBeVisible();
  await expect(page.getByText("TAG-E2E-001")).toBeVisible();

  await page.getByRole("button", { name: "重新啟用" }).first().click();
  await page.getByRole("button", { name: "儲存設定" }).click();
  await expect(page.getByText("已儲存")).toBeVisible();
  await expect(page.getByText("啟用").first()).toBeVisible();
});
