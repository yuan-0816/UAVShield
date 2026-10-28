import { expect, test } from "@playwright/test";

test("建立空白草稿、編輯規範身分後重新進入仍保留內容", async ({ page }) => {
  await page.goto("/standards");
  await page.getByRole("button", { name: "建立空白草稿" }).click();

  await expect(page.getByRole("heading", { name: "規範草稿" })).toBeVisible();

  await page.getByLabel("規範名稱").fill("E2E 無人機資安");
  await page.getByLabel("規範識別碼").fill("e2e-uav-security");
  await page.getByLabel("版本").fill("1.0");
  await page.getByLabel("版本").blur();

  await expect(page.getByText("已儲存")).toBeVisible();

  await page.getByRole("link", { name: "返回規範清單" }).click();
  await expect(page.getByRole("heading", { name: "E2E 無人機資安", exact: true })).toBeVisible();

  await page.getByRole("link", { name: "E2E 無人機資安" }).click();
  await expect(page.getByLabel("規範名稱")).toHaveValue("E2E 無人機資安");
  await expect(page.getByLabel("規範識別碼")).toHaveValue("e2e-uav-security");
  await expect(page.getByLabel("版本")).toHaveValue("1.0");
});
