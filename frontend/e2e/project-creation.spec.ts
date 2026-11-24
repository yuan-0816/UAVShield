import fs from "node:fs/promises";
import path from "node:path";

import { expect, test } from "@playwright/test";

const parentRoot = path.resolve("test-results/e2e-projects");
const sharedDataRoot = path.resolve("test-results/e2e-shared-data");

test.afterAll(async () => {
  await fs.rm(sharedDataRoot, { recursive: true, force: true });
  await fs.rm(parentRoot, { recursive: true, force: true });
});

async function seedCatalog(request: import("@playwright/test").APIRequestContext) {
  const catalog = {
    groups: [
      {
        id: "e2e.general",
        display_name: "一般",
        fields: [
          {
            id: "e2e.client",
            display_name: "委託單位",
            field_type: "single_line_text",
            requirement: "required_on_create",
          },
        ],
      },
      {
        id: "e2e.photos",
        display_name: "照片",
        fields: [
          {
            id: "uav.photos",
            display_name: "UAV 照片",
            field_type: "photo_group",
            photo_slots: [
              { id: "uav.front", display_name: "UAV 正面", requirement: "required_before_report" },
            ],
          },
          {
            id: "gcs.photos",
            display_name: "GCS 照片",
            field_type: "photo_group",
            photo_slots: [
              { id: "gcs.front", display_name: "GCS 正面", requirement: "required_before_report" },
            ],
          },
          {
            id: "environment.photos",
            display_name: "環境照片",
            field_type: "photo_group",
            photo_slots: [
              {
                id: "environment.overview",
                display_name: "檢測環境總覽",
                requirement: "required_before_report",
              },
            ],
          },
        ],
      },
    ],
  };
  const response = await request.put("/api/project-information/catalog", { data: catalog });
  expect(response.ok()).toBeTruthy();
}

async function seedActiveStandard(
  request: import("@playwright/test").APIRequestContext,
  suffix = "creation",
) {
  const created = await request.post("/api/standards");
  expect(created.ok()).toBeTruthy();
  const draft = await created.json();
  const updated = await request.put(`/api/standards/${draft.standard_version_id}`, {
    data: {
      name: `E2E 專案建立規範 ${suffix}`,
      standard_id: `e2e-project-${suffix}`,
      version: "1.0",
      release_date: "2026-01-15",
      doc_moda_no: "數位韌性字第1155000517號",
      doc_motc_no: "交航字第11500099111號",
      chapters: [
        {
          chapter_id: "8.1",
          name: "一般安全",
          test_items: [
            {
              test_item_id: "8.1.1",
              name: "測項",
              targets: ["UAV"],
              purpose: "目的",
              method: "方法",
              criteria: ["條件"],
              criteria_logic: "AND",
            },
          ],
        },
        {
          chapter_id: "6",
          name: "無人機系統",
          test_items: [
            {
              test_item_id: "6.1.1",
              name: "測項",
              targets: ["GCS"],
              purpose: "目的",
              method: "方法",
              criteria: ["條件"],
              criteria_logic: "OR",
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

test("選擇儲存位置與規範版本可原子建立專案並鎖定規範", async ({ page, request }) => {
  await fs.rm(parentRoot, { recursive: true, force: true });
  await fs.mkdir(parentRoot, { recursive: true });
  await seedCatalog(request);
  const standard = await seedActiveStandard(request, "creation-a");

  await page.goto("/projects/new");
  await expect(page.getByRole("heading", { name: "建立專案" })).toBeVisible();

  await page.getByPlaceholder("請選擇或輸入上層資料夾完整路徑").fill(parentRoot);
  await page.getByLabel("專案名稱").fill("E2E 建立專案");
  await expect(page.getByText(`${parentRoot}\\E2E 建立專案`)).toBeVisible();

  await page.getByRole("combobox").click();
  await page.getByText("E2E 專案建立規範 creation-a 1.0").click();
  await expect(page.getByText("8.1 一般安全")).toBeVisible();

  await page.getByText("6 無人機系統").click();
  await page.getByLabel(/委託單位/).fill("E2E 委託單位");

  await page.getByRole("button", { name: "建立專案" }).click();
  await expect(page.getByText("規範將永久鎖定")).toBeVisible();
  await page.getByRole("button", { name: "確認建立" }).click();

  await expect(page.getByRole("navigation", { name: "專案主導覽" })).toBeVisible();
  await expect(page.getByText("E2E 委託單位")).not.toBeVisible();

  const locked = await request.get(`/api/standards/${standard.standard_version_id}`);
  expect(locked.ok()).toBeTruthy();
  expect((await locked.json()).structure_locked).toBe(true);

  await page.goto("/projects/new");
  await page.getByPlaceholder("請選擇或輸入上層資料夾完整路徑").fill(parentRoot);
  await page.getByLabel("專案名稱").fill("E2E 建立專案二");
  await page.getByRole("combobox").click();
  await page.getByText("E2E 專案建立規範 creation-a 1.0").click();
  await page.getByText("6 無人機系統").click();
  await page.getByLabel(/委託單位/).fill("E2E 委託單位");
  await page.getByRole("button", { name: "建立專案" }).click();
  await expect(page.getByRole("navigation", { name: "專案主導覽" })).toBeVisible();
});

test("既有目標資料夾永不覆寫", async ({ page, request }) => {
  await fs.rm(parentRoot, { recursive: true, force: true });
  await fs.mkdir(parentRoot, { recursive: true });
  await seedCatalog(request);
  await seedActiveStandard(request, "creation-b");

  await page.goto("/projects/new");
  await page.getByPlaceholder("請選擇或輸入上層資料夾完整路徑").fill(parentRoot);
  await page.getByLabel("專案名稱").fill("重複專案");
  await page.getByRole("combobox").click();
  await page.getByText("E2E 專案建立規範 creation-b 1.0").click();
  await page.getByText("6 無人機系統").click();
  await page.getByLabel(/委託單位/).fill("單位");
  await page.getByRole("button", { name: "建立專案" }).click();
  await page.getByRole("button", { name: "確認建立" }).click();
  await expect(page.getByRole("navigation", { name: "專案主導覽" })).toBeVisible();

  await page.goto("/projects/new");
  await page.getByPlaceholder("請選擇或輸入上層資料夾完整路徑").fill(parentRoot);
  await page.getByLabel("專案名稱").fill("重複專案");
  await page.getByRole("combobox").click();
  await page.getByText("E2E 專案建立規範 creation-b 1.0").click();
  await page.getByText("6 無人機系統").click();
  await page.getByLabel(/委託單位/).fill("單位");
  await page.getByRole("button", { name: "建立專案" }).click();
  await expect(page.getByText("目標資料夾已存在，請更換專案名稱或儲存位置")).toBeVisible();
});
