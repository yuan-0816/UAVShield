import { expect, test } from "@playwright/test";
import { rm } from "node:fs/promises";
import path from "node:path";

const sharedDataDir = path.resolve("test-results/e2e-shared-data");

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

test("自我宣告表範本頁籤可掃描並定位未知 Tag", async ({ page, request }) => {
  const catalog = await request.put("/api/project-information/catalog", {
    data: {
      groups: [
        {
          id: "e2e.decl",
          display_name: "自述",
          fields: [
            {
              id: "e2e.decl.name",
              display_name: "名稱",
              field_type: "single_line_text",
              requirement: "optional",
              declaration_tag: "TAG-E2E-001",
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
    },
  });
  expect(catalog.ok()).toBeTruthy();

  await page.goto("/settings/project-information");
  await expect(page.getByRole("heading", { name: "專案資訊設定" })).toBeVisible();

  await page.getByRole("tab", { name: "自我宣告表範本" }).click();
  await expect(page.getByText("預期製作清單")).toBeVisible();
  await expect(page.getByText("TAG-E2E-001")).toBeVisible();

  const fixture = path.resolve("e2e/fixtures/blank-template.docx");
  await page.getByLabel("範本路徑").fill(fixture);
  await page.getByRole("button", { name: "儲存路徑" }).click();

  await expect(page.getByText("範本路徑已儲存")).toBeVisible();
  await expect(page.getByText("發現問題 1 項")).toBeVisible();
  const row = page.getByRole("row", { name: /TAG-E2E-001/ });
  await expect(row.getByText("正確")).toBeVisible();
  await expect(row.getByText("純文字")).toBeVisible();
  await expect(row.getByText("單一")).toBeVisible();
  await expect(row.getByText("空白")).toBeVisible();
  await expect(row.getByText("unit-")).toBeVisible();
  await expect(page.getByText("未知 Tag")).toBeVisible();
  await expect(page.getByText("UNKNOWN-E2E").first()).toBeVisible();
  const unknownRow = page.getByRole("row", { name: /UNKNOWN-E2E/ });
  await expect(unknownRow.getByText("未定")).toBeVisible();

  await page.getByRole("button", { name: "重新掃描" }).click();
  await expect(page.getByText("發現問題 1 項")).toBeVisible();

  await rm(path.join(sharedDataDir, "project-information", "catalog.json"), { force: true });
  await rm(path.join(sharedDataDir, "declaration-template", "selection.json"), { force: true });
});

test("重複 Tag 可同步並確認為範本標準，目錄變更後需重新確認", async ({ page, request }) => {
  const catalog = await request.put("/api/project-information/catalog", {
    data: {
      groups: [
        {
          id: "e2e.decl",
          display_name: "自述",
          fields: [
            {
              id: "e2e.decl.name",
              display_name: "名稱",
              field_type: "single_line_text",
              requirement: "optional",
              declaration_tag: "TAG-E2E-001",
              declaration_tag_history: [],
              is_active: true,
              photo_slots: [],
            },
            {
              id: "e2e.decl.other",
              display_name: "其他",
              field_type: "single_line_text",
              requirement: "optional",
              declaration_tag: "TAG-E2E-002",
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
    },
  });
  expect(catalog.ok()).toBeTruthy();

  const { copyFile } = await import("node:fs/promises");
  const working = path.resolve("test-results/e2e-template-working.docx");
  await copyFile(path.resolve("e2e/fixtures/duplicate-template.docx"), working);

  await page.goto("/settings/project-information");
  await page.getByRole("tab", { name: "自我宣告表範本" }).click();
  await page.getByLabel("範本路徑").fill(working);
  await page.getByRole("button", { name: "儲存路徑" }).click();

  await expect(page.getByText("範本路徑已儲存")).toBeVisible();
  await expect(page.getByText("發現問題 1 項")).toBeVisible();
  const scanRegion = page.getByRole("region", { name: "掃描結果" });
  await expect(scanRegion.getByText("錯誤：未同步")).toBeVisible();
  await expect(page.getByRole("row", { name: /TAG-E2E-002/ })).toBeVisible();
  await expect(scanRegion.getByRole("list")).toHaveCount(0);

  const statusHeader = page.getByRole("columnheader", { name: /^狀態/ });
  await statusHeader.getByRole("button").click();
  await page.getByRole("menuitem", { name: /錯誤/ }).click();
  await page.getByRole("button", { name: /確\s*定/ }).click();
  await expect(page.getByRole("row", { name: /TAG-E2E-001/ })).toBeVisible();
  await expect(page.getByRole("row", { name: /TAG-E2E-002/ })).toHaveCount(0);

  await statusHeader.getByRole("button").click();
  await page.getByRole("button", { name: /重\s*設/ }).click();
  await page.getByRole("button", { name: /確\s*定/ }).click();
  await expect(page.getByRole("row", { name: /TAG-E2E-002/ })).toBeVisible();

  await page.getByRole("button", { name: "查看同步計畫" }).click();
  await expect(page.getByText("待同步")).toBeVisible();

  await page.getByRole("button", { name: "套用同步" }).click();
  await expect(page.getByText("同步已套用，共綁定 1 組重複控制項")).toBeVisible();
  await expect(scanRegion.getByText("已同步")).toBeVisible();
  await expect(page.getByText("掃描通過")).toBeVisible();

  await page.getByRole("button", { name: "確認為範本標準" }).click();
  await expect(page.getByText("範本標準已確認")).toBeVisible();
  await expect(page.getByText("已確認", { exact: true })).toBeVisible();

  const changed = await request.put("/api/project-information/catalog", {
    data: {
      groups: [
        {
          id: "e2e.decl",
          display_name: "自述",
          fields: [
            {
              id: "e2e.decl.name",
              display_name: "名稱",
              field_type: "single_line_text",
              requirement: "optional",
              declaration_tag: "TAG-E2E-003",
              declaration_tag_history: ["TAG-E2E-001"],
              is_active: true,
              photo_slots: [],
            },
            {
              id: "e2e.decl.other",
              display_name: "其他",
              field_type: "single_line_text",
              requirement: "optional",
              declaration_tag: "TAG-E2E-002",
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
    },
  });
  expect(changed.ok(), await changed.text()).toBeTruthy();
  await page.reload();
  await page.getByRole("tab", { name: "自我宣告表範本" }).click();
  await expect(page.getByText("目錄已變更，需重新確認")).toBeVisible();

  await rm(working, { force: true });
  await rm(path.join(sharedDataDir, "project-information", "catalog.json"), { force: true });
  await rm(path.join(sharedDataDir, "declaration-template", "selection.json"), { force: true });
  await rm(path.join(sharedDataDir, "declaration-template", "approval.json"), { force: true });
});
