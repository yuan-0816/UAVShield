import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

import { expect, test } from "@playwright/test";

import { openExternalUpload } from "./workspace-helpers";

const parentRoot = path.resolve("test-results/e2e-upload-ingress");
const sharedDataRoot = path.resolve("test-results/e2e-shared-data");

test.setTimeout(120_000);

const PNG_BYTES = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from("e2e-upload-ingress-png-body"),
]);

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

async function seedActiveStandard(
  request: import("@playwright/test").APIRequestContext,
  suffix = "ingress",
) {
  const created = await request.post("/api/standards");
  expect(created.ok()).toBeTruthy();
  const draft = await created.json();
  const updated = await request.put(`/api/standards/${draft.standard_version_id}`, {
    data: {
      name: `E2E 外部上傳規範 ${suffix}`,
      standard_id: `e2e-upload-${suffix}`,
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

test("其他設備以 QR 工作階段上傳素材並在正式專案讀回，關閉專案後失效", async ({
  browser,
  request,
}) => {
  await seedCatalog(request);
  const standardVersionId = await seedActiveStandard(request);

  const parent = path.join(parentRoot, "projects");
  await fs.mkdir(parent, { recursive: true });
  const created = await request.post("/api/projects", {
    data: {
      name: "外部上傳專案",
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

  // 電腦端：工作區顯示外部上傳入口與同一條連結。
  const desktop = await browser.newContext();
  const desktopPage = await desktop.newPage();
  await desktopPage.goto(`/projects/workspace?path=${encodeURIComponent(projectPath)}`);
  await openExternalUpload(desktopPage);
  const uploadUrl = await desktopPage
    .getByText(/\/upload\?token=/)
    .first()
    .textContent();
  expect(uploadUrl).toMatch(/^http:\/\/.+:\d+\/upload\?token=[0-9a-f]{64}$/);
  await expect(desktopPage.getByText(/只在專案本次開啟期間有效/)).toBeVisible();

  // 第二個 client：以外部上傳頁向指定作業上傳一個素材。
  const external = await browser.newContext();
  const externalPage = await external.newPage();
  await externalPage.goto(uploadUrl ?? "");
  await expect(externalPage.getByRole("heading", { name: "外部設備上傳" })).toBeVisible();
  await externalPage.getByLabel("測項").selectOption("6.1.1");
  await externalPage.getByLabel("檢測對象").selectOption("UAV");
  await externalPage.getByLabel("要上傳的檔案").setInputFiles({
    name: "截圖.png",
    mimeType: "image/png",
    buffer: PNG_BYTES,
  });
  await externalPage.getByRole("button", { name: "上傳", exact: true }).click();
  await expect(externalPage.getByText(/已上傳 照片_001/)).toBeVisible();

  // 正式專案讀回：素材出現在目的測項與檢測對象。
  const listed = await request.get("/api/inspection-work/materials", {
    params: { path: projectPath, test_item_id: "6.1.1", target: "UAV" },
  });
  expect(listed.ok()).toBeTruthy();
  const materials = (await listed.json()) as {
    photos: Array<{ display_name: string; kind: string; size_bytes: number }>;
  };
  expect(materials.photos).toHaveLength(1);
  const firstPhoto = materials.photos[0];
  expect(firstPhoto?.display_name).toBe("照片_001");
  expect(firstPhoto?.size_bytes).toBe(PNG_BYTES.length);

  // 關閉專案後，同一個連結立即失效：監聽已停止，或即使仍在也必須拒絕同一個 token。
  const token = new URL(uploadUrl ?? "").searchParams.get("token") ?? "";
  const ingressOrigin = new URL(uploadUrl ?? "").origin;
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

  await external.close();
  await desktop.close();
});

test("中斷後重新整理，重新選取原檔可從伺服器 offset 續傳並完成", async ({ browser, request }) => {
  await seedCatalog(request);
  const standardVersionId = await seedActiveStandard(request, "resume");
  const parent = path.join(parentRoot, "resume-projects");
  await fs.mkdir(parent, { recursive: true });
  const created = await request.post("/api/projects", {
    data: {
      name: "續傳專案",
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

  const sessionResponse = await request.get("/api/projects/upload-session", {
    params: { path: projectPath },
  });
  const addresses = (await sessionResponse.json()) as {
    addresses: Array<{ address: string; url: string | null; available: boolean }>;
  };
  const uploadUrl = addresses.addresses.find((entry) => entry.url !== null)?.url ?? "";
  const token = new URL(uploadUrl).searchParams.get("token") ?? "";
  const ingressOrigin = new URL(uploadUrl).origin;

  const fileBytes = Buffer.from("0123456789");
  const fingerprint = crypto.createHash("sha256").update(fileBytes).digest("hex");
  const jobResponse = await request.post(`${ingressOrigin}/upload/api/uploads`, {
    headers: { "X-Upload-Token": token },
    multipart: {
      test_item_id: "6.1.1",
      target: "UAV",
      filename: "raw.bin",
      content_type: "application/octet-stream",
      size_bytes: String(fileBytes.length),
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
      data: fileBytes.subarray(0, 5),
    },
  );
  expect(firstHalf.ok()).toBeTruthy();

  const external = await browser.newContext();
  const externalPage = await external.newPage();
  await externalPage.goto(uploadUrl);
  await expect(externalPage.getByText("待重新選取原檔")).toBeVisible();

  await externalPage.getByLabel("重新選取 raw.bin 的原檔").setInputFiles({
    name: "raw.bin",
    mimeType: "application/octet-stream",
    buffer: fileBytes,
  });
  await expect(externalPage.getByText(/已上傳 檔案_001/)).toBeVisible();

  const listed = await request.get("/api/inspection-work/materials", {
    params: { path: projectPath, test_item_id: "6.1.1", target: "UAV" },
  });
  const materials = (await listed.json()) as {
    files: Array<{ material_id: string; size_bytes: number }>;
  };
  expect(materials.files).toHaveLength(1);
  expect(materials.files[0]?.size_bytes).toBe(fileBytes.length);
  const stored = path.join(
    projectPath,
    "inspection-materials",
    "6.1.1",
    "UAV",
    "files",
    `${materials.files[0]?.material_id}.bin`,
  );
  expect((await fs.readFile(stored)).equals(fileBytes)).toBe(true);

  await external.close();
});
