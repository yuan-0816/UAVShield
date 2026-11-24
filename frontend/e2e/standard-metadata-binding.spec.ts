import { expect, test, type Page } from "@playwright/test";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";

import { openProjectInformation } from "./workspace-helpers";

const sharedDataDir = path.resolve("test-results/e2e-shared-data");
const standardsDir = path.join(sharedDataDir, "inspection-standards");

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

const photoGroups = [
  photoGroup("uav.photos", "uav.front", "UAV 正面"),
  photoGroup("gcs.photos", "gcs.front", "GCS 正面"),
  photoGroup("environment.photos", "environment.overview", "環境總覽"),
];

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

async function removeIgnoringLocks(target: string) {
  // Windows can briefly hold the JSON file open in the backend process, so
  // retry instead of failing the test on a transient EBUSY.
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      await rm(target, { force: true });
      return;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EBUSY" || attempt === 4) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
}

async function cleanupCatalog() {
  await removeIgnoringLocks(path.join(sharedDataDir, "project-information", "catalog.json"));
  await removeIgnoringLocks(path.join(sharedDataDir, "declaration-template", "selection.json"));
  await removeIgnoringLocks(path.join(sharedDataDir, "declaration-template", "approval.json"));
}

async function resetSharedState() {
  await cleanupCatalog();
}

test.afterAll(async () => {
  await cleanupCatalog();
  await rm(path.resolve("test-results/e2e-instant-projects"), { recursive: true, force: true });
  await rm(path.resolve("test-results/e2e-meta1-projects"), { recursive: true, force: true });
  await rm(path.resolve("test-results/e2e-date-projects"), { recursive: true, force: true });
  await rm(path.resolve("test-results/e2e-disconnect-working.docx"), { force: true });
  await rm(path.resolve("test-results/e2e-pick-working.docx"), { force: true });
});

test("規範版本文號日期可建立啟用並勘誤即時顯示", async ({ page, request }) => {
  await page.goto("/standards");
  await page.getByRole("button", { name: "建立空白草稿" }).click();
  await expect(page.getByRole("heading", { name: "規範草稿" })).toBeVisible();

  await fillAndSave(page, "規範名稱", "E2E 文號規範");
  await fillAndSave(page, "規範識別碼", "e2e-doc-no");
  await fillAndSave(page, "版本", "2.0");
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

  const activated = page.waitForResponse(
    (response) => response.request().method() === "POST" && response.url().endsWith("/activate"),
  );
  await page.getByRole("button", { name: "啟用" }).click();
  await activated;
  await expect(page.getByRole("button", { name: "退回草稿" })).toBeVisible();
  await page.getByRole("button", { name: "規範資訊" }).click();
  await expect(page.getByLabel("發布日期")).toHaveValue("2026-01-15");
  await expect(page.getByLabel("數位韌性字號")).toHaveValue("數位韌性字第1155000517號");

  await page.goto("/standards");
  await expect(page.getByText("數位韌性字第1155000517號")).toBeVisible();
  await expect(page.getByText("交航字第11500099111號")).toBeVisible();
  await expect(page.getByText("2026-01-15")).toBeVisible();
  await page.getByRole("link", { name: "E2E 文號規範" }).click();
  await expect(page.getByRole("heading", { name: "E2E 文號規範" })).toBeVisible();

  await resetSharedState();
  const seedCatalog = await request.put("/api/project-information/catalog", {
    data: { groups: [...photoGroups] },
  });
  expect(seedCatalog.ok()).toBeTruthy();
  const standardsList = await request.get("/api/standards");
  const listedGroups = (
    (await standardsList.json()) as {
      groups: Array<{ standard_id: string; versions: Array<{ standard_version_id: string }> }>;
    }
  ).groups;
  const docVersionId = listedGroups.find((group) => group.standard_id === "e2e-doc-no")?.versions[0]
    ?.standard_version_id;
  expect(docVersionId).toBeTruthy();
  const parentRoot = path.resolve("test-results/e2e-meta1-projects");
  await rm(parentRoot, { recursive: true, force: true });
  await mkdir(parentRoot, { recursive: true });
  const createdProject = await request.post("/api/projects", {
    data: {
      name: "E2E 文號鎖定專案",
      parent_path: parentRoot,
      standard_version_id: docVersionId,
      chapter_ids: ["6"],
      values: {},
    },
  });
  expect(createdProject.ok()).toBeTruthy();

  await page.reload();
  await expect(page.getByRole("heading", { name: "E2E 文號規範" })).toBeVisible();

  await page.getByRole("button", { name: "文字勘誤" }).click();
  await expect(page.getByText("勘誤模式")).toBeVisible();
  await page.getByRole("button", { name: "規範資訊" }).click();
  await page.getByLabel("數位韌性字號").fill("數位韌性字第1155000518號");

  await page.getByRole("button", { name: "儲存勘誤" }).click();
  const confirmDialog = page.getByRole("dialog");
  await expect(confirmDialog.getByText("確認勘誤")).toBeVisible();
  await expect(confirmDialog.getByText("數位韌性字第1155000517號", { exact: true })).toBeVisible();
  await expect(confirmDialog.getByText("數位韌性字第1155000518號", { exact: true })).toBeVisible();

  const corrected = page.waitForResponse(
    (response) =>
      response.request().method() === "PATCH" && response.url().includes("/api/standards/"),
  );
  await confirmDialog.getByRole("button", { name: "儲存勘誤" }).click();
  await corrected;
  await expect(page.getByLabel("數位韌性字號")).toHaveValue("數位韌性字第1155000518號");

  await page.goto("/standards");
  await expect(page.getByText("數位韌性字第1155000518號")).toBeVisible();
});

