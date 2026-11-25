import fs from "node:fs/promises";
import path from "node:path";

import { expect, test } from "@playwright/test";

import { openExternalUpload } from "./workspace-helpers";

const parentRoot = path.resolve("test-results/e2e-external-batch");
const sharedDataRoot = path.resolve("test-results/e2e-shared-data");

const PNG_BYTES = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from("e2e-external-batch-png-body"),
]);
const BAD_PNG_BYTES = Buffer.from("e2e-this-is-not-a-png");
const RAW_BYTES = Buffer.from("e2e-external-batch-raw-data");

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

test("其他設備切換目的地批次部分成功，電腦端即時提示並在關閉專案後失效", async ({
  browser,
  request,
}) => {
  test.setTimeout(120_000);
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
  let lastPollAt = 0;
  desktopPage.on("request", (pageRequest) => {
    if (pageRequest.url().includes("/api/projects/upload-events")) {
      lastPollAt = Date.now();
    }
  });
  await desktopPage.goto(`/projects/workspace?path=${encodeURIComponent(projectPath)}`);
  await expect(desktopPage.getByRole("heading", { name: "專案總覽" })).toBeVisible();
  await openExternalUpload(desktopPage);
  const uploadUrl = await desktopPage
    .getByText(/\/upload\?token=/)
    .first()
    .textContent();
  expect(uploadUrl).toMatch(/^http:\/\/.+:\d+\/upload\?token=[0-9a-f]{64}$/);
  // 用對話框內的關閉按鈕收起 QR 對話框：Esc 依賴焦點，忙碌時序下會漏掉。
  // 限定在 dialog 內再模糊比對「關閉」，才不會撞到提示列的「關閉提示」
  //（docs/engineering/frontend.md：兩字中文標籤預設模糊比對）。
  const qrDialog = desktopPage.getByRole("dialog", { name: "其他設備上傳" });
  await qrDialog.getByRole("button", { name: "關閉" }).click();
  await expect(qrDialog).toBeHidden();

  // 第二個 client：以同一工作階段批次上傳混合格式，部分成功。
  const external = await browser.newContext();
  const externalPage = await external.newPage();
  await externalPage.goto(uploadUrl ?? "");
  await expect(externalPage.getByRole("heading", { name: "外部設備上傳" })).toBeVisible();
  await externalPage.getByLabel("測項").selectOption("6.1.1");
  await externalPage.getByLabel("檢測對象").selectOption("UAV");
  await externalPage.getByLabel("要上傳的檔案").setInputFiles([
    { name: "截圖.png", mimeType: "image/png", buffer: PNG_BYTES },
    { name: "壞圖.png", mimeType: "image/png", buffer: BAD_PNG_BYTES },
    { name: "raw.bin", mimeType: "application/octet-stream", buffer: RAW_BYTES },
  ]);

  // 在電腦端剛完成一次輪詢後開跑，讓兩筆成功落在同一個事件回應。
  await expect.poll(() => lastPollAt).toBeGreaterThan(0);
  await externalPage.getByRole("button", { name: "上傳", exact: true }).click();

  await expect(externalPage.getByText(/已上傳 照片_001/)).toBeVisible();
  await expect(externalPage.getByText(/未存入照片區/)).toBeVisible();
  await expect(externalPage.getByText(/已上傳 檔案_001/)).toBeVisible();
  await expect(externalPage.getByText("成功 2 個、失敗 1 個")).toBeVisible();

  // 失敗項目可完整重試：重新傳送整個檔案，仍以同一原因失敗。
  await externalPage.getByRole("button", { name: "重試全部失敗項目" }).click();
  await expect(externalPage.getByText("成功 2 個、失敗 1 個")).toBeVisible();

  // 電腦端：未停留在目的素材區，只顯示一次含測項、對象與數量的提示。
  const notice = desktopPage.getByRole("status", { name: "外部上傳即時提示" });
  await expect(notice).toHaveCount(1);
  await expect(notice).toContainText("收到外部上傳素材 2 個：6.1.1 機體盤查・UAV");

  // 同一工作階段切換目的地繼續上傳，提示改為新批次且不累積。
  await externalPage.getByLabel("測項").selectOption("6.1.2");
  await externalPage.getByLabel("檢測對象").selectOption("GCS");
  await externalPage
    .getByLabel("要上傳的檔案")
    .setInputFiles([{ name: "地面站.png", mimeType: "image/png", buffer: PNG_BYTES }]);
  await externalPage.getByRole("button", { name: "上傳", exact: true }).click();
  await expect(externalPage.getByText(/已上傳 照片_001 至 6\.1\.2 地面站盤查・GCS/)).toBeVisible();

  await expect(notice).toHaveCount(1);
  await expect(notice).toContainText("收到外部上傳素材 1 個：6.1.2 地面站盤查・GCS");
  await expect(desktopPage.getByText(/6\.1\.1 機體盤查・UAV/)).toHaveCount(0);
  const dismiss = notice.getByRole("button", { name: "關閉提示" });
  if (await dismiss.isVisible()) {
    await dismiss.click();
  }
  await expect(notice).toHaveCount(0);

  // 稍後進入目的素材區：批次素材依一般未使用狀態顯示。
  await desktopPage
    .getByRole("navigation", { name: "專案主導覽" })
    .getByRole("button", { name: "檢測作業" })
    .click();
  const inspectionNav = desktopPage.getByRole("navigation", { name: "章節與測項導覽" });
  await inspectionNav.getByRole("button", { name: "6 無人機系統" }).click();
  await inspectionNav.getByRole("button", { name: /機體盤查/ }).click();
  await expect(
    desktopPage.getByRole("heading", { name: "測項 6.1.1 機體盤查・UAV" }),
  ).toBeVisible();
  const materials = desktopPage.getByRole("region", { name: "素材區" });
  await expect(materials.getByText("照片_001")).toBeVisible();
  await expect(materials.getByText("檔案_001")).toBeVisible();
  await expect(materials.getByText("未使用", { exact: true }).first()).toBeVisible();

  // 停留在目的素材區時，新素材不需重整即出現，且不顯示提示。
  await externalPage.getByLabel("測項").selectOption("6.1.1");
  await externalPage.getByLabel("檢測對象").selectOption("UAV");
  await externalPage
    .getByLabel("要上傳的檔案")
    .setInputFiles([{ name: "即時.png", mimeType: "image/png", buffer: PNG_BYTES }]);
  const pollBeforeUpload = lastPollAt;
  await expect.poll(() => lastPollAt).toBeGreaterThan(pollBeforeUpload);
  await externalPage.getByRole("button", { name: "上傳", exact: true }).click();
  await expect(materials.getByText("照片_002")).toBeVisible();
  await expect(notice).toHaveCount(0);

  // 關閉專案：連結立即失效，外部頁載入失敗。
  await desktopPage.goto("/");
  const closed = await request.post("/api/projects/close", { data: { path: projectPath } });
  expect(closed.ok()).toBeTruthy();

  const token = new URL(uploadUrl ?? "").searchParams.get("token") ?? "";
  const ingressOrigin = new URL(uploadUrl ?? "").origin;
  const outcome = await request
    .get(`${ingressOrigin}/upload/api/destinations`, {
      headers: { "X-Upload-Token": token },
      timeout: 3000,
    })
    .then((response) => response.status())
    .catch(() => "unreachable" as const);
  expect(outcome === "unreachable" || outcome === 401).toBe(true);

  // 連結已死：監聽已停止時重新載入無法連線；若監聽仍在，頁面必須以
  // 工作階段失效載入失敗。舊 QR Code 兩種情況都不能再上傳。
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
