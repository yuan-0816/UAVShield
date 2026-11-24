import fs from "node:fs/promises";
import path from "node:path";

import { expect, test } from "@playwright/test";

import { openProjectInformation, openProjectSummary } from "./workspace-helpers";

const parentRoot = path.resolve("test-results/e2e-atomic-projects");
const customerRoot = path.resolve("test-results/e2e-atomic-customers");
const sharedDataRoot = path.resolve("test-results/e2e-shared-data");

test.afterAll(async () => {
  await fs.rm(parentRoot, { recursive: true, force: true });
  await fs.rm(customerRoot, { recursive: true, force: true });
  // Catalog replacement forbids permanently deleting fields, so later specs
  // that replace the catalog would reject our leftover field ids. Remove the
  // catalog and template selection/approval files to restore an empty state.
  await fs.rm(path.join(sharedDataRoot, "project-information", "catalog.json"), { force: true });
  await fs.rm(path.join(sharedDataRoot, "declaration-template", "selection.json"), {
    force: true,
  });
  await fs.rm(path.join(sharedDataRoot, "declaration-template", "approval.json"), { force: true });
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
          id: "e2e.atomic",
          display_name: "原子資訊",
          fields: [
            {
              id: "e2e.atomic.client",
              display_name: "原子委託單位",
              field_type: "single_line_text",
              requirement: "optional",
              declaration_tag: "TAG-E2E-ATOMIC",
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
      name: "E2E 原子儲存規範",
      standard_id: `e2e-atomic-save-${suffix}`,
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
  name: string,
) {
  const created = await request.post("/api/projects", {
    data: {
      name,
      parent_path: parentRoot,
      standard_version_id: standardVersionId,
      chapter_ids: ["6"],
      values: { "e2e.atomic.client": "原始單位" },
    },
  });
  expect(created.ok()).toBeTruthy();
  return (await created.json()) as { path: string; project_id: string };
}

const PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

test("原子儲存提交名稱資訊範圍照片與宣告表並重開驗證", async ({ page, request }) => {
  await fs.rm(parentRoot, { recursive: true, force: true });
  await fs.rm(customerRoot, { recursive: true, force: true });
  await fs.mkdir(parentRoot, { recursive: true });
  await fs.mkdir(customerRoot, { recursive: true });
  await seedCatalog(request);
  const standard = await seedActiveStandard(request, "main");
  const created = await createProject(request, standard.standard_version_id, "E2E 原子專案");

  // 範本掃描：經 picker 服務介面注入確定性實作（HTTP 樁，不開原生對話框）。
  await page.goto("/settings/project-information");
  await expect(page.getByRole("heading", { name: "專案資訊設定" })).toBeVisible();
  await page.getByRole("tab", { name: "自我宣告表範本" }).click();
  const templatePath = path.resolve("e2e/fixtures/atomic-template.docx");
  await page.route("**/api/picker/docx", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ status: "selected", path: templatePath }),
    });
  });
  await page.getByRole("button", { name: "選擇 DOCX" }).click();
  await expect(page.getByText("範本路徑已儲存")).toBeVisible();
  await expect(page.getByText("掃描通過")).toBeVisible();
  await page.unroute("**/api/picker/docx");

  // 工作區：改名、改值、加範圍、暫存照片、匯入宣告表，一次儲存。
  await page.goto(`/projects/workspace?path=${encodeURIComponent(created.path)}`);
  await expect(page.getByRole("navigation", { name: "專案主導覽" })).toBeVisible();
  const summary = await openProjectSummary(page);
  await expect(summary.getByText(created.project_id)).toBeVisible();

  await openProjectInformation(page);
  await page.getByLabel("專案名稱").fill("E2E 原子改名");
  await page.getByLabel("原子委託單位").fill("手動暫定值");
  await expect(page.getByText("未儲存", { exact: true })).toBeVisible();

  await page.getByRole("tab", { name: "檢測範圍" }).click();
  await page.getByText("8.1 一般安全").click();
  await expect(page.getByText("檢測範圍尚未儲存")).toBeVisible();
  await page.getByRole("tab", { name: "專案資訊" }).click();

  const uploadA = path.join(customerRoot, "upload-a.png");
  await fs.writeFile(uploadA, Buffer.from(PNG_BASE64, "base64"));
  await expect(page.getByLabel("選擇照片：UAV 正面")).toBeVisible();
  await page.getByLabel("選擇照片：UAV 正面").setInputFiles(uploadA);
  await expect(page.getByText("未儲存・新照片")).toBeVisible();

  const customerA = path.join(customerRoot, "customer-a.docx");
  await fs.copyFile(path.resolve("e2e/fixtures/atomic-customer-a.docx"), customerA);
  // 宣告匯入同樣經 picker 服務介面注入確定路徑，不開原生對話框。
  await page.route("**/api/picker/docx", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ status: "selected", path: customerA }),
    });
  });
  await page.getByRole("button", { name: "選擇客戶 DOCX" }).click();
  await expect(page.getByPlaceholder("請輸入客戶 DOCX 完整路徑")).toHaveValue(customerA);
  await page.unroute("**/api/picker/docx");
  await page.getByRole("button", { name: "預覽匯入" }).click();
  await expect(page.getByText("原子甲公司").first()).toBeVisible();
  await expect(page.getByText("未知 Tag")).toBeVisible();
  await expect(page.getByText("UNKNOWN-ATOMIC")).toBeVisible();
  await page.getByRole("button", { name: "確認匯入" }).click();
  await expect(page.getByText("已確認未儲存匯入", { exact: true })).toBeVisible();
  await expect(page.getByText("customer-a.docx")).toBeVisible();
  await expect(page.getByLabel("原子委託單位")).toHaveValue("原子甲公司");

  await page.getByRole("button", { name: "儲存專案" }).click();
  await expect(page.getByText("專案已儲存")).toBeVisible();
  await expect(page.getByText("未儲存", { exact: true })).toHaveCount(0);

  // 正式檔案：照片、宣告表各自就位，封存與垃圾區為空。
  expect(await fs.readdir(path.join(created.path, "documents", "declarations"))).toContain(
    "customer-a.docx",
  );
  expect(await fs.readdir(path.join(created.path, "documents", "declarations", "archive"))).toEqual(
    [],
  );
  expect(await fs.readdir(path.join(created.path, "trash", "project-information", "UAV"))).toEqual(
    [],
  );

  // 重開驗證：名稱、值、範圍、照片、宣告表皆持久。
  await page.reload();
  await expect(page.getByRole("navigation", { name: "專案主導覽" })).toBeVisible();
  await openProjectInformation(page);
  await expect(page.getByLabel("專案名稱")).toHaveValue("E2E 原子改名");
  await expect(page.getByLabel("原子委託單位")).toHaveValue("原子甲公司");
  await expect(page.getByText("customer-a.docx")).toBeVisible();
  await expect(page.getByText("uav.front.png")).toBeVisible();
  const content = await request.get(
    `/api/projects/photos/content?path=${encodeURIComponent(created.path)}&slot_id=uav.front`,
  );
  expect(content.ok()).toBeTruthy();

  // 第二份宣告表：舊檔以唯一名稱封存，不覆蓋。
  const customerB = path.join(customerRoot, "customer-b.docx");
  await fs.copyFile(path.resolve("e2e/fixtures/atomic-customer-b.docx"), customerB);
  await page.route("**/api/picker/docx", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ status: "selected", path: customerB }),
    });
  });
  await page.getByRole("button", { name: "選擇客戶 DOCX" }).click();
  await expect(page.getByPlaceholder("請輸入客戶 DOCX 完整路徑")).toHaveValue(customerB);
  await page.unroute("**/api/picker/docx");
  await page.getByRole("button", { name: "預覽匯入" }).click();
  await expect(page.getByText("原子乙公司").first()).toBeVisible();
  await page.getByRole("button", { name: "確認匯入" }).click();
  await expect(page.getByText("customer-b.docx")).toBeVisible();
  await page.getByRole("button", { name: "儲存專案" }).click();
  await expect(page.getByText("專案已儲存")).toBeVisible();
  const archived = await fs.readdir(
    path.join(created.path, "documents", "declarations", "archive"),
  );
  expect(archived).toHaveLength(1);
  expect(archived[0]).toMatch(/^customer-a_.*\.docx$/);

  // 照片替換：舊原檔移入正確分類垃圾區且不覆蓋。
  const uploadB = path.join(customerRoot, "upload-b.png");
  await fs.writeFile(uploadB, Buffer.from(PNG_BASE64, "base64"));
  await expect(page.getByLabel("替換照片：UAV 正面")).toBeVisible();
  await page.getByLabel("替換照片：UAV 正面").setInputFiles(uploadB);
  await expect(page.getByText("未儲存・將取代原照片")).toBeVisible();
  await page.getByRole("button", { name: "儲存專案" }).click();
  await expect(page.getByText("專案已儲存")).toBeVisible();
  const trashed = await fs.readdir(path.join(created.path, "trash", "project-information", "UAV"));
  expect(trashed).toHaveLength(1);
  expect(trashed[0]).toContain("uav.front");
});

