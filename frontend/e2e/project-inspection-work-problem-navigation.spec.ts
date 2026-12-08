import fs from "node:fs/promises";
import path from "node:path";

import { expect, test, type APIRequestContext, type Locator, type Page } from "@playwright/test";

import { createProject, gotoWorkspace, seedActiveStandard, seedCatalog } from "./seed-helpers";

/**
 * 票 03 驗收：檢測作業問題導向修正位置。
 *
 * 1. 畫布問題（節點、連線、圖組）沿用既有定位：選取相關元素並只依既有規則
 *    調整視角，定位後 Popover 關閉。
 * 2. 欄位問題切換「欄位」頁籤並捲動、聚焦對應的欄位值輸入；共用欄位優先於
 *    同名情境欄位。
 * 3. 工具、判定與期間問題切換「其他」頁籤並聚焦各自區段的控制。
 * 4. 沒有修正目標的工作層級問題維持可讀、不切換區域；同一個問題重複點擊
 *    仍會再次捲動與聚焦。
 *
 * 全部使用正式路由、正式 API 與真實種子資料；第二個測試僅以完成命令的
 * 回應模擬後端目前單一情境路徑不會產生的「工作層級判定」缺漏，驗證同一條
 * 前端導向分支。
 */
const parentRoot = path.resolve("test-results/e2e-problem-navigation");
const sharedDataRoot = path.resolve("test-results/e2e-shared-data");

const PNG_BYTES = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from("e2e-problem-navigation-png-body"),
]);

test.afterAll(async () => {
  await fs.rm(parentRoot, { recursive: true, force: true });
  await fs.rm(sharedDataRoot, { recursive: true, force: true });
});

async function seedProject(request: APIRequestContext, suffix: string): Promise<string> {
  await seedCatalog(request, {
    groupId: "e2e.problemnav.general",
    groupName: "作業問題導向一般",
    fieldId: "e2e.problemnav.client",
    fieldName: "作業問題導向委託單位",
    photoGroupId: "e2e.problemnav.photos",
    requiredPhotoGroups: 1,
  });
  const standardVersionId = await seedActiveStandard(
    request,
    `e2e-problem-nav-${suffix}-${Date.now()}`,
    "E2E 作業問題導向規範",
    [
      {
        test_item_id: "6.1.1",
        name: "機體盤查",
        targets: ["UAV"],
        purpose: "驗證問題導向",
        method: "操作檢測工作區",
        criteria: ["外觀無損傷"],
        criteria_logic: "AND",
      },
    ],
  );
  return createProject(
    request,
    standardVersionId,
    path.join(parentRoot, "projects"),
    `問題導向專案 ${suffix}`,
  );
}

function toolbarOf(page: Page): Locator {
  return page.getByRole("toolbar", { name: "畫布工具列" });
}

function workHeader(page: Page): Locator {
  return page.locator(".inspection-work-header");
}

function openMenu(page: Page): Locator {
  return page.locator(".ant-dropdown-menu:visible");
}

async function openInspectionWork(page: Page, projectPath: string): Promise<void> {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await gotoWorkspace(page, projectPath);
  await page
    .getByRole("navigation", { name: "專案主導覽" })
    .getByRole("button", { name: "檢測作業", exact: true })
    .click();
  const inspectionNav = page.getByRole("navigation", { name: "章節與測項導覽" });
  await inspectionNav.getByRole("button", { name: "6 無人機系統" }).click();
  await inspectionNav.getByRole("button", { name: /機體盤查/ }).click();
  await expect(page.getByRole("heading", { name: "測項 6.1.1 機體盤查・UAV" })).toBeVisible();
}

async function fitCanvas(page: Page): Promise<void> {
  await toolbarOf(page).getByRole("button", { name: "顯示全部" }).click();
}

