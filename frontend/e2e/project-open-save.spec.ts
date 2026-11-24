import fs from "node:fs/promises";
import path from "node:path";

import { expect, test } from "@playwright/test";

import { openProjectInformation, openProjectSummary } from "./workspace-helpers";

const parentRoot = path.resolve("test-results/e2e-project-open");
const sharedDataRoot = path.resolve("test-results/e2e-shared-data");

test.afterAll(async () => {
  await fs.rm(sharedDataRoot, { recursive: true, force: true });
  await fs.rm(parentRoot, { recursive: true, force: true });
});

async function seedCatalog(request: import("@playwright/test").APIRequestContext) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const current = await request.get("/api/project-information/catalog");
    expect(current.ok()).toBeTruthy();
    const existing = (await current.json()) as {
      groups: Array<{
        id: string;
        display_name: string;
        fields: Array<{ id: string; [key: string]: unknown }>;
      }>;
    };
    if (existing.groups.some((group) => group.id === "e2e.open.general")) {
      return;
    }
    const groups = [...existing.groups];
    const photoGroupIds = new Set<string>();
    for (const group of groups) {
      for (const field of group.fields ?? []) {
        if (["uav.photos", "gcs.photos", "environment.photos"].includes(field.id)) {
          photoGroupIds.add(field.id);
        }
      }
    }
    groups.push({
      id: "e2e.open.general",
      display_name: "開啟一般",
      fields: [
        { id: "e2e.open.client", display_name: "開啟委託單位", field_type: "single_line_text" },
        { id: "e2e.open.date", display_name: "開啟檢測日期", field_type: "date" },
      ] as Array<{ id: string; [key: string]: unknown }>,
    });
    if (photoGroupIds.size === 0) {
      groups.push({
        id: "e2e.open.photos",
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
        ] as Array<{ id: string; [key: string]: unknown }>,
      });
    }
    const response = await request.put("/api/project-information/catalog", { data: { groups } });
    if (response.ok()) {
      return;
    }
  }
  throw new Error("seedCatalog failed after retries due to concurrent catalog updates");
}

