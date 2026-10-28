import { expect, test, type Page } from "@playwright/test";

function nextDraftSave(page: Page) {
  return page.waitForResponse(
    (response) =>
      response.request().method() === "PUT" && response.url().includes("/api/standards/"),
  );
}

test("新增、改名、排序及刪除章節後重新開啟仍保留結果", async ({ page }) => {
  await page.goto("/standards");
  await page.getByRole("button", { name: "建立空白草稿" }).click();
  await expect(page.getByRole("heading", { name: "規範草稿" })).toBeVisible();

  await page.getByLabel("規範名稱").fill("E2E 章節規範");
  await page.getByLabel("規範識別碼").fill("e2e-chapters");
  await page.getByLabel("版本").fill("1.0");
  const identitySaved = nextDraftSave(page);
  await page.getByLabel("版本").blur();
  await identitySaved;

  const firstChapterSaved = nextDraftSave(page);
  await page.getByRole("button", { name: "新增章節" }).click();
  await firstChapterSaved;

  await page.getByLabel("章節 ID").fill("6");
  await page.getByLabel("章節名稱").fill("無人機系統");
  const firstChapterNamed = nextDraftSave(page);
  await page.getByLabel("章節名稱").blur();
  await firstChapterNamed;

  const secondChapterSaved = nextDraftSave(page);
  await page.getByRole("button", { name: "新增章節" }).click();
  await secondChapterSaved;

  await page.getByLabel("章節 ID").fill("8.1");
  await page.getByLabel("章節名稱").fill("地面控制系統");
  const secondChapterNamed = nextDraftSave(page);
  await page.getByLabel("章節名稱").blur();
  await secondChapterNamed;

  const reordered = nextDraftSave(page);
  await page.getByRole("button", { name: "上移" }).click();
  await reordered;
  await expect(page.getByLabel("章節 ID")).toHaveValue("8.1");

  await page.getByRole("button", { name: /^6\s*無人機系統/ }).click();
  await page.getByRole("button", { name: "刪除章節" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("無人機系統")).toBeVisible();
  await expect(dialog.getByText("0 個測項")).toBeVisible();

  const deleted = nextDraftSave(page);
  await dialog.getByRole("button", { name: "確認刪除" }).click();
  await deleted;

  await expect(page.getByRole("button", { name: /^6\s*無人機系統/ })).toHaveCount(0);
  await expect(page.getByLabel("章節 ID")).toHaveValue("8.1");

  await page.getByRole("link", { name: "返回規範清單" }).click();
  await page.getByRole("link", { name: "E2E 章節規範" }).click();

  const chapterButtons = page.getByRole("navigation", { name: "規範目錄" }).getByRole("button");
  await expect(chapterButtons.nth(1)).toContainText("8.1");
  await expect(chapterButtons.nth(1)).toContainText("地面控制系統");
  await expect(page.getByRole("button", { name: /^6\s*無人機系統/ })).toHaveCount(0);

  await page.getByRole("button", { name: /^8\.1\s*地面控制系統/ }).click();
  await expect(page.getByLabel("章節 ID")).toHaveValue("8.1");
  await expect(page.getByLabel("章節名稱")).toHaveValue("地面控制系統");
});
