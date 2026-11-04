import { expect, test } from "@playwright/test";

test("一般欄位型別、必填與停用流程可儲存並重開保留", async ({ page }) => {
  await page.goto("/settings/project-information");
  await expect(page.getByRole("heading", { name: "專案資訊設定" })).toBeVisible();

  await page.getByRole("button", { name: "新增分組" }).click();
  await expect(page.getByLabel("分組 ID", { exact: true })).toHaveCount(0);
  await page.getByLabel("分組顯示名稱", { exact: true }).fill("一般");

  await page.getByRole("button", { name: "新增欄位" }).first().click();
  await expect(page.getByLabel("欄位 ID", { exact: true })).toHaveCount(0);
  await page.getByLabel("欄位顯示名稱", { exact: true }).fill("單行");

  await page.getByLabel("自我宣告表 Tag", { exact: true }).fill("TAG-E2E-001");

  const combos = page.getByRole("combobox");
  await expect(combos).toHaveCount(3);
  await combos.nth(2).click();
  await page.getByText("建立時必填").click();

  const nav = page.getByRole("navigation", { name: "分組導覽" });
  for (let i = 0; i < 3; i++) {
    await nav.getByText("尚未分組").click();
    await page.getByRole("combobox").first().click();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
  }
  await expect(page.getByRole("heading", { name: "一般", exact: true })).toBeVisible();

  await page.getByRole("button", { name: "儲存設定" }).click();
  await expect(page.getByText("已儲存")).toBeVisible();

  await page.getByRole("button", { name: "新增欄位" }).first().click();
  await expect(page.getByLabel("欄位 ID", { exact: true })).toHaveCount(0);
  const fieldNames = page.getByLabel("欄位顯示名稱", { exact: true });
  await fieldNames.last().fill("日期");

  const combosAfter = page.getByRole("combobox");
  await combosAfter.nth((await combosAfter.count()) - 2).click();
  await page.getByText("日期", { exact: true }).click();

  await expect(page.getByLabel("自我宣告表 Tag", { exact: true }).nth(1)).toBeEnabled();
  await page.getByLabel("自我宣告表 Tag", { exact: true }).nth(1).fill("TAG-E2E-DATE");

  await page.getByRole("button", { name: "儲存設定" }).click();
  await expect(page.getByText("已儲存")).toBeVisible();

  await page.getByLabel("自我宣告表 Tag", { exact: true }).first().fill("TAG-E2E-002");
  await page.getByRole("button", { name: "儲存設定" }).click();
  await expect(page.getByText("已儲存")).toBeVisible();
  await expect(page.getByText("TAG-E2E-001")).toBeVisible();

  await page.getByRole("button", { name: "停用欄位" }).first().click();
  await expect(page.getByText("已停用").first()).toBeVisible();
  await page.getByRole("button", { name: "儲存設定" }).click();
  await expect(page.getByText("已儲存")).toBeVisible();

  await page.reload();
  await expect(page.getByRole("heading", { name: "專案資訊設定" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "一般", exact: true })).toBeVisible();
  await expect(page.getByLabel("分組 ID", { exact: true })).toHaveCount(0);
  await expect(page.getByLabel("欄位 ID", { exact: true })).toHaveCount(0);
  await expect(page.getByLabel("欄位顯示名稱", { exact: true }).first()).toHaveValue("單行");
  await expect(page.getByLabel("欄位顯示名稱", { exact: true }).last()).toHaveValue("日期");
  await expect(page.getByText("已停用").first()).toBeVisible();
  await expect(page.getByText("TAG-E2E-001")).toBeVisible();

  await page.getByRole("button", { name: "重新啟用" }).first().click();
  await page.getByRole("button", { name: "儲存設定" }).click();
  await expect(page.getByText("已儲存")).toBeVisible();
  await expect(page.getByText("啟用").first()).toBeVisible();
});