test("舊資料缺值顯示空白並在啟用時阻擋", async ({ page }) => {
  const legacyId = "00000000-0000-0000-0000-00000000e2d1";
  await mkdir(path.join(standardsDir, "drafts"), { recursive: true });
  await writeFile(
    path.join(standardsDir, "drafts", `${legacyId}.json`),
    JSON.stringify(
      {
        standard_version_id: legacyId,
        standard_id: "e2e-legacy",
        name: "E2E 舊版規範",
        version: "1.0",
        status: "draft",
        structure_locked: false,
        locked_at: null,
        last_corrected_at: null,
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
                method: "按下電源鍵",
                criteria: ["可正常開機"],
                criteria_logic: "AND",
              },
            ],
          },
        ],
      },
      null,
      2,
    ),
    "utf-8",
  );

  await page.goto(`/standards/${legacyId}`);
  await expect(page.getByLabel("規範名稱")).toHaveValue("E2E 舊版規範");
  await expect(page.getByLabel("發布日期")).toHaveValue("");
  await expect(page.getByLabel("數位韌性字號")).toHaveValue("");
  await expect(page.getByLabel("交航字號")).toHaveValue("");

  await page.getByRole("button", { name: "啟用" }).click();
  await expect(page.getByText("規範尚未完成，請修正以下欄位後再啟用")).toBeVisible();
  await expect(page.getByRole("button", { name: "請填寫發布日期" })).toBeVisible();
  await expect(page.getByRole("button", { name: "請填寫數位韌性字號" })).toBeVisible();
  await expect(page.getByRole("button", { name: "請填寫交航字號" })).toBeVisible();

  await rm(path.join(standardsDir, "drafts", `${legacyId}.json`), { force: true });
});

