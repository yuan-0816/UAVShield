import fs from "node:fs/promises";
import path from "node:path";

import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

import { createProject, gotoWorkspace, seedActiveStandard, seedCatalog } from "./seed-helpers";

/**
 * 票 04：本機上傳由專案層持續執行。
 *
 * 檔案入列時固定測項與檢測對象作業；切換到另一個作業再回來，同一筆工作仍在
 * 傳輸並以原本的目的地完成。素材列只是共享狀態的投影，不再中止請求。
 */
const parentRoot = path.resolve("test-results/e2e-local-upload");

test.afterAll(async () => {
  await fs.rm(parentRoot, { recursive: true, force: true });
  await fs.rm(path.resolve("test-results/e2e-shared-data/project-information/catalog.json"), {
    force: true,
  });
});

const CHUNK_BYTES = 2.5 * 1024 * 1024;

async function openTwoWorks(page: Page, request: APIRequestContext): Promise<string> {
  await seedCatalog(request, {
    groupId: "e2e.localupload.general",
    groupName: "E2E 本機上傳一般",
    fieldId: "e2e.localupload.client",
    fieldName: "E2E 本機上傳委託單位",
    photoGroupId: "e2e.localupload.photos",
    requiredPhotoGroups: 1,
  });
  const standardVersionId = await seedActiveStandard(
    request,
    "e2e-local-upload",
    "E2E 本機上傳規範",
    [
      {
        test_item_id: "6.1.1",
        name: "機體盤查",
        targets: ["UAV"],
        purpose: "確認機體外觀與隨附文件",
        method: "目視檢查與文件核對",
        criteria: ["外觀無損傷"],
        criteria_logic: "AND",
      },
      {
        test_item_id: "6.1.2",
        name: "無線電檢查",
        targets: ["UAV"],
        purpose: "確認無線電設定",
        method: "設定畫面核對",
        criteria: ["設定符合規範"],
        criteria_logic: "AND",
      },
    ],
  );
  const projectPath = await createProject(
    request,
    standardVersionId,
    path.join(parentRoot, "projects"),
    "本機背景上傳專案",
  );

  await gotoWorkspace(page, projectPath);
  await page
    .getByRole("navigation", { name: "專案主導覽" })
    .getByRole("button", { name: "檢測作業", exact: true })
    .click();
  const inspectionNav = page.getByRole("navigation", { name: "章節與測項導覽" });
  await inspectionNav.getByRole("button", { name: "6 無人機系統" }).click();
  await inspectionNav.getByRole("button", { name: /6\.1\.1 機體盤查/ }).click();
  await expect(page.getByRole("heading", { name: "測項 6.1.1 機體盤查・UAV" })).toBeVisible();
  return projectPath;
}

async function uploadJob(
  request: APIRequestContext,
  projectPath: string,
): Promise<Record<string, unknown>> {
  const response = await request.get("/api/inspection-work/material-uploads", {
    params: { path: projectPath },
  });
  expect(response.ok()).toBeTruthy();
  const body = (await response.json()) as { jobs: Record<string, unknown>[] };
  return body.jobs[0] ?? {};
}

async function materialFiles(
  request: APIRequestContext,
  projectPath: string,
  testItemId: string,
): Promise<number> {
  const response = await request.get("/api/inspection-work/materials", {
    params: { path: projectPath, test_item_id: testItemId, target: "UAV" },
  });
  expect(response.ok()).toBeTruthy();
  const body = (await response.json()) as { files: unknown[] };
  return body.files.length;
}

test("切換作業不會中止本機上傳，回到原作業後仍以固定目的地完成", async ({ page, request }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1600, height: 900 });
  const projectPath = await openTwoWorks(page, request);

  // Hold every chunk so the transfer is still running while the user switches.
  let releaseChunks: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    releaseChunks = resolve;
  });
  let interceptedChunks = 0;
  await page.route("**/api/inspection-work/material-uploads/*/chunks*", async (route) => {
    interceptedChunks += 1;
    await gate;
    await route.continue();
  });

  const materials = page.getByRole("region", { name: "素材區" });
  await materials
    .locator('input[type="file"]')
    .first()
    .setInputFiles({
      name: "跨作業大檔.bin",
      mimeType: "application/octet-stream",
      buffer: Buffer.alloc(CHUNK_BYTES, 7),
    });

  await expect(materials.getByText("跨作業大檔.bin", { exact: true })).toBeVisible();
  await expect.poll(() => interceptedChunks, { timeout: 30_000 }).toBeGreaterThanOrEqual(1);

  const beforeSwitch = await uploadJob(request, projectPath);
  expect(beforeSwitch).toMatchObject({
    test_item_id: "6.1.1",
    target: "UAV",
    original_filename: "跨作業大檔.bin",
  });

  // Switch to another work while the first chunk is still held.
  const inspectionNav = page.getByRole("navigation", { name: "章節與測項導覽" });
  await inspectionNav.getByRole("button", { name: /6\.1\.2 無線電檢查/ }).click();
  await expect(page.getByRole("heading", { name: "測項 6.1.2 無線電檢查・UAV" })).toBeVisible();
  await expect(materials.getByText("跨作業大檔.bin", { exact: true })).toHaveCount(0);

  // Back to the original work: the same job is still projected, not restarted.
  await inspectionNav.getByRole("button", { name: /6\.1\.1 機體盤查/ }).click();
  await expect(materials.getByText("跨作業大檔.bin", { exact: true })).toBeVisible();
  expect(await uploadJob(request, projectPath)).toMatchObject({ test_item_id: "6.1.1" });

  releaseChunks();

  await expect(materials.getByText("已上傳", { exact: true })).toBeVisible({
    timeout: 60_000,
  });
  await expect
    .poll(async () => (await uploadJob(request, projectPath)).status, { timeout: 60_000 })
    .toBe("completed");

  const finished = await uploadJob(request, projectPath);
  expect(finished).toMatchObject({ test_item_id: "6.1.1", target: "UAV", status: "completed" });

  // The material landed in the fixed destination only.
  await expect
    .poll(async () => materialFiles(request, projectPath, "6.1.1"), { timeout: 30_000 })
    .toBe(1);
  expect(await materialFiles(request, projectPath, "6.1.2")).toBe(0);

  await materials.getByRole("button", { name: /^檔案室/ }).click();
  await expect(materials.getByText("檔案_001", { exact: true })).toBeVisible();
});