test("欄位換組後儲存並重開保留在目標分組最後", async ({ page, request }) => {
  const current = await request.get("/api/project-information/catalog");
  expect(current.ok()).toBeTruthy();
  const existing = (await current.json()) as {
    groups: Array<{ fields?: Array<{ id?: unknown }> }>;
  };
  const existingIds = new Set<string>();
  for (const group of existing.groups) {
    for (const field of group.fields ?? []) {
      if (typeof field.id === "string") {
        existingIds.add(field.id);
      }
    }
  }
  type SeedSlot = { id: string; display_name: string; requirement: string; is_active: boolean };
  type SeedField = {
    id: string;
    display_name: string;
    field_type: string;
    requirement: string;
    declaration_tag: string | null;
    declaration_tag_history: string[];
    is_active: boolean;
    photo_slots: SeedSlot[];
  };
  const photoFields: SeedField[] = [
    {
      id: "uav.photos",
      display_name: "UAV 照片",
      field_type: "photo_group",
      requirement: "optional",
      declaration_tag: null,
      declaration_tag_history: [],
      is_active: true,
      photo_slots: [
        {
          id: "uav.front",
          display_name: "UAV 正面",
          requirement: "optional",
          is_active: true,
        },
      ],
    },
    {
      id: "gcs.photos",
      display_name: "GCS 照片",
      field_type: "photo_group",
      requirement: "optional",
      declaration_tag: null,
      declaration_tag_history: [],
      is_active: true,
      photo_slots: [
        {
          id: "gcs.front",
          display_name: "GCS 正面",
          requirement: "optional",
          is_active: true,
        },
      ],
    },
    {
      id: "environment.photos",
      display_name: "環境照片",
      field_type: "photo_group",
      requirement: "optional",
      declaration_tag: null,
      declaration_tag_history: [],
      is_active: true,
      photo_slots: [
        {
          id: "environment.overview",
          display_name: "環境總覽",
          requirement: "optional",
          is_active: true,
        },
      ],
    },
  ].filter((field) => !existingIds.has(field.id));
  const seedGroups: Array<{ id: string; display_name: string; fields: SeedField[] }> = [
    {
      id: "move.source",
      display_name: "來源",
      fields: [
        {
          id: "move.source.one",
          display_name: "單行",
          field_type: "single_line_text",
          requirement: "optional",
          declaration_tag: "TAG-MOVE-001",
          declaration_tag_history: [],
          is_active: true,
          photo_slots: [],
        },
      ],
    },
    {
      id: "move.target",
      display_name: "目標",
      fields: [
        {
          id: "move.target.existing",
          display_name: "既有",
          field_type: "single_line_text",
          requirement: "optional",
          declaration_tag: null,
          declaration_tag_history: [],
          is_active: true,
          photo_slots: [],
        },
      ],
    },
  ];
  if (photoFields.length > 0) {
    seedGroups.push({ id: "move.photos", display_name: "照片", fields: photoFields });
  }
  const catalog = await request.put("/api/project-information/catalog", {
    data: {
      groups: [...seedGroups, ...existing.groups],
    },
  });
  expect(catalog.ok(), await catalog.text()).toBeTruthy();

  await page.goto("/settings/project-information");
  await expect(page.getByRole("heading", { name: "專案資訊設定" })).toBeVisible();
  await expect(page.getByLabel("欄位顯示名稱", { exact: true }).first()).toHaveValue("單行");

  await page.getByRole("combobox").first().click();
  await page.keyboard.press("Enter");

  await expect(page.getByRole("heading", { name: "目標" })).toBeVisible();
  const names = page.getByLabel("欄位顯示名稱", { exact: true });
  await expect(names.nth(0)).toHaveValue("既有");
  await expect(names.nth(1)).toHaveValue("單行");

  await page.getByRole("button", { name: "儲存設定" }).click();
  await expect(page.getByText("已儲存")).toBeVisible();

  await page.reload();
  await expect(page.getByRole("heading", { name: "來源" })).toBeVisible();
  await page.getByRole("navigation", { name: "分組導覽" }).getByText("目標").click();
  await expect(page.getByRole("heading", { name: "目標" })).toBeVisible();
  const reloaded = page.getByLabel("欄位顯示名稱", { exact: true });
  await expect(reloaded.nth(0)).toHaveValue("既有");
  await expect(reloaded.nth(1)).toHaveValue("單行");
});
