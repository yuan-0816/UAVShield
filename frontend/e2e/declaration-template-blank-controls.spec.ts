import { expect, test } from "@playwright/test";
import { copyFile, rm } from "node:fs/promises";
import path from "node:path";

// OOXML deviation note (per AGENTS.md): e2e/fixtures/blank-controls-template.docx
// is generated with stdlib zipfile like make-template-fixture.py; the blank
// placeholder flag is written as ``w:showingPlcHdr`` inside ``w:sdtContent``
// while real Word writes it inside ``w:sdtPr``. The scanner accepts both.

const sharedDataDir = path.resolve("test-results/e2e-shared-data");
const workingDocx = path.resolve("test-results/e2e-blank-controls-working.docx");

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
        id: "e2e.blank",
        display_name: "自述欄",
        fields: [
          {
            id: "e2e.blank.known",
            display_name: "已知公司",
            field_type: "single_line_text",
            requirement: "optional",
            declaration_tag: "TAG-E2E-B-KNOWN",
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

test("空白 Tag 個別控制項展開：工作複本掃描見兩個控制項", async ({ page, request }) => {
  const catalog = await request.put("/api/project-information/catalog", {
    data: seedCatalog(),
  });
  expect(catalog.ok()).toBeTruthy();

  await copyFile(path.resolve("e2e/fixtures/blank-controls-template.docx"), workingDocx);

  await page.goto("/settings/project-information");
  await expect(page.getByRole("heading", { name: "專案資訊設定" })).toBeVisible();

  await page.getByRole("tab", { name: "自我宣告表範本" }).click();
  await page.getByLabel("範本路徑").fill(workingDocx);
  await page.getByRole("button", { name: /儲\s*存\s*路\s*徑/ }).click();

  await expect(page.getByText("範本路徑已儲存")).toBeVisible();
  await expect(page.getByText(/發現問題 1 項/)).toBeVisible();

  const blankRow = page.getByRole("row", { name: /（空白）/ });
  await expect(blankRow.getByText("錯誤：空白 Tag，控制項 2 個")).toBeVisible();

  await blankRow.getByRole("button").click();
  const detailsList = page.getByRole("list", { name: "個別控制項" });
  await expect(detailsList).toBeVisible();
  const items = detailsList.getByRole("listitem");
  await expect(items).toHaveCount(2);
  await expect(items.nth(0).getByText("標題：待補一")).toBeVisible();
  await expect(items.nth(0).getByText("附近文字：備註一：")).toBeVisible();
  await expect(items.nth(1).getByText("標題：待補二")).toBeVisible();
  await expect(items.nth(1).getByText("附近文字：備註二：")).toBeVisible();

  const knownRow = page.getByRole("row", { name: /TAG-E2E-B-KNOWN/ });
  await expect(knownRow.getByText("正確")).toBeVisible();
  await expect(knownRow.getByRole("button")).toHaveCount(0);

  await expect(page.getByText("掃描尚未完全通過，無法確認")).toBeVisible();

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