test("綁定專案即時顯示勘誤文字", async ({ page, request }) => {
  await resetSharedState();
  const catalog = await request.put("/api/project-information/catalog", {
    data: {
      groups: [
        {
          id: "e2e.instant",
          display_name: "即時",
          fields: [
            {
              id: "e2e.instant.note",
              display_name: "備註",
              field_type: "single_line_text",
              requirement: "optional",
              declaration_tag: null,
              declaration_tag_history: [],
              is_active: true,
              photo_slots: [],
            },
          ],
        },
        ...photoGroups,
      ],
    },
  });
  expect(catalog.ok()).toBeTruthy();

  const created = await request.post("/api/standards");
  expect(created.ok()).toBeTruthy();
  const draft = await created.json();
  const updated = await request.put(`/api/standards/${draft.standard_version_id}`, {
    data: {
      name: "E2E 即時顯示規範",
      standard_id: "e2e-instant",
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

  const parentRoot = path.resolve("test-results/e2e-instant-projects");
  await rm(parentRoot, { recursive: true, force: true });
  await mkdir(parentRoot, { recursive: true });
  const project = await request.post("/api/projects", {
    data: {
      name: "E2E 即時專案",
      parent_path: parentRoot,
      standard_version_id: draft.standard_version_id,
      chapter_ids: ["6"],
      values: {},
    },
  });
  expect(project.ok()).toBeTruthy();
  const { path: projectPath } = (await project.json()) as { path: string };

  await page.goto(`/projects/workspace?path=${encodeURIComponent(projectPath)}`);
  await expect(page.getByRole("navigation", { name: "專案主導覽" })).toBeVisible();
  await openProjectInformation(page);
  await page.getByRole("tab", { name: "檢測範圍" }).click();
  await expect(page.getByText("6 無人機系統")).toBeVisible();

  const corrected = await request.patch(`/api/standards/${draft.standard_version_id}/errata`, {
    data: {
      chapters: [{ chapter_id: "6", name: { old: "無人機系統", new: "無人機系統修正" } }],
    },
  });
  expect(corrected.ok()).toBeTruthy();

  await page.reload();
  await expect(page.getByRole("navigation", { name: "專案主導覽" })).toBeVisible();
  await openProjectInformation(page);
  await page.getByRole("tab", { name: "檢測範圍" }).click();
  await expect(page.getByText("6 無人機系統修正")).toBeVisible();

  await rm(parentRoot, { recursive: true, force: true });
});

test("範本掃描選 Tag 後儲存重掃可確認標準", async ({ page, request }) => {
  await resetSharedState();
  const catalog = await request.put("/api/project-information/catalog", {
    data: {
      groups: [
        {
          id: "e2e.meta",
          display_name: "詮釋資料",
          fields: [
            {
              id: "e2e.meta.known",
              display_name: "已知欄位",
              field_type: "single_line_text",
              requirement: "optional",
              declaration_tag: "TAG-E2E-001",
              declaration_tag_history: [],
              is_active: true,
              photo_slots: [],
            },
            {
              id: "e2e.meta.client",
              display_name: "委託單位",
              field_type: "single_line_text",
              requirement: "optional",
              declaration_tag: null,
              declaration_tag_history: [],
              is_active: true,
              photo_slots: [],
            },
          ],
        },
        ...photoGroups,
      ],
    },
  });
  expect(catalog.ok()).toBeTruthy();

  await page.goto("/settings/project-information");
  await expect(page.getByRole("heading", { name: "專案資訊設定" })).toBeVisible();
  await page.getByRole("tab", { name: "自我宣告表範本" }).click();

  const fixture = path.resolve("test-results/e2e-pick-working.docx");
  await rm(fixture, { force: true });
  const { copyFile } = await import("node:fs/promises");
  await copyFile(path.resolve("e2e/fixtures/blank-template.docx"), fixture);
  await page.getByLabel("範本路徑").fill(fixture);
  await page.getByRole("button", { name: "儲存路徑" }).click();
  await expect(page.getByText("範本路徑已儲存")).toBeVisible();
  await expect(page.getByText("UNKNOWN-E2E")).toBeVisible();

  await page.getByRole("tab", { name: "欄位與分組" }).click();
  await page.getByRole("button", { name: "從範本選取" }).nth(1).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("UNKNOWN-E2E")).toBeVisible();
  await dialog.getByText("UNKNOWN-E2E").click();
  await dialog.getByRole("button", { name: "選用" }).click();
  await expect(page.getByLabel("自我宣告表 Tag").nth(1)).toHaveValue("UNKNOWN-E2E");

  await page.getByRole("button", { name: "儲存設定" }).click();
  await expect(page.getByText("已儲存", { exact: true })).toBeVisible();

  await page.getByRole("tab", { name: "自我宣告表範本" }).click();
  await page.getByRole("button", { name: "重新掃描" }).click();
  await expect(page.getByText("掃描通過")).toBeVisible();

  await page.getByRole("button", { name: "確認為範本標準" }).click();
  await expect(page.getByText("範本標準已確認")).toBeVisible();
  await expect(page.getByText("已確認", { exact: true })).toBeVisible();

  await cleanupCatalog();
});

test("日期匯入有效值套用、無效值列型別錯誤並跳過", async ({ page, request }) => {
  await resetSharedState();
  const catalog = await request.put("/api/project-information/catalog", {
    data: {
      groups: [
        {
          id: "e2e.datum",
          display_name: "日期資料",
          fields: [
            {
              id: "e2e.datum.valid",
              display_name: "有效日期",
              field_type: "date",
              requirement: "optional",
              declaration_tag: "TAG-E2E-DATE",
              declaration_tag_history: [],
              is_active: true,
              photo_slots: [],
            },
            {
              id: "e2e.datum.invalid",
              display_name: "無效日期",
              field_type: "date",
              requirement: "optional",
              declaration_tag: "TAG-E2E-BAD",
              declaration_tag_history: [],
              is_active: true,
              photo_slots: [],
            },
            {
              id: "e2e.datum.name",
              display_name: "日期客戶",
              field_type: "single_line_text",
              requirement: "optional",
              declaration_tag: "TAG-E2E-NAME",
              declaration_tag_history: [],
              is_active: true,
              photo_slots: [],
            },
          ],
        },
        ...photoGroups,
      ],
    },
  });
  expect(catalog.ok()).toBeTruthy();

  const created = await request.post("/api/standards");
  const draft = await created.json();
  await request.put(`/api/standards/${draft.standard_version_id}`, {
    data: {
      name: "E2E 日期匯入規範",
      standard_id: "e2e-date-import",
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
  await request.post(`/api/standards/${draft.standard_version_id}/activate`);

  const parentRoot = path.resolve("test-results/e2e-date-projects");
  await rm(parentRoot, { recursive: true, force: true });
  await mkdir(parentRoot, { recursive: true });
  const project = await request.post("/api/projects", {
    data: {
      name: "E2E 日期專案",
      parent_path: parentRoot,
      standard_version_id: draft.standard_version_id,
      chapter_ids: ["6"],
      values: {},
    },
  });
  expect(project.ok()).toBeTruthy();
  const { path: projectPath } = (await project.json()) as { path: string };

  await page.goto(`/projects/workspace?path=${encodeURIComponent(projectPath)}`);
  await expect(page.getByRole("navigation", { name: "專案主導覽" })).toBeVisible();
  await openProjectInformation(page);

  const customer = path.resolve("e2e/fixtures/date-customer.docx");
  await page.getByPlaceholder("請輸入客戶 DOCX 完整路徑").fill(customer);
  await page.getByRole("button", { name: "預覽匯入" }).click();
  await expect(page.getByText("2026-03-01").first()).toBeVisible();
  await expect(page.getByText("日期格式不正確")).toBeVisible();

  await page.getByRole("button", { name: "確認匯入" }).click();
  await expect(page.getByRole("textbox", { name: "有效日期" })).toHaveValue("2026-03-01");
  await expect(page.getByRole("textbox", { name: "日期客戶" })).toHaveValue("日期客戶");
  await expect(page.getByRole("textbox", { name: "無效日期" })).toHaveValue("");

  await rm(parentRoot, { recursive: true, force: true });
  await cleanupCatalog();
});

test("重複 Tag 斷開後阻擋確認，重連後恢復", async ({ page, request }) => {
  await resetSharedState();
  const catalog = await request.put("/api/project-information/catalog", {
    data: {
      groups: [
        {
          id: "e2e.disc",
          display_name: "斷開",
          fields: [
            {
              id: "e2e.disc.name",
              display_name: "名稱",
              field_type: "single_line_text",
              requirement: "optional",
              declaration_tag: "TAG-E2E-001",
              declaration_tag_history: [],
              is_active: true,
              photo_slots: [],
            },
            {
              id: "e2e.disc.other",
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
        ...photoGroups,
      ],
    },
  });
  expect(catalog.ok()).toBeTruthy();

  const { copyFile } = await import("node:fs/promises");
  const working = path.resolve("test-results/e2e-disconnect-working.docx");
  await copyFile(path.resolve("e2e/fixtures/duplicate-template.docx"), working);

  await page.goto("/settings/project-information");
  await page.getByRole("tab", { name: "自我宣告表範本" }).click();
  await page.getByLabel("範本路徑").fill(working);
  await page.getByRole("button", { name: "儲存路徑" }).click();
  await expect(page.getByText("範本路徑已儲存")).toBeVisible();
  await expect(page.getByText("未同步", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "查看同步計畫" }).click();
  await expect(page.getByText("待同步")).toBeVisible();

  await page.getByRole("button", { name: "套用同步" }).click();
  const syncRegion = page.getByRole("region", { name: "XML 同步" });
  await expect(syncRegion.getByText("已同步", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "確認為範本標準" }).click();
  await expect(page.getByText("已確認", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "進入範本編輯模式" }).click();
  const unlockDialog = page.getByRole("dialog");
  await expect(unlockDialog.getByText("解除刪除鎖定")).toBeVisible();
  const unlocked = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().includes("/api/declaration-template/unlock"),
  );
  await unlockDialog.getByRole("button", { name: "確 認" }).click();
  await unlocked;
  await expect(page.getByText(/已解除 \d+ 個控制項的刪除鎖定/)).toBeVisible();
  await expect(page.getByRole("button", { name: "斷開" })).toBeVisible();

  await page.getByRole("button", { name: "斷開" }).click();
  const scanRegion = page.getByRole("region", { name: "掃描結果" });
  await expect(scanRegion.getByText("未同步", { exact: true })).toBeVisible();
  const approveButton = page.getByRole("button", { name: "確認為範本標準" });
  await expect(approveButton).toBeDisabled();
  await expect(page.getByText("掃描尚未完全通過")).toBeVisible();

  await page.getByRole("button", { name: "重連" }).click();
  await expect(scanRegion.getByText("已同步", { exact: true })).toBeVisible();
  await expect(approveButton).toBeEnabled();
  await approveButton.click();
  await expect(page.getByText("已確認", { exact: true })).toBeVisible();

  await rm(working, { force: true });
  await cleanupCatalog();
});

test("草稿未儲存時重新載入會警告並保留內容", async ({ page }) => {
  await page.goto("/standards");
  await page.getByRole("button", { name: "建立空白草稿" }).click();
  await expect(page.getByRole("heading", { name: "規範草稿" })).toBeVisible();

  await page.getByLabel("規範名稱", { exact: true }).fill("E2E 未儲存草稿");
  await expect(page.getByText("未儲存", { exact: true })).toBeVisible();

  let warned = false;
  page.on("dialog", async (dialog) => {
    warned = true;
    await dialog.dismiss();
  });
  const reloading = page.reload({ timeout: 8000 }).catch(() => undefined);
  await expect.poll(() => warned, { timeout: 15000 }).toBe(true);
  await reloading;
  await expect(page.getByRole("heading", { name: "E2E 未儲存草稿" })).toBeVisible();
  await expect(page.getByLabel("規範名稱", { exact: true })).toHaveValue("E2E 未儲存草稿");

  await page.getByRole("button", { name: "刪除版本" }).click();
  const confirmDialog = page.getByRole("dialog");
  const deleted = page.waitForResponse(
    (response) =>
      response.request().method() === "DELETE" && response.url().includes("/api/standards/"),
  );
  await confirmDialog.getByRole("button", { name: "確認刪除" }).click();
  await deleted;
});
