import { expect, test } from "@playwright/test";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const standardVersionId = "00000000-0000-0000-0000-0000000000e6";
const standardId = "e2e-errata";
const dataDir = path.resolve("test-results/e2e-shared-data/inspection-standards");
const documentPath = path.join(dataDir, `${standardId}-1.0.json`);
const archiveDir = path.join(dataDir, "archive");

const lockedDocument = {
  standard_version_id: standardVersionId,
  standard_id: standardId,
  name: "E2E 勘誤規範",
  version: "1.0",
  status: "active",
  structure_locked: true,
  locked_at: "2026-03-01T00:00:00+08:00",
  last_corrected_at: null as string | null,
  copied_from_standard_version_id: null as string | null,
  chapters: [
    {
      chapter_id: "6",
      name: "無人機系統",
      test_items: [
        {
          test_item_id: "6.1.1",
          name: "電源檢查",
          targets: ["UAV"],
          purpose: "確認電源啟動正常",
          method: "按下電源鍵並量測待機電流",
          criteria: ["可正常開機"],
          criteria_logic: "AND",
        },
      ],
    },
  ],
};

test("鎖定版本可執行文字勘誤並封存修正前版本", async ({ page }) => {
  await mkdir(dataDir, { recursive: true });
  await writeFile(documentPath, `${JSON.stringify(lockedDocument, null, 2)}\n`, "utf-8");

  await page.goto(`/standards/${standardVersionId}`);
  await expect(page.getByLabel("規範名稱")).toHaveValue("E2E 勘誤規範");

  await page.getByRole("button", { name: "文字勘誤" }).click();
  await expect(page.getByText("勘誤模式")).toBeVisible();

  await page.getByRole("button", { name: /6.*無人機系統/ }).click();
  await expect(page.getByLabel("章節 ID")).toBeDisabled();
  await page.getByLabel("章節名稱", { exact: true }).fill("無人機系統 修正");
  await expect(page.getByRole("button", { name: /6.*無人機系統 修正/ })).toContainText("已修改");

  await page.getByRole("button", { name: /6\.1\.1.*電源檢查/ }).click();
  await expect(page.getByLabel("測項 ID")).toBeDisabled();
  await expect(page.getByRole("checkbox", { name: "UAV" })).toBeDisabled();
  await page.getByLabel("檢測目的", { exact: true }).fill("確認電源啟動正常且指示燈亮起");

  await page.getByRole("button", { name: "儲存勘誤" }).click();
  const confirmDialog = page.getByRole("dialog");
  await expect(confirmDialog.getByText("確認勘誤")).toBeVisible();
  await expect(confirmDialog.getByText("無人機系統", { exact: true })).toBeVisible();
  await expect(confirmDialog.getByText("無人機系統 修正", { exact: true })).toBeVisible();
  await expect(confirmDialog.getByText("確認電源啟動正常且指示燈亮起")).toBeVisible();

  const corrected = page.waitForResponse(
    (response) =>
      response.request().method() === "PATCH" &&
      response.url().endsWith(`/api/standards/${standardVersionId}/errata`),
  );
  await confirmDialog.getByRole("button", { name: "儲存勘誤" }).click();
  await corrected;

  await expect(page.getByRole("button", { name: "文字勘誤" })).toBeVisible();

  const archives = (await readdir(archiveDir)).filter((name) =>
    /^e2e-errata-1\.0-\d{8}T\d{6}\d{3}\.json$/.test(name),
  );
  expect(archives).toHaveLength(1);

  const archived = JSON.parse(
    await readFile(path.join(archiveDir, archives[0]!), "utf-8"),
  ) as typeof lockedDocument;
  expect(archived.chapters[0]?.name).toBe("無人機系統");
  expect(archived.chapters[0]?.test_items[0]?.purpose).toBe("確認電源啟動正常");

  const current = JSON.parse(await readFile(documentPath, "utf-8")) as typeof lockedDocument;
  expect(current.chapters[0]?.name).toBe("無人機系統 修正");
  expect(current.chapters[0]?.test_items[0]?.purpose).toBe("確認電源啟動正常且指示燈亮起");
  expect(current.last_corrected_at).toMatch(/\+08:00$/);

  await page.reload();
  await page.getByRole("button", { name: /6.*無人機系統 修正/ }).click();
  await expect(page.getByLabel("章節名稱", { exact: true })).toHaveValue("無人機系統 修正");
  await page.getByRole("button", { name: /6\.1\.1.*電源檢查/ }).click();
  await expect(page.getByLabel("檢測目的", { exact: true })).toHaveValue(
    "確認電源啟動正常且指示燈亮起",
  );
});