test("儲存失敗回滾並保留畫面編輯供重試", async ({ page, request }) => {
  await fs.rm(parentRoot, { recursive: true, force: true });
  await fs.rm(customerRoot, { recursive: true, force: true });
  await fs.mkdir(parentRoot, { recursive: true });
  await fs.mkdir(customerRoot, { recursive: true });
  await seedCatalog(request);
  const standard = await seedActiveStandard(request, "rollback");
  const created = await createProject(request, standard.standard_version_id, "E2E 回滾專案");

  // 首次載入總覽會讀取檢測工作區並持久化懶建立的作業骨架；等該回應完成，
  // 下方的回滾基準才是穩定的正式資料。
  const workspaceLoaded = page.waitForResponse((response) =>
    response.url().includes("/api/inspection-work/workspace"),
  );
  await page.goto(`/projects/workspace?path=${encodeURIComponent(created.path)}`);
  await workspaceLoaded;
  await expect(page.getByRole("navigation", { name: "專案主導覽" })).toBeVisible();
  await openProjectInformation(page);

  await page.getByLabel("專案名稱").fill("E2E 回滾改名");
  const upload = path.join(customerRoot, "upload-rollback.png");
  await fs.writeFile(upload, Buffer.from(PNG_BASE64, "base64"));
  await expect(page.getByLabel("選擇照片：UAV 正面")).toBeVisible();
  await page.getByLabel("選擇照片：UAV 正面").setInputFiles(upload);
  await expect(page.getByText("未儲存・新照片")).toBeVisible();

  // 刪除暫存檔，模擬磁碟遺失：後端交易必須整筆失敗。
  const stagedDir = path.join(created.path, ".pending-photos");
  const staged = await fs.readdir(stagedDir);
  expect(staged).toHaveLength(1);
  const stagedFile = staged[0];
  expect(stagedFile).toBeDefined();
  await fs.unlink(path.join(stagedDir, stagedFile as string));

  // 回滾基準取按下儲存前一刻的正式資料：首次開啟工作區會持久化懶建立的
  // 檢測作業骨架（讀後寫入屬預期產品行為），那不屬於本次失敗交易。
  const before = await fs.readFile(path.join(created.path, "project.json"), "utf-8");

  await page.getByRole("button", { name: "儲存專案" }).click();
  await expect(page.getByText("儲存失敗", { exact: true })).toBeVisible();
  await expect(page.getByText("暫存照片已遺失，請重新選擇照片")).toBeVisible();

  // 畫面編輯保留：名稱與待辦照片仍在，可修正後重試。
  await expect(page.getByLabel("專案名稱")).toHaveValue("E2E 回滾改名");
  await expect(page.getByText("未儲存・新照片")).toBeVisible();

  // 正式資料未動：設定、垃圾區、封存區皆與儲存前一致。
  expect(await fs.readFile(path.join(created.path, "project.json"), "utf-8")).toBe(before);
  expect(await fs.readdir(path.join(created.path, "trash", "project-information", "UAV"))).toEqual(
    [],
  );
  expect(await fs.readdir(path.join(created.path, "documents", "declarations", "archive"))).toEqual(
    [],
  );

  // 放棄變更只清除本次暫存狀態，已儲存內容不受影響。
  await page.getByRole("button", { name: "放棄變更" }).click();
  await expect(page.getByLabel("專案名稱")).toHaveValue("E2E 回滾專案");
  await expect(page.getByText("未儲存", { exact: true })).toHaveCount(0);
});
