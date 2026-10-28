import { expect, test, type Page } from "@playwright/test";

function nextDraftSave(page: Page) {
  return page.waitForResponse(
    (response) =>
      response.request().method() === "PUT" && response.url().includes("/api/standards/"),
  );
}

async function fillAndSave(page: Page, label: string, value: string) {
  const saved = nextDraftSave(page);
  await page.getByLabel(label, { exact: true }).fill(value);
  await page.getByLabel(label, { exact: true }).blur();
  await saved;
}

async function selectChapter(page: Page) {
  await page
    .getByRole("navigation", { name: "規範目錄" })
    .getByRole("button", { name: /^6\s*無人機系統/ })
    .click();
}

test("建立完整測項、排序與刪除後重新開啟仍保留內容", async ({ page }) => {
  await page.goto("/standards");
  await page.getByRole("button", { name: "建立空白草稿" }).click();
  await expect(page.getByRole("heading", { name: "規範草稿" })).toBeVisible();

  await fillAndSave(page, "規範名稱", "E2E 測項規範");
  await fillAndSave(page, "規範識別碼", "e2e-test-items");
  await fillAndSave(page, "版本", "1.0");

  const chapterSaved = nextDraftSave(page);
  await page.getByRole("button", { name: "新增章節" }).click();
  await chapterSaved;
  await fillAndSave(page, "章節 ID", "6");
  await fillAndSave(page, "章節名稱", "無人機系統");

  const firstItemSaved = nextDraftSave(page);
  await page.getByRole("button", { name: "新增測項" }).click();
  await firstItemSaved;
  await expect(page.getByLabel("測項 ID")).toHaveValue("6.1");

  await fillAndSave(page, "測項名稱", "電源檢查");
  await fillAndSave(page, "檢測目的", "確認電源啟動正常\n並檢查指示燈");
  await fillAndSave(page, "檢測方法", "按下電源鍵並量測待機電流");

  let saved = nextDraftSave(page);
  await page.getByRole("checkbox", { name: "UAV" }).check();
  await saved;
  saved = nextDraftSave(page);
  await page.getByRole("checkbox", { name: "GCS" }).check();
  await saved;
  saved = nextDraftSave(page);
  await page.getByRole("radio", { name: "OR" }).check();
  await saved;

  saved = nextDraftSave(page);
  await page.getByRole("button", { name: "新增判定標準" }).click();
  await saved;
  await fillAndSave(page, "判定標準 1", "可正常開機");

  saved = nextDraftSave(page);
  await page.getByRole("button", { name: "新增判定標準" }).click();
  await saved;
  await fillAndSave(page, "判定標準 2", "無異常發熱");

  saved = nextDraftSave(page);
  await page.getByRole("button", { name: "將判定標準 2 上移" }).click();
  await saved;
  await expect(page.getByLabel("判定標準 1", { exact: true })).toHaveValue("無異常發熱");
  await expect(page.getByLabel("判定標準 2", { exact: true })).toHaveValue("可正常開機");

  await selectChapter(page);
  const secondItemSaved = nextDraftSave(page);
  await page.getByRole("button", { name: "新增測項" }).click();
  await secondItemSaved;
  await expect(page.getByLabel("測項 ID")).toHaveValue("6.2");
  await fillAndSave(page, "測項名稱", "通訊檢查");

  saved = nextDraftSave(page);
  await page.getByRole("button", { name: "測項上移" }).click();
  await saved;
  await expect(page.getByLabel("測項 ID")).toHaveValue("6.2");

  await selectChapter(page);
  const thirdItemSaved = nextDraftSave(page);
  await page.getByRole("button", { name: "新增測項" }).click();
  await thirdItemSaved;
  await expect(page.getByLabel("測項 ID")).toHaveValue("6.3");
  await fillAndSave(page, "測項名稱", "暫存測項");

  await page.getByRole("button", { name: "刪除測項" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("6.3")).toBeVisible();
  await expect(dialog.getByText("暫存測項")).toBeVisible();
  await expect(dialog.getByText("此測項的內容將一併移除，且無法復原。")).toBeVisible();

  const deleted = nextDraftSave(page);
  await dialog.getByRole("button", { name: "確認刪除" }).click();
  await deleted;
  await expect(page.getByRole("button", { name: /^6\.3/ })).toHaveCount(0);

  await page.getByRole("link", { name: "返回規範清單" }).click();
  await page.getByRole("link", { name: "E2E 測項規範" }).click();

  const navButtons = page.getByRole("navigation", { name: "規範目錄" }).getByRole("button");
  await expect(navButtons.nth(1)).toContainText("6");
  await expect(navButtons.nth(2)).toContainText("6.2");
  await expect(navButtons.nth(2)).toContainText("通訊檢查");
  await expect(navButtons.nth(3)).toContainText("6.1");
  await expect(navButtons.nth(3)).toContainText("電源檢查");

  await navButtons.nth(3).click();
  await expect(page.getByLabel("測項 ID")).toHaveValue("6.1");
  await expect(page.getByLabel("測項名稱")).toHaveValue("電源檢查");
  await expect(page.getByRole("checkbox", { name: "UAV" })).toBeChecked();
  await expect(page.getByRole("checkbox", { name: "GCS" })).toBeChecked();
  await expect(page.getByLabel("檢測目的")).toHaveValue("確認電源啟動正常\n並檢查指示燈");
  await expect(page.getByLabel("檢測方法")).toHaveValue("按下電源鍵並量測待機電流");
  await expect(page.getByLabel("判定標準 1", { exact: true })).toHaveValue("無異常發熱");
  await expect(page.getByLabel("判定標準 2", { exact: true })).toHaveValue("可正常開機");
  await expect(page.getByRole("radio", { name: "OR" })).toBeChecked();
});
