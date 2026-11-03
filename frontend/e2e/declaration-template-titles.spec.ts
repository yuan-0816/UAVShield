import { expect, test } from "@playwright/test";
import { copyFile, rm } from "node:fs/promises";
import path from "node:path";

const sharedDataDir = path.resolve("test-results/e2e-shared-data");
const workingDocx = path.resolve("test-results/e2e-titles-working.docx");

function photoGroup(groupId: string, slotId: string, slotName: string) {
  return {
    id: groupId,
    display_name: groupId,
    fields: [
      {
        id: groupId,
        display_name: groupId,
        field_type: "photo_group",
        requirement: "optional",
        declaration_tag: null,
        declaration_tag_history: [],
        is_active: true,
        photo_slots: [
          {
            id: slotId,
            display_name: slotName,
            requirement: "optional",
            is_active: true,
          },
        ],
      },
    ],
  };
}

function seedCatalog() {
  return {
    groups: [
      {
        id: "e2e.titles",
        display_name: "自述欄",
        fields: [
          {
            id: "e2e.titles.known",
            display_name: "已知公司",
            field_type: "single_line_text",
            requirement: "optional",
            declaration_tag: "TAG-E2E-T-KNOWN",
            declaration_tag_history: [],
            is_active: true,
            photo_slots: [],
          },
        ],
      },
      photoGroup("uav.photos", "uav.front", "UAV 正面"),
      photoGroup("gcs.photos", "gcs.front", "GCS 正面"),
      photoGroup("environment.photos", "environment.overview", "環境總覽"),
    ],
  };
}

test("標題辨認與未知 Tag 里程碑：掃描見標題與未定列，建欄後重掃確認標準", async ({
  page,
  request,
}) => {
  const catalog = await request.put("/api/project-information/catalog", {
    data: seedCatalog(),
  });
  expect(catalog.ok()).toBeTruthy();

  await copyFile(path.resolve("e2e/fixtures/titles-milestone-template.docx"), workingDocx);

  await page.goto("/settings/project-information");
  await expect(page.getByRole("heading", { name: "專案資訊設定" })).toBeVisible();

  await page.getByRole("tab", { name: "自我宣告表範本" }).click();
  await page.getByLabel("範本路徑").fill(workingDocx);
  await page.getByRole("button", { name: /儲\s*存\s*路\s*徑/ }).click();

  await expect(page.getByText("範本路徑已儲存")).toBeVisible();
  await expect(page.getByText(/發現問題 2 項/)).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "標題" })).toBeVisible();

  const knownRow = page.getByRole("row", { name: /TAG-E2E-T-KNOWN/ });
  await expect(knownRow.getByText("公司全稱標題")).toBeVisible();
  await expect(knownRow.getByText("正確")).toBeVisible();

  const unknownRow = page.getByRole("row", { name: /TAG-E2E-T-NEW/ });
  await expect(unknownRow.getByText("未定")).toBeVisible();
  await expect(unknownRow.getByText("新增聯絡窗口標題")).toBeVisible();
  await expect(unknownRow.getByText("錯誤")).toBeVisible();
  await expect(unknownRow.getByText("純文字")).toBeVisible();

  await expect(page.getByText("未知 Tag")).toBeVisible();
  await expect(page.getByText(/附近文字：備註說明/)).toBeVisible();
  await expect(page.getByText("標題：待補標題")).toBeVisible();

  await expect(page.getByText("TAG-E2E-T-PIC")).toHaveCount(0);
  await expect(page.getByText("掃描尚未完全通過，無法確認")).toBeVisible();

  await page.getByRole("tab", { name: "欄位與分組" }).click();
  const titlesGroup = page
    .getByRole("heading", { name: "自述欄 (e2e.titles)" })
    .locator("xpath=ancestor::section[1]");
  await titlesGroup.getByRole("button", { name: /新\s*增\s*欄\s*位/ }).click();
  await titlesGroup.getByRole("button", { name: /新\s*增\s*欄\s*位/ }).click();

  await titlesGroup.getByLabel("欄位 ID", { exact: true }).nth(1).fill("e2e.titles.new");
  await titlesGroup.getByLabel("欄位 ID", { exact: true }).nth(2).fill("e2e.titles.memo");

  await titlesGroup.getByRole("button", { name: "從標題選取" }).nth(1).click();
  const titleDialog = page.getByRole("dialog");
  await expect(titleDialog.getByText("從標題選取顯示名稱")).toBeVisible();
  await titleDialog.getByRole("radio", { name: /新增聯絡窗口標題/ }).click();
  await titleDialog.getByRole("button", { name: /選\s*用/ }).click();
  await expect(titleDialog).toHaveCount(0);

  await expect(titlesGroup.getByLabel("欄位顯示名稱", { exact: true }).nth(1)).toHaveValue(
    "新增聯絡窗口標題",
  );
  await expect(titlesGroup.getByLabel("自我宣告表 Tag", { exact: true }).nth(1)).toHaveValue(
    "TAG-E2E-T-NEW",
  );

  await titlesGroup.getByRole("button", { name: "從標題選取" }).nth(2).click();
  const untaggedDialog = page.getByRole("dialog");
  await untaggedDialog.getByRole("radio", { name: /待補標題/ }).click();
  await untaggedDialog.getByRole("button", { name: /選\s*用/ }).click();
  await expect(untaggedDialog).toHaveCount(0);

  await expect(titlesGroup.getByLabel("欄位顯示名稱", { exact: true }).nth(2)).toHaveValue(
    "待補標題",
  );
  await titlesGroup.getByLabel("自我宣告表 Tag", { exact: true }).nth(2).fill("TAG-E2E-T-MEMO");

  await page.getByRole("button", { name: /儲\s*存\s*設\s*定/ }).click();
  await expect(page.getByText("已儲存", { exact: true })).toBeVisible();

  await copyFile(path.resolve("e2e/fixtures/titles-milestone-fixed.docx"), workingDocx);

  await page.getByRole("tab", { name: "自我宣告表範本" }).click();
  await page.getByRole("button", { name: /重\s*新\s*掃\s*描/ }).click();
  await expect(page.getByText("掃描通過")).toBeVisible();

  const fixedUnknownRow = page.getByRole("row", { name: /TAG-E2E-T-NEW/ });
  await expect(fixedUnknownRow.getByText("新增聯絡窗口標題").first()).toBeVisible();
  await expect(fixedUnknownRow.getByText("正確")).toBeVisible();
  const memoRow = page.getByRole("row", { name: /TAG-E2E-T-MEMO/ });
  await expect(memoRow.getByText("待補標題").first()).toBeVisible();
  await expect(page.getByText("TAG-E2E-T-PIC")).toHaveCount(0);

  await page.getByRole("button", { name: /確\s*認\s*為\s*範\s*本\s*標\s*準/ }).click();
  await expect(page.getByText("範本標準已確認")).toBeVisible();
  await expect(page.getByText("已確認", { exact: true })).toBeVisible();

  await rm(workingDocx, { force: true });
  await rm(path.join(sharedDataDir, "project-information", "catalog.json"), {
    force: true,
  });
  await rm(path.join(sharedDataDir, "declaration-template", "selection.json"), {
    force: true,
  });
  await rm(path.join(sharedDataDir, "declaration-template", "approval.json"), {
    force: true,
  });
});
