import crypto from "node:crypto";
import fs from "node:fs/promises";

import { expect, type APIRequestContext, type Page } from "@playwright/test";

/** Seed helpers shared by the canvas E2E tracer and the perf benchmark. */

export type SeedCatalogOptions = {
  /** Extra catalogue group added when it is missing. */
  groupId: string;
  groupName: string;
  fieldId: string;
  fieldName: string;
  /** Group id used when missing photo groups are added. */
  photoGroupId: string;
  /** How many of the standard photo groups must already exist to skip adding. */
  requiredPhotoGroups: number;
};

export type SeedTestItem = {
  test_item_id: string;
  name: string;
  targets: string[];
  purpose: string;
  method: string;
  criteria: string[];
  criteria_logic: string;
};

type CatalogField = {
  id: string;
  display_name: string;
  field_type: string;
  photo_slots?: Array<{ id: string; display_name: string; requirement: string }>;
  [key: string]: unknown;
};

type CatalogGroup = {
  id: string;
  display_name: string;
  fields?: CatalogField[];
};

const PHOTO_GROUPS: CatalogField[] = [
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
];

/** Add the requested catalogue group (and any missing photo groups) once. */
export async function seedCatalog(
  request: APIRequestContext,
  options: SeedCatalogOptions,
): Promise<void> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const current = await request.get("/api/project-information/catalog");
    expect(current.ok()).toBeTruthy();
    const existing = (await current.json()) as { groups: CatalogGroup[] };
    if (existing.groups.some((group) => group.id === options.groupId)) {
      return;
    }
    const groups = [...existing.groups];
    const photoGroupIds = new Set<string>();
    for (const group of groups) {
      for (const field of group.fields ?? []) {
        if (PHOTO_GROUPS.some((photo) => photo.id === field.id)) {
          photoGroupIds.add(field.id);
        }
      }
    }
    groups.push({
      id: options.groupId,
      display_name: options.groupName,
      fields: [
        {
          id: options.fieldId,
          display_name: options.fieldName,
          field_type: "single_line_text",
        },
      ],
    });
    if (photoGroupIds.size < options.requiredPhotoGroups) {
      groups.push({
        id: options.photoGroupId,
        display_name: "照片",
        fields: PHOTO_GROUPS,
      });
    }
    const response = await request.put("/api/project-information/catalog", { data: { groups } });
    if (response.ok()) {
      return;
    }
    if (attempt === 4) {
      throw new Error(`seedCatalog failed ${response.status()}: ${await response.text()}`);
    }
  }
}

/** Create, fill and activate a standard version, returning its id. */
export async function seedActiveStandard(
  request: APIRequestContext,
  standardId: string,
  name: string,
  testItems: SeedTestItem[],
): Promise<string> {
  const created = await request.post("/api/standards");
  expect(created.ok()).toBeTruthy();
  const draft = (await created.json()) as { standard_version_id: string };
  const updated = await request.put(`/api/standards/${draft.standard_version_id}`, {
    data: {
      name,
      standard_id: standardId,
      version: "1.0",
      release_date: "2026-01-15",
      doc_moda_no: "數位韌性字第1155000517號",
      doc_motc_no: "交航字第11500099111號",
      chapters: [{ chapter_id: "6", name: "無人機系統", test_items: testItems }],
    },
  });
  expect(updated.ok()).toBeTruthy();
  const activated = await request.post(`/api/standards/${draft.standard_version_id}/activate`);
  expect(activated.ok()).toBeTruthy();
  return draft.standard_version_id;
}

/** Create a project under `parentPath` and open it. */
export async function createProject(
  request: APIRequestContext,
  standardVersionId: string,
  parentPath: string,
  name: string,
): Promise<string> {
  await fs.mkdir(parentPath, { recursive: true });
  const created = await request.post("/api/projects", {
    data: {
      name,
      parent_path: parentPath,
      standard_version_id: standardVersionId,
      chapter_ids: ["6"],
      values: {},
    },
  });
  if (!created.ok()) {
    throw new Error(`create project failed ${created.status()}: ${await created.text()}`);
  }
  const body = (await created.json()) as { path: string };
  const opened = await request.post("/api/projects/open", { data: { path: body.path } });
  if (!opened.ok()) {
    throw new Error(`open project failed ${opened.status()}: ${await opened.text()}`);
  }
  return body.path;
}

/** Open one project workspace and wait for its heading. */
export async function gotoWorkspace(page: Page, projectPath: string): Promise<void> {
  await page.goto(`/projects/workspace?path=${encodeURIComponent(projectPath)}`);
  await expect(page.getByRole("heading", { name: "專案總覽" })).toBeVisible();
}

/**
 * Seed one material through the project-scoped resumable job contract.
 * Tests that only need an existing material must not use the retired
 * whole-file upload endpoint.
 */
export async function uploadMaterialViaJobs(
  request: APIRequestContext,
  projectPath: string,
  testItemId: string,
  target: string,
  file: { name: string; mimeType: string; buffer: Buffer },
): Promise<{ material_id: string }> {
  const fingerprint = crypto.createHash("sha256").update(file.buffer).digest("hex");
  const created = await request.post("/api/inspection-work/material-uploads", {
    params: { path: projectPath },
    data: {
      test_item_id: testItemId,
      target,
      filename: file.name,
      content_type: file.mimeType,
      size_bytes: file.buffer.length,
      fingerprint,
    },
  });
  if (!created.ok()) {
    throw new Error(`create upload job failed ${created.status()}: ${await created.text()}`);
  }
  const job = (await created.json()) as {
    upload_id: string;
    size_bytes: number;
    chunk_size: number;
  };
  let offset = 0;
  while (offset < job.size_bytes) {
    const end = Math.min(job.size_bytes, offset + job.chunk_size);
    const chunk = await request.put(
      `/api/inspection-work/material-uploads/${job.upload_id}/chunks?${new URLSearchParams({
        path: projectPath,
        offset: String(offset),
      }).toString()}`,
      {
        headers: { "Content-Type": "application/octet-stream" },
        data: file.buffer.subarray(offset, end),
      },
    );
    if (!chunk.ok()) {
      throw new Error(`write upload chunk failed ${chunk.status()}: ${await chunk.text()}`);
    }
    offset = ((await chunk.json()) as { confirmed_offset: number }).confirmed_offset;
  }
  const completed = await request.post(
    `/api/inspection-work/material-uploads/${job.upload_id}/complete?${new URLSearchParams({
      path: projectPath,
    }).toString()}`,
  );
  if (!completed.ok()) {
    throw new Error(`complete upload job failed ${completed.status()}: ${await completed.text()}`);
  }
  return (await completed.json()) as { material_id: string };
}