async function saveAfter(page: Page, action: () => Promise<void>): Promise<void> {
  const savedResponse = page.waitForResponse(
    (response) =>
      response.request().method() === "PUT" && response.url().includes("/api/inspection-work/work"),
    { timeout: 20_000 },
  );
  await action();
  const response = await savedResponse;
  expect(response.ok(), `自動存檔失敗（HTTP ${response.status()}）`).toBeTruthy();
  await expect(workHeader(page).getByText("已儲存", { exact: true })).toBeVisible();
}

async function completeWork(page: Page): Promise<void> {
  await toolbarOf(page).getByRole("button", { name: "完成檢測" }).click();
}

async function openProblems(page: Page, count: string): Promise<Locator> {
  const button = toolbarOf(page).getByRole("button", { name: `作業問題 ${count}` });
  if ((await button.getAttribute("aria-expanded")) !== "true") {
    await button.click();
  }
  const dialog = page.getByRole("dialog", { name: "檢測作業問題" });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function expectProblemsClosed(page: Page, count: string): Promise<void> {
  await expect(toolbarOf(page).getByRole("button", { name: `作業問題 ${count}` })).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  await expect(page.getByRole("dialog", { name: "檢測作業問題" })).toHaveCount(0);
}

function sidePanel(page: Page): Locator {
  return page.getByRole("complementary", { name: "素材與作業面板" });
}

test("畫布、欄位、工具、判定與期間問題導向各自的修正位置", async ({ page, request }) => {
  test.setTimeout(300_000);
  const projectPath = await seedProject(request, "workflow");
  await openInspectionWork(page, projectPath);
  const side = sidePanel(page);

  // 空白共用步驟產生即時流程問題；完成檢測再帶出沒有可修正目標的工作問題
  // 與工具、期間缺漏。此時仍沒有任何參與情境。
  await page.getByRole("button", { name: /新增共用步驟/ }).click();
  await expect(toolbarOf(page).getByRole("button", { name: "作業問題 1" })).toBeVisible();
  await completeWork(page);

  const initial = await openProblems(page, "4");
  for (const text of [
    "操作內容尚未填寫",
    "完成檢測需要至少一個目前參與情境",
    "工具狀態尚未確認，完成檢測前必須先確認",
    "尚未設定有效的作業期間",
  ]) {
    await expect(initial.getByText(text, { exact: true })).toHaveCount(1);
  }

  // 沒有修正目標的問題維持可讀：沒有按鈕、點擊不切換頁籤也不關閉清單。
  const noTarget = initial.getByText("完成檢測需要至少一個目前參與情境", { exact: true });
  await expect(
    initial.getByRole("button", { name: /完成檢測需要至少一個目前參與情境/ }),
  ).toHaveCount(0);
  await noTarget.click();
  await expect(side.getByRole("tab", { name: "素材" })).toHaveAttribute("aria-selected", "true");
  await expect(initial).toBeVisible();

  // 工具問題：切換「其他」、聚焦工具狀態控制、關閉清單。
  await initial.getByRole("button", { name: /工具狀態尚未確認/ }).click();
  await expect(side.getByRole("tab", { name: "其他" })).toHaveAttribute("aria-selected", "true");
  await expectProblemsClosed(page, "4");
  const toolsSection = page.getByRole("region", { name: "本作業使用工具" });
  const firstToolState = toolsSection.getByRole("radio").first();
  await expect(firstToolState).toBeFocused();
  await expect(firstToolState).toBeInViewport();

  // 同一個問題再點一次仍會再次聚焦與捲動。
  await openProblems(page, "4");
  await page
    .getByRole("dialog", { name: "檢測作業問題" })
    .getByRole("button", {
      name: /工具狀態尚未確認/,
    })
    .click();
  await expectProblemsClosed(page, "4");
  await expect(firstToolState).toBeFocused();

  // 期間問題：切換「其他」、聚焦自訂期間控制。
  await openProblems(page, "4");
  await page
    .getByRole("dialog", { name: "檢測作業問題" })
    .getByRole("button", {
      name: /尚未設定有效的作業期間/,
    })
    .click();
  const customPeriod = page.getByRole("checkbox", { name: "自訂期間" });
  await expectProblemsClosed(page, "4");
  await expect(customPeriod).toBeFocused();
  await expect(customPeriod).toBeInViewport();

  // 準備下一次完成：填入共用步驟並插入未填值的共用欄位、建立完整情境、
  // 確認工具與期間，留下未勾選的判定條件形成情境層級判定缺漏。
  const stepNode = page.locator(".inspection-canvas-node--step");
  await fitCanvas(page);
  const stepText = stepNode.getByLabel("操作內容");
  await saveAfter(page, async () => {
    await stepText.fill("查驗機體外觀");
    await stepText.blur();
  });
  await stepText.click();
  await stepText.press("End");
  await stepNode.getByRole("button", { name: "插入欄位" }).click();
  await openMenu(page).getByText("新增測項共用欄位", { exact: true }).click();
  const fieldDialog = page.getByRole("dialog").filter({ hasText: "新增欄位" });
  await fieldDialog.getByLabel("欄位名稱").fill("委託單位");
  await saveAfter(page, () => fieldDialog.getByRole("button", { name: "建立" }).click());
  await expect(stepNode.getByRole("button", { name: /欄位引用：委託單位/ })).toBeVisible();

  await toolbarOf(page).getByRole("button", { name: "新增情境" }).click();
  const scenarioFrame = page.locator(".inspection-canvas-scenario").first();
  await expect(scenarioFrame).toBeVisible();
  await fitCanvas(page);
  const scenarioName = scenarioFrame.getByLabel("情境名稱");
  await saveAfter(page, async () => {
    await scenarioName.fill("外觀情境");
    await scenarioName.blur();
  });
  await scenarioFrame.getByRole("button", { name: "新增第一個步驟" }).click();
  const operation = page.locator(".inspection-canvas-node--operation");
  await expect(operation).toHaveCount(1);
  await fitCanvas(page);
  const operationText = operation.getByLabel("操作內容");
  await saveAfter(page, async () => {
    await operationText.fill("執行外觀檢查");
    await operationText.blur();
  });
  await operation.getByRole("button", { name: "新增後續節點" }).click();
  await openMenu(page).getByText("新增通過結果", { exact: true }).click();
  const passResult = page.locator(".inspection-canvas-node--result").filter({
    has: page.locator(".inspection-canvas-node__label", { hasText: /^通過$/ }),
  });
  await expect(passResult).toHaveCount(1);
  await fitCanvas(page);
  const passText = passResult.getByLabel("結果敘述");
  await saveAfter(page, async () => {
    await passText.fill("檢查結果符合規範");
    await passText.blur();
  });

  await side.getByRole("tab", { name: "其他" }).click();
  await saveAfter(page, () =>
    toolsSection.getByRole("radio", { name: "未使用工具（N/A）", exact: true }).click(),
  );
  const nowButtons = page.getByRole("button", { name: "取得台北目前整點" });
  await saveAfter(page, async () => {
    await customPeriod.check();
    await nowButtons.nth(0).click();
    await nowButtons.nth(1).click();
  });

  await completeWork(page);
  const second = await openProblems(page, "2");
  for (const text of ["欄位「委託單位」的值尚未填寫", "唯一情境到達的結果與作業判定不一致"]) {
    await expect(second.getByText(text, { exact: true })).toHaveCount(1);
  }

  // 欄位問題：切換「欄位」頁籤，捲動並聚焦對應欄位值輸入（以穩定標記為準）。
  const fieldInput = side.getByLabel("欄位值：委託單位");
  await expect(fieldInput).toHaveCount(1);
  const fieldId = await fieldInput.getAttribute("data-field-id");
  expect(fieldId).not.toBeNull();
  await expect(fieldInput).toHaveAttribute("data-field-scope", "common");
  await second.getByRole("button", { name: /欄位「委託單位」的值尚未填寫/ }).click();
  await expect(side.getByRole("tab", { name: "欄位" })).toHaveAttribute("aria-selected", "true");
  await expectProblemsClosed(page, "2");
  await expect(fieldInput).toBeFocused();
  await expect(fieldInput).toBeInViewport();

  // 情境層級判定問題：切換「其他」並聚焦判定控制，不以畫布定位。
  await openProblems(page, "2");
  await page
    .getByRole("dialog", { name: "檢測作業問題" })
    .getByRole("button", {
      name: /唯一情境到達的結果與作業判定不一致/,
    })
    .click();
  await expect(side.getByRole("tab", { name: "其他" })).toHaveAttribute("aria-selected", "true");
  const judgmentSection = page.getByRole("region", { name: "本作業判定" });
  const criterion = judgmentSection.getByRole("checkbox", { name: "外觀無損傷" });
  await expectProblemsClosed(page, "2");
  await expect(criterion).toBeFocused();
  await expect(criterion).toBeInViewport();
});

test("畫布節點、連線與圖組問題沿用既有定位", async ({ page, request }) => {
  test.setTimeout(240_000);
  const projectPath = await seedProject(request, "canvas");
  await openInspectionWork(page, projectPath);

  const upload = await request.post("/api/inspection-work/materials/upload", {
    multipart: {
      path: projectPath,
      test_item_id: "6.1.1",
      target: "UAV",
      file: { name: "圖組照片.png", mimeType: "image/png", buffer: PNG_BYTES },
    },
  });
  expect(upload.ok()).toBeTruthy();
  const materialId = ((await upload.json()) as { material_id: string }).material_id;

  const current = await request.get("/api/inspection-work/work", {
    params: { path: projectPath, test_item_id: "6.1.1", target: "UAV" },
  });
  expect(current.ok()).toBeTruthy();
  const work = (await current.json()) as { revision: number };
  const saved = await request.put("/api/inspection-work/work", {
    data: {
      path: projectPath,
      test_item_id: "6.1.1",
      target: "UAV",
      expected_revision: work.revision,
      note: "",
      period: null,
      common_steps: [
        { node_id: "blank-step", kind: "operation", text: "", position: { x: 0, y: -320 } },
      ],
      scenarios: [
        {
          scenario_id: "scenario-a",
          name: "甲情境",
          excluded: false,
          nodes: [
            {
              node_id: "n1",
              kind: "operation",
              text: "操作甲",
              position: { x: 0, y: 0 },
              figure_groups: [
                {
                  group_id: "g1",
                  layout: "single",
                  caption: "",
                  usages: [{ usage_id: "u1", material_id: materialId }],
                },
              ],
            },
            {
              node_id: "r1",
              kind: "result",
              text: "通過",
              result_type: "pass",
              position: { x: 320, y: 0 },
            },
          ],
          connections: [
            {
              connection_id: "c1",
              source_node_id: "n1",
              target_node_id: "r1",
              source_handle: "right",
              target_handle: "left",
            },
          ],
          answers: {},
        },
        {
          scenario_id: "scenario-b",
          name: "乙情境",
          excluded: false,
          nodes: [
            { node_id: "n2", kind: "operation", text: "操作乙", position: { x: 0, y: 0 } },
            {
              node_id: "r3",
              kind: "result",
              text: "通過",
              result_type: "pass",
              position: { x: 320, y: 0 },
            },
          ],
          connections: [
            {
              connection_id: "c3",
              source_node_id: "n2",
              target_node_id: "r3",
              source_handle: "right",
              target_handle: "left",
            },
          ],
          answers: {},
        },
      ],
      tools_state: "na",
      tool_ids: [],
      common_field_values: {},
      condition_values: {},
      not_applicable: false,
    },
  });
  expect(saved.ok(), `${saved.status()} ${await saved.text()}`).toBeTruthy();

  // 儲存驗證不允許同一來源的重複後續連線；這種連線問題只會來自既有檔案資料，
  // 因此直接在工作複本的 project.json 加入第二條連線，重現後端仍會回報的缺漏。
  const projectFile = path.join(projectPath, "project.json");
  const document = JSON.parse(await fs.readFile(projectFile, "utf8")) as {
    inspection_work: {
      test_items: Record<
        string,
        {
          works: Record<
            string,
            {
              revision: number;
              scenarios: Array<{
                nodes: Array<Record<string, unknown>>;
                connections: Array<Record<string, unknown>>;
              }>;
            }
          >;
        }
      >;
    };
  };
  const targetWork = document.inspection_work.test_items["6.1.1"]?.works["UAV"];
  expect(targetWork).toBeDefined();
  if (targetWork === undefined || targetWork.scenarios[0] === undefined) {
    throw new Error("seeded work is missing its first scenario");
  }
  targetWork.scenarios[0].nodes.push({
    node_id: "r-dup",
    kind: "result",
    text: "未通過",
    result_type: "fail",
    position: { x: 320, y: 180 },
  });
  targetWork.scenarios[0].connections.push({
    connection_id: "c-dup",
    source_node_id: "n1",
    target_node_id: "r-dup",
    source_handle: "right",
    target_handle: "left",
  });
  targetWork.revision += 1;
  await fs.writeFile(projectFile, JSON.stringify(document), "utf8");

  await openInspectionWork(page, projectPath);
  const live = await openProblems(page, "2");
  await live.getByRole("button", { name: /操作內容尚未填寫/ }).click();
  await expect(page.locator('.react-flow__node[data-id="blank-step"]')).toHaveClass(/selected/);
  await expectProblemsClosed(page, "2");

  await completeWork(page);
  const completed = await openProblems(page, "4");
  await completed.getByRole("button", { name: /有照片的圖組必須填寫圖說/ }).click();
  await expect(page.locator('.react-flow__node[data-id="n1"]')).toHaveClass(/selected/);
  await expectProblemsClosed(page, "4");

  await openProblems(page, "4");
  await page
    .getByRole("dialog", { name: "檢測作業問題" })
    .getByRole("button", {
      name: /同一節點或選項只能有一個後續連線/,
    })
    .click();
  await expect(page.locator('.react-flow__edge[data-id="c1"]')).toHaveClass(/selected/);
  await expect(page.locator('.react-flow__edge[data-id="c-dup"]')).toHaveClass(/selected/);
  await expectProblemsClosed(page, "4");
});

test("工作層級判定問題導向其他頁籤的判定區段", async ({ page, request }) => {
  test.setTimeout(180_000);
  const projectPath = await seedProject(request, "work-judgment");
  await openInspectionWork(page, projectPath);
  const side = sidePanel(page);

  // 後端目前只在多情境／單情境路徑產生情境層級判定問題；工作層級的
  // judgment_na_* 缺漏仍必須走同一條前端導向分支，因此以完成命令的回應
  // 驗證該分支。
  await page.route("**/api/inspection-work/complete", async (route) => {
    await route.fulfill({
      status: 422,
      contentType: "application/json",
      body: JSON.stringify({
        code: "inspection_work_incomplete",
        message_key: "errors.inspectionWork.incomplete",
        field_path: null,
        params: {},
        issues: [],
        problems: [
          {
            problem_type: "judgment_na_result_pass",
            message_key: "errors.inspectionWork.naScenarioResultPass",
            params: { name: "外觀情境" },
            scenario_id: null,
            element_kind: "work",
            element_ids: ["work-1"],
          },
        ],
      }),
    });
  });

  await side.getByRole("tab", { name: "素材" }).click();
  await completeWork(page);
  const list = await openProblems(page, "1");
  await list.getByRole("button", { name: /情境「外觀情境」到達通過結果/ }).click();

  await expect(side.getByRole("tab", { name: "其他" })).toHaveAttribute("aria-selected", "true");
  const judgmentSection = page.getByRole("region", { name: "本作業判定" });
  const notApplicable = judgmentSection.getByRole("checkbox", { name: "本作業不適用" });
  const criterion = judgmentSection.getByRole("checkbox", { name: "外觀無損傷" });
  await expect(criterion).toBeFocused();
  await expect(notApplicable).toBeVisible();
  await expectProblemsClosed(page, "1");
  await page.unroute("**/api/inspection-work/complete");
});