async function seedActiveStandard(
  request: import("@playwright/test").APIRequestContext,
  suffix = "open-save",
) {
  const created = await request.post("/api/standards");
  expect(created.ok()).toBeTruthy();
  const draft = await created.json();
  const updated = await request.put(`/api/standards/${draft.standard_version_id}`, {
    data: {
      name: "E2E 開啟儲存規範",
      standard_id: `e2e-open-save-${suffix}`,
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

async function createProject(
  request: import("@playwright/test").APIRequestContext,
  standardVersionId: string,
) {
  const catalogResponse = await request.get("/api/project-information/catalog");
  expect(catalogResponse.ok()).toBeTruthy();
  const catalog = (await catalogResponse.json()) as {
    groups: Array<{
      fields: Array<{
        id: string;
        display_name: string;
        field_type: string;
        requirement: string;
        is_active: boolean;
      }>;
    }>;
  };
  const values: Record<string, unknown> = { "e2e.open.client": "原始單位" };
  for (const group of catalog.groups ?? []) {
    for (const field of group.fields ?? []) {
      if (!field.is_active || field.field_type === "photo_group") continue;
      if (field.requirement !== "required_on_create") continue;
      if (field.id in values) continue;
      switch (field.field_type) {
        case "single_line_text":
          values[field.id] = "建立必填";
          break;
        case "multi_line_text":
          values[field.id] = "建立必填";
          break;
        case "date":
          values[field.id] = "2026-10-28";
          break;
        case "datetime_hour":
          values[field.id] = "2026-10-28 10:00";
          break;
        case "name_list":
          values[field.id] = ["建立人員"];
          break;
      }
    }
  }
  const created = await request.post("/api/projects", {
    data: {
      name: "E2E 開啟專案",
      parent_path: parentRoot,
      standard_version_id: standardVersionId,
      chapter_ids: ["6"],
      values,
    },
  });
  expect(created.ok()).toBeTruthy();
  return (await created.json()) as { path: string; project_id: string };
}

test("開啟既有專案可編輯名稱資訊與範圍並以一次儲存提交", async ({ page, request }) => {
  await fs.rm(parentRoot, { recursive: true, force: true });
  await fs.mkdir(parentRoot, { recursive: true });
  await seedCatalog(request);
  const standard = await seedActiveStandard(request, "main");
  const created = await createProject(request, standard.standard_version_id);

  await page.route("**/api/picker/folder", async (route) => {
    await route.fulfill({ json: { status: "selected", path: created.path } });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "開啟專案" }).click();

  await expect(page.getByRole("navigation", { name: "專案主導覽" })).toBeVisible();
  const summary = await openProjectSummary(page);
  await expect(summary.getByText(created.project_id)).toBeVisible();
  await expect(summary.getByText("E2E 開啟儲存規範 1.0")).toBeVisible();
  await openProjectInformation(page);
  await expect(page.getByLabel("專案名稱")).toHaveValue("E2E 開啟專案");
  await expect(page.getByLabel("開啟委託單位")).toHaveValue("原始單位");

  await page.getByLabel("專案名稱").fill("E2E 改名專案");
  await page.getByLabel("開啟委託單位").fill("新單位");
  await page.getByLabel("開啟檢測日期").fill("2026-10-28");
  await expect(page.getByText("未儲存", { exact: true })).toBeVisible();

  await page.getByRole("tab", { name: "檢測範圍" }).click();
  await page.getByText("8.1 一般安全").click();
  await expect(page.getByText("檢測範圍尚未儲存")).toBeVisible();

  await page.getByRole("button", { name: "儲存專案" }).click();
  await expect(page.getByText("已儲存", { exact: true })).toBeVisible();

  await page.goto(`/projects/workspace?path=${encodeURIComponent(created.path)}`);
  await openProjectInformation(page);
  await expect(page.getByLabel("專案名稱")).toHaveValue("E2E 改名專案");
  await expect(page.getByLabel("開啟委託單位")).toHaveValue("新單位");
  await expect(page.getByLabel("開啟檢測日期")).toHaveValue("2026-10-28");
});

test("基本照片可選擇暫存儲存並在重開後顯示縮圖", async ({ page, request }) => {
  await fs.rm(parentRoot, { recursive: true, force: true });
  await fs.mkdir(parentRoot, { recursive: true });
  await seedCatalog(request);
  const standard = await seedActiveStandard(request, "photo");
  const created = await createProject(request, standard.standard_version_id);

  const pngBase64 =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
  const uploadPath = path.join(parentRoot, "upload-front.png");
  await fs.writeFile(uploadPath, Buffer.from(pngBase64, "base64"));

  await page.goto(`/projects/workspace?path=${encodeURIComponent(created.path)}`);
  await expect(page.getByRole("navigation", { name: "專案主導覽" })).toBeVisible();
  await openProjectInformation(page);
  await expect(page.getByLabel("選擇照片：UAV 正面")).toBeVisible();

  await page.getByLabel("選擇照片：UAV 正面").setInputFiles(uploadPath);
  await expect(page.getByText("未儲存・新照片")).toBeVisible();

  await page.getByRole("button", { name: "儲存專案" }).click();
  await expect(page.getByText("專案已儲存")).toBeVisible();
  await expect(page.getByText("uav.front.png")).toBeVisible();

  const thumbnail = page.getByAltText("照片預覽：UAV 正面");
  await expect(thumbnail).toBeVisible();
  const content = await request.get(
    `/api/projects/photos/content?path=${encodeURIComponent(created.path)}&slot_id=uav.front`,
  );
  expect(content.ok()).toBeTruthy();
  expect(content.headers()["content-type"]).toBe("image/png");

  await page.reload();
  await expect(page.getByRole("navigation", { name: "專案主導覽" })).toBeVisible();
  await openProjectInformation(page);
  await expect(page.getByText("uav.front.png")).toBeVisible();
});

test("無效資料夾開啟顯示具體錯誤且不建立檔案", async ({ page, request }) => {
  await fs.rm(parentRoot, { recursive: true, force: true });
  await fs.mkdir(parentRoot, { recursive: true });
  await seedCatalog(request);
  await seedActiveStandard(request, "invalid");
  const emptyDir = path.join(parentRoot, "empty-folder");
  await fs.mkdir(emptyDir, { recursive: true });

  await page.route("**/api/picker/folder", async (route) => {
    await route.fulfill({ json: { status: "selected", path: emptyDir } });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "開啟專案" }).click();

  await expect(page.getByText("找不到專案設定，請確認選擇的資料夾包含專案設定")).toBeVisible();
  const entries = await fs.readdir(emptyDir);
  expect(entries).toEqual([]);
});
