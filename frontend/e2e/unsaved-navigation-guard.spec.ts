import fs from "node:fs/promises";
import path from "node:path";

import { expect, test } from "@playwright/test";

import { openProjectInformation } from "./workspace-helpers";

const parentRoot = path.resolve("test-results/e2e-guard-projects");
const sharedDataRoot = path.resolve("test-results/e2e-shared-data");

test.afterAll(async () => {
  await fs.rm(parentRoot, { recursive: true, force: true });
  await fs.rm(path.join(sharedDataRoot, "project-information", "catalog.json"), { force: true });
});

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

async function seedCatalog(request: import("@playwright/test").APIRequestContext) {
  const response = await request.put("/api/project-information/catalog", {
    data: {
      groups: [
        {
          id: "e2e.guard",
          display_name: "守門資訊",
          fields: [
            {
              id: "e2e.guard.note",
              display_name: "守門備註",
              field_type: "single_line_text",
              requirement: "optional",
              declaration_tag: null,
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
  expect(response.ok()).toBeTruthy();
}

async function seedActiveStandard(
  request: import("@playwright/test").APIRequestContext,
  suffix: string,
) {
  const created = await request.post("/api/standards");
  expect(created.ok()).toBeTruthy();
  const draft = await created.json();
  const updated = await request.put(`/api/standards/${draft.standard_version_id}`, {
    data: {
      name: "E2E 守門規範",
      standard_id: `e2e-unsaved-guard-${suffix}`,
      version: "1.0",
      release_date: "2026-01-15",
      doc_moda_no: "數位韌性字第1155000517號",
      doc_motc_no: "交航字第11500099111號",
      chapters: [
        {
          chapter_id: "6",
          name: "無人機系統",
          test_items: [
            {
              test_item_id: "6.1.1",
              name: "測項",
              targets: ["UAV"],
              purpose: "目的",
              method: "方法",
              criteria: ["條件"],
              criteria_logic: "AND",
            },
          ],
        },
      ],
    },
  });
  expect(updated.ok()).toBeTruthy();
  const activated = await request.post(`/api/standards/${draft.standard_version_id}/activate`);
  expect(activated.ok()).toBeTruthy();
  return (await activated.json()) as { standard_version_id: string };
}

async function createProject(
  request: import("@playwright/test").APIRequestContext,
  standardVersionId: string,
  name: string,
) {
  const created = await request.post("/api/projects", {
    data: {
      name,
      parent_path: parentRoot,
      standard_version_id: standardVersionId,
      chapter_ids: ["6"],
      values: {},
    },
  });
  expect(created.ok()).toBeTruthy();
  return (await created.json()) as { path: string };
}

test("專案工作區有未儲存變更時頁內導覽先提醒", async ({ page, request }) => {
  await fs.rm(parentRoot, { recursive: true, force: true });
  await fs.mkdir(parentRoot, { recursive: true });
  await seedCatalog(request);
  const standard = await seedActiveStandard(request, "workspace");
  const created = await createProject(request, standard.standard_version_id, "E2E 守門專案");

  await page.goto(`/projects/workspace?path=${encodeURIComponent(created.path)}`);
  await expect(page.getByRole("heading", { name: "專案工作區" })).toBeVisible();

  await openProjectInformation(page);
  await page.getByLabel("專案名稱").fill("E2E 守門改名");
  await expect(page.getByText("未儲存", { exact: true })).toBeVisible();

  await page.getByRole("link", { name: "檢測規範管理" }).click();
  await expect(page.getByText("尚有未儲存的變更", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "繼續編輯" }).click();
  await expect(page.getByText("尚有未儲存的變更", { exact: true })).toHaveCount(0);
  await expect(page.getByLabel("專案名稱")).toHaveValue("E2E 守門改名");

  await page.getByRole("link", { name: "檢測規範管理" }).click();
  await expect(page.getByText("尚有未儲存的變更", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "放棄變更並離開" }).click();
  await expect(page.getByRole("heading", { name: "檢測規範管理" })).toBeVisible();
});

test("專案資訊設定有未儲存變更時頁內導覽先提醒", async ({ page, request }) => {
  await fs.rm(parentRoot, { recursive: true, force: true });
  await fs.mkdir(parentRoot, { recursive: true });
  await seedCatalog(request);
  await seedActiveStandard(request, "info");

  await page.goto("/settings/project-information");
  await expect(page.getByRole("heading", { name: "專案資訊設定" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "分組顯示名稱" })).toHaveValue("守門資訊");

  await page.getByRole("textbox", { name: "分組顯示名稱" }).fill("守門資訊改名");
  await expect(page.getByText("未儲存", { exact: true })).toBeVisible();

  await page.getByRole("link", { name: "檢測工具管理" }).click();
  await expect(page.getByText("尚有未儲存的變更", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "繼續編輯" }).click();
  await expect(page.getByText("尚有未儲存的變更", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "分組顯示名稱" })).toHaveValue("守門資訊改名");

  await page.getByRole("link", { name: "檢測工具管理" }).click();
  await expect(page.getByText("尚有未儲存的變更", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "放棄變更並離開" }).click();
  await expect(page.getByRole("heading", { name: "檢測工具管理" })).toBeVisible();
});
