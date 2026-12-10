import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

import { devices, expect, test } from "@playwright/test";

import { openExternalUpload } from "./workspace-helpers";

const parentRoot = path.resolve("test-results/e2e-external-batch");
const sharedDataRoot = path.resolve("test-results/e2e-shared-data");

const LONG_FILENAME =
  "2026-12-09_UAV_飛控系統機身序號與韌體版本確認照片_原始檔_不可壓縮_完整名稱.jpg";

const PNG_BYTES = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from("e2e-external-batch-png-body"),
]);
const BAD_PNG_BYTES = Buffer.from("e2e-this-is-not-a-png");
const RAW_BYTES = Buffer.from("e2e-external-batch-raw-data");
const RESUME_BYTES = Buffer.from("0123456789");

const TRANSIENT_ERROR = {
  code: "upload_failed",
  message_key: "errors.unexpected",
  field_path: null,
  params: {},
  issues: [],
};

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
    if (existing.groups.some((group) => group.id === "e2e.ingress.general")) {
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
      id: "e2e.ingress.general",
      display_name: "外部上傳一般",
      fields: [
        {
          id: "e2e.ingress.client",
          display_name: "外部上傳委託單位",
          field_type: "single_line_text",
        },
      ] as Array<{ id: string; [key: string]: unknown }>,
    });
    if (photoGroupIds.size === 0) {
      groups.push({
        id: "e2e.ingress.photos",
        display_name: "照片",
        fields: [
          {
            id: "uav.photos",
            display_name: "UAV 照片",
            field_type: "photo_group",
            photo_slots: [{ id: "uav.front", display_name: "UAV 正面", requirement: "optional" }],
          },
          {
            id: "gcs.photos",
            display_name: "GCS 照片",
            field_type: "photo_group",
            photo_slots: [{ id: "gcs.front", display_name: "GCS 正面", requirement: "optional" }],
          },
          {
            id: "environment.photos",
            display_name: "環境照片",
            field_type: "photo_group",
            photo_slots: [
              {
                id: "environment.overview",
                display_name: "檢測環境總覽",
                requirement: "optional",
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

async function seedActiveStandard(request: import("@playwright/test").APIRequestContext) {
  const created = await request.post("/api/standards");
  expect(created.ok()).toBeTruthy();
  const draft = await created.json();
  const updated = await request.put(`/api/standards/${draft.standard_version_id}`, {
    data: {
      name: "E2E 批次上傳規範",
      standard_id: "e2e-external-batch",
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
              name: "機體盤查",
              targets: ["UAV"],
              purpose: "目的",
              method: "方法",
              criteria: ["條件"],
              criteria_logic: "AND",
            },
            {
              test_item_id: "6.1.2",
              name: "地面站盤查",
              targets: ["UAV", "GCS"],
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
  return draft.standard_version_id as string;
}

test("其他設備以手機逐批上傳，固定目的地、圖示操作、重試與重新選檔續傳", async ({
  browser,
  request,
}) => {
  test.setTimeout(180_000);
  await seedCatalog(request);
  const standardVersionId = await seedActiveStandard(request);

  const parent = path.join(parentRoot, "projects");
  await fs.mkdir(parent, { recursive: true });
  const created = await request.post("/api/projects", {
    data: {
      name: "批次上傳專案",
      parent_path: parent,
      standard_version_id: standardVersionId,
      chapter_ids: ["6"],
      values: {},
    },
  });
  expect(created.ok()).toBeTruthy();
  const projectPath = (await created.json()).path as string;

  const opened = await request.post("/api/projects/open", { data: { path: projectPath } });
  expect(opened.ok()).toBeTruthy();

  // 電腦端：工作區顯示外部上傳入口，取得同一條 QR 連結。
  const desktop = await browser.newContext();
  const desktopPage = await desktop.newPage();
  await desktopPage.goto(`/projects/workspace?path=${encodeURIComponent(projectPath)}`);
  await expect(desktopPage.getByRole("heading", { name: "專案總覽" })).toBeVisible();
  await openExternalUpload(desktopPage);
  const uploadUrl = await desktopPage
    .getByText(/\/upload\?token=/)
    .first()
    .textContent();
  expect(uploadUrl).toMatch(/^http:\/\/.+:\d+\/upload\?token=[0-9a-f]{64}$/);
  const token = new URL(uploadUrl ?? "").searchParams.get("token") ?? "";
  const ingressOrigin = new URL(uploadUrl ?? "").origin;
  // 用對話框內的關閉按鈕收起 QR 對話框：Esc 依賴焦點，忙碌時序下會漏掉。
  // 限定在 dialog 內再模糊比對「關閉」，才不會撞到提示列的「關閉提示」
  //（docs/engineering/frontend.md：兩字中文標籤預設模糊比對）。
  const qrDialog = desktopPage.getByRole("dialog", { name: "其他設備上傳" });
  await qrDialog.getByRole("button", { name: "關閉" }).click();
  await expect(qrDialog).toBeHidden();

  // 第二個 client：手機裝置模擬（不是真實 Android 實機驗收）。
  const external = await browser.newContext({ ...devices["Pixel 7"] });
  const externalPage = await external.newPage();
  let transientFailures = 0;
  let delayNextChunk = false;
  let chunkRequests = 0;
  await externalPage.route("**/upload/api/uploads/*/chunks*", async (route) => {
    chunkRequests += 1;
    if (transientFailures > 0) {
      transientFailures -= 1;
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify(TRANSIENT_ERROR),
      });
      return;
    }
    if (delayNextChunk) {
      delayNextChunk = false;
      await new Promise((resolve) => setTimeout(resolve, 1200));
    }
    await route.continue();
  });

  await externalPage.goto(uploadUrl ?? "");
  await expect(externalPage.getByRole("heading", { name: "外部設備上傳" })).toBeVisible();
  await expect(externalPage.getByText("批次上傳專案", { exact: true })).toBeVisible();
  expect(externalPage.viewportSize()?.width ?? 0).toBeLessThan(500);
  const horizontalOverflow = await externalPage.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(horizontalOverflow).toBeLessThanOrEqual(1);

  // 單一 UAV 作業直接採用唯一目的地，不顯示多餘選單。
  await externalPage.getByLabel("檢測項目").selectOption("6.1.1");
  await expect(externalPage.getByLabel("檢測對象作業")).toHaveCount(0);
  await expect(externalPage.getByText("6.1.1 機體盤查 · UAV")).toBeVisible();

  // 手機單一「加入檔案」輸入：同一個控制項由系統提供拍照、相簿或檔案。
  await expect(externalPage.getByLabel("要上傳的檔案")).toHaveAttribute("multiple", "");
  await expect(externalPage.getByLabel("要上傳的檔案")).not.toHaveAttribute("capture", "");
  delayNextChunk = true;
  await externalPage
    .getByLabel("要上傳的檔案")
    .setInputFiles([{ name: "暫停測試.png", mimeType: "image/png", buffer: PNG_BYTES }]);
  const pauseButton = externalPage.getByRole("button", { name: "暫停 暫停測試.png" });
  await expect(pauseButton).toBeVisible();
  const pauseBox = await pauseButton.boundingBox();
  expect(pauseBox?.width ?? 0).toBeGreaterThanOrEqual(43.5);
  expect(pauseBox?.height ?? 0).toBeGreaterThanOrEqual(43.5);
  await pauseButton.click();
  await expect(externalPage.getByText(/已暫停/)).toBeVisible();
  await externalPage.getByRole("button", { name: "繼續 暫停測試.png" }).click();
  await expect(externalPage.getByText(/已上傳 照片_001/)).toBeVisible();

  // 同一批三個檔案：暫時性錯誤自動重試，單檔失敗不阻止其他檔案。
  transientFailures = 2;
  await externalPage.getByLabel("要上傳的檔案").setInputFiles([
    { name: LONG_FILENAME, mimeType: "image/png", buffer: PNG_BYTES },
    { name: "壞圖.png", mimeType: "image/png", buffer: BAD_PNG_BYTES },
    { name: "raw.bin", mimeType: "application/octet-stream", buffer: RAW_BYTES },
  ]);
  await expect(externalPage.getByText("成功 3 個、失敗 1 個")).toBeVisible();
  expect(chunkRequests).toBeGreaterThanOrEqual(5);

  await externalPage.getByRole("tab", { name: /需要處理/ }).click();
  await expect(externalPage.getByText(/未存入照片區/)).toBeVisible();
  await externalPage.getByRole("tab", { name: /已完成/ }).click();
  await expect(externalPage.getByText(/已上傳 照片_002/)).toBeVisible();
  await expect(externalPage.getByText(/已上傳 檔案_001/)).toBeVisible();

  // 長檔名單行省略，但 title 保留完整名稱。
  const longName = externalPage.getByTitle(LONG_FILENAME);
  await expect(longName).toBeVisible();
  await expect(longName).toHaveAttribute("title", LONG_FILENAME);

  // 取消需要確認；確認後不再重試。
  delayNextChunk = true;
  await externalPage
    .getByLabel("要上傳的檔案")
    .setInputFiles([{ name: "取消測試.png", mimeType: "image/png", buffer: PNG_BYTES }]);
  await externalPage.getByRole("button", { name: "取消 取消測試.png" }).click();
  await expect(externalPage.getByRole("button", { name: "確認取消" })).toBeVisible();
  await externalPage.getByRole("button", { name: "確認取消" }).click();
  await expect(externalPage.getByText("已取消", { exact: true })).toBeVisible();

  // 切換目的地只影響下一批：既有列仍停在 6.1.1 UAV。
  await externalPage.getByLabel("檢測項目").selectOption("6.1.2");
  await externalPage.getByLabel("檢測對象作業").selectOption("GCS");
  await externalPage
    .getByLabel("要上傳的檔案")
    .setInputFiles([{ name: "地面站.png", mimeType: "image/png", buffer: PNG_BYTES }]);
  await externalPage.getByRole("tab", { name: /已完成/ }).click();
  const groundRow = externalPage.getByRole("listitem").filter({ hasText: "地面站.png" });
  await expect(groundRow.getByText(/已上傳 照片_001/)).toBeVisible();
  await expect(
    externalPage
      .getByRole("listitem")
      .filter({ hasText: LONG_FILENAME })
      .getByText("6.1.1 機體盤查 · UAV"),
  ).toBeVisible();
  await expect(groundRow.getByText("6.1.2 地面站盤查 · GCS")).toBeVisible();

  // 電腦端：全域上傳中心以專案層輪詢彙整外部批次；切換目的地後新批次
  // 仍屬 6.1.2 GCS，早先批次保留原本的 6.1.1 UAV 目的地。
  await desktopPage.getByRole("button", { name: "上傳中心", exact: true }).click();
  const center = desktopPage.getByRole("region", { name: "全域上傳中心" });
  await expect(center).toBeVisible();
  await expect(center.getByText("地面站.png")).toBeVisible({ timeout: 30_000 });
  await expect(center.getByText("6.1.2 地面站盤查 · GCS")).toBeVisible();
  await expect(center.getByText(LONG_FILENAME)).toBeVisible();
  await expect(center.getByText("6.1.1 機體盤查 · UAV").first()).toBeVisible();
  await desktopPage.getByRole("button", { name: "上傳中心", exact: true }).click();
  await expect(center).toBeHidden();

  // 重新整理後由伺服器列出未完成工作：重新選取原檔後從 offset 續傳。
  const fingerprint = crypto.createHash("sha256").update(RESUME_BYTES).digest("hex");
  const jobResponse = await request.post(`${ingressOrigin}/upload/api/uploads`, {
    headers: { "X-Upload-Token": token },
    multipart: {
      test_item_id: "6.1.1",
      target: "UAV",
      filename: "續傳.bin",
      content_type: "application/octet-stream",
      size_bytes: String(RESUME_BYTES.length),
      fingerprint,
    },
  });
  expect(jobResponse.ok()).toBeTruthy();
  const uploadId = ((await jobResponse.json()) as { upload_id: string }).upload_id;
  const firstHalf = await request.put(
    `${ingressOrigin}/upload/api/uploads/${uploadId}/chunks?offset=0`,
    {
      headers: {
        "X-Upload-Token": token,
        "Content-Type": "application/octet-stream",
      },
      data: RESUME_BYTES.subarray(0, 5),
    },
  );
  expect(firstHalf.ok()).toBeTruthy();

  await externalPage.reload();
  const resumeRow = externalPage.getByRole("listitem").filter({ hasText: "續傳.bin" });
  await expect(resumeRow.getByText("待重新選取原檔")).toBeVisible();
  await expect(resumeRow.getByText("重新整理後保留 50%")).toBeVisible();
  await externalPage.getByLabel("重新選取 續傳.bin 的原檔").setInputFiles({
    name: "續傳.bin",
    mimeType: "application/octet-stream",
    buffer: RESUME_BYTES,
  });
  await externalPage.getByRole("tab", { name: /已完成/ }).click();
  await expect(externalPage.getByText(/已上傳 檔案_002/)).toBeVisible();

  const listed = await request.get("/api/inspection-work/materials", {
    params: { path: projectPath, test_item_id: "6.1.1", target: "UAV" },
  });
  expect(listed.ok()).toBeTruthy();
  const materials = (await listed.json()) as {
    photos: Array<{ display_name: string }>;
    files: Array<{ display_name: string; size_bytes: number }>;
  };
  expect(materials.photos).toHaveLength(2);
  expect(materials.files).toHaveLength(2);
  expect(materials.files.some((entry) => entry.size_bytes === RESUME_BYTES.length)).toBe(true);

  // 關閉專案：連結立即失效，外部頁載入失敗。
  await desktopPage.goto("/");
  const closed = await request.post("/api/projects/close", { data: { path: projectPath } });
  expect(closed.ok()).toBeTruthy();

  const outcome = await request
    .get(`${ingressOrigin}/upload/api/destinations`, {
      headers: { "X-Upload-Token": token },
      timeout: 3000,
    })
    .then((response) => response.status())
    .catch(() => "unreachable" as const);
  expect(outcome === "unreachable" || outcome === 401).toBe(true);

  const reloadOutcome = await externalPage
    .reload()
    .then(() => "loaded" as const)
    .catch(() => "unreachable" as const);
  if (reloadOutcome === "loaded") {
    await expect(
      externalPage.getByRole("alert").filter({ hasText: "無法載入上傳目的地" }),
    ).toBeVisible();
  } else {
    expect(reloadOutcome).toBe("unreachable");
  }

  await external.close();
  await desktop.close();
});
