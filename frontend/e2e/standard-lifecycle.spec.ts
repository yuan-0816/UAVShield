import { expect, test, type Page } from "@playwright/test";

function nextDraftSave(page: Page) {
  return page.waitForResponse(
    (response) =>
      response.request().method() === "PUT" && response.url().includes("/api/standards/"),
  );
}

function nextLifecycle(page: Page, action: string) {
  return page.waitForResponse(
    (response) => response.request().method() === "POST" && response.url().endsWith(`/${action}`),
  );
}

async function fillAndSave(page: Page, label: string, value: string) {
  const saved = nextDraftSave(page);
  await page.getByLabel(label, { exact: true }).fill(value);
  await page.getByLabel(label, { exact: true }).blur();
  await saved;
}

async function createCompleteDraft(page: Page) {
  await page.goto("/standards");
  await page.getByRole("button", { name: "建立空白草稿" }).click();
  await expect(page.getByRole("heading", { name: "規範草稿" })).toBeVisible();

  await fillAndSave(page, "規範名稱", "E2E 生命週期規範");
  await fillAndSave(page, "規範識別碼", "e2e-lifecycle");
  await fillAndSave(page, "版本", "1.0");
  await fillAndSave(page, "發布日期", "2026-01-15");
  await fillAndSave(page, "數位韌性字號", "數位韌性字第1155000517號");
  await fillAndSave(page, "交航字號", "交航字第11500099111號");

  const chapterSaved = nextDraftSave(page);
  await page.getByRole("button", { name: "新增章節" }).click();
  await chapterSaved;
  await fillAndSave(page, "章節 ID", "6");
  await fillAndSave(page, "章節名稱", "無人機系統");

  const itemSaved = nextDraftSave(page);
  await page.getByRole("button", { name: "新增測項" }).click();
  await itemSaved;
  await fillAndSave(page, "測項名稱", "電源檢查");
  await fillAndSave(page, "檢測目的", "確認電源啟動正常");
  await fillAndSave(page, "檢測方法", "按下電源鍵並量測待機電流");

  const targetsSaved = nextDraftSave(page);
  await page.getByRole("checkbox", { name: "UAV" }).check();
  await targetsSaved;

  const criterionAdded = nextDraftSave(page);
  await page.getByRole("button", { name: "新增判定標準" }).click();
  await criterionAdded;
  await fillAndSave(page, "判定標準 1", "可正常開機");
}

test("啟用完整規範、退回草稿、建立新版本並刪除", async ({ page }) => {
  await createCompleteDraft(page);

  const activated = nextLifecycle(page, "activate");
  await page.getByRole("button", { name: "啟用" }).click();
  await activated;

  await page.getByRole("button", { name: "規範資訊" }).click();
  await expect(page.getByLabel("規範名稱")).toBeDisabled();
  await expect(page.getByRole("button", { name: "退回草稿" })).toBeVisible();
  await expect(page.getByRole("button", { name: "新增章節" })).toHaveCount(0);

  const returned = nextLifecycle(page, "return-to-draft");
  await page.getByRole("button", { name: "退回草稿" }).click();
  await returned;
  await expect(page.getByLabel("規範名稱")).toBeEnabled();
  await expect(page.getByRole("button", { name: "新增章節" })).toBeVisible();

  await page.getByRole("button", { name: "建立新版本" }).click();
  const copyDialog = page.getByRole("dialog");
  await expect(copyDialog.getByLabel("新版本")).toHaveValue("1.1");
  await copyDialog.getByLabel("新版本").fill("2.0");
  const copied = nextLifecycle(page, "copy");
  await copyDialog.getByRole("button", { name: "建立" }).click();
  await copied;

  await expect(page.getByLabel("版本")).toHaveValue("2.0");
  await expect(page.getByLabel("規範識別碼")).toBeDisabled();
  await expect(page.getByLabel("規範名稱")).toHaveValue("E2E 生命週期規範");
  await expect(page.getByLabel("發布日期")).toHaveValue("2026-01-15");

  await page.getByRole("button", { name: "刪除版本" }).click();
  const deleteDialog = page.getByRole("dialog");
  await expect(deleteDialog.getByText("E2E 生命週期規範")).toBeVisible();
  const deleted = page.waitForResponse(
    (response) =>
      response.request().method() === "DELETE" && response.url().includes("/api/standards/"),
  );
  await deleteDialog.getByRole("button", { name: "確認刪除" }).click();
  await deleted;

  await expect(page.getByRole("heading", { name: "檢測規範管理" })).toBeVisible();
  await expect(page.getByRole("link", { name: "E2E 生命週期規範" })).toHaveCount(1);
});

test("啟用不完整草稿時集中顯示所有錯誤", async ({ page }) => {
  await page.goto("/standards");
  await page.getByRole("button", { name: "建立空白草稿" }).click();
  await expect(page.getByRole("heading", { name: "規範草稿" })).toBeVisible();

  await page.getByRole("button", { name: "啟用" }).click();

  await expect(page.getByText("規範尚未完成，請修正以下欄位後再啟用")).toBeVisible();
  await expect(page.getByRole("button", { name: "請填寫規範名稱" })).toBeVisible();
  await expect(page.getByRole("button", { name: "請填寫規範識別碼" })).toBeVisible();
  await expect(page.getByRole("button", { name: "至少需要一個檢測章節" })).toBeVisible();

  await page.getByRole("button", { name: "至少需要一個檢測章節" }).click();
  await expect(page.getByRole("button", { name: "規範資訊" })).toHaveAttribute(
    "aria-current",
    "page",
  );

  await page.getByRole("button", { name: "刪除版本" }).click();
  const dialog = page.getByRole("dialog");
  const deleted = page.waitForResponse(
    (response) =>
      response.request().method() === "DELETE" && response.url().includes("/api/standards/"),
  );
  await dialog.getByRole("button", { name: "確認刪除" }).click();
  await deleted;
});
