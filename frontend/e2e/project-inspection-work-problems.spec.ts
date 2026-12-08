import fs from "node:fs/promises";
import path from "node:path";

import { expect, test, type Locator, type Page } from "@playwright/test";

import { createProject, gotoWorkspace, seedActiveStandard, seedCatalog } from "./seed-helpers";

/**
 * 票 02 驗收：單一「檢測作業問題」清單。
 *
 * 先建立一個即時流程問題（空白入口步驟），再執行完成檢測取得其他缺漏。
 * 驗收單一 Popover 自動展開、去重總數、各區不再重複完整清單、成功保存清除
 * 完成缺漏但保留即時問題、再次完成取得新結果，以及命令錯誤不混入清單。
 */
const parentRoot = path.resolve("test-results/e2e-work-problems");

test.afterAll(async () => {
  await fs.rm(parentRoot, { recursive: true, force: true });
});

function toolbarOf(page: Page): Locator {
  return page.getByRole("toolbar", { name: "畫布工具列" });
}

function workHeader(page: Page): Locator {
  return page.locator(".inspection-work-header");
}

async function openInspectionWork(page: Page, projectPath: string): Promise<void> {
  await gotoWorkspace(page, projectPath);
  await page
    .getByRole("navigation", { name: "專案主導覽" })
    .getByRole("button", {
      name: "檢測作業",
      exact: true,
    })
    .click();
  const inspectionNav = page.getByRole("navigation", { name: "章節與測項導覽" });
  await inspectionNav.getByRole("button", { name: "6 無人機系統" }).click();
  await inspectionNav.getByRole("button", { name: /機體盤查/ }).click();
  await expect(page.getByRole("heading", { name: "測項 6.1.1 機體盤查・UAV" })).toBeVisible();
}

/** Create one empty scenario, then its blank entry step: two live flow problems. */
async function createLiveFlowProblems(page: Page): Promise<void> {
  const toolbar = toolbarOf(page);
  await toolbar.getByRole("button", { name: "新增情境" }).click();
  await expect(toolbar.getByRole("button", { name: "作業問題 1" })).toBeVisible();

  const scenarioFrame = page.locator(".react-flow__node-scenarioFrame").first();
  await expect(scenarioFrame).toBeVisible();
  await scenarioFrame.getByRole("button", { name: "新增第一個步驟" }).click();
  await expect(toolbar.getByRole("button", { name: "作業問題 2" })).toBeVisible();
  // 即時問題更新不得自動展開清單。
  await expect(toolbar.getByRole("button", { name: "作業問題 2" })).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  await expect(page.getByRole("dialog", { name: "檢測作業問題" })).toHaveCount(0);
}

/** Choose N/A tools: the next save clears the old completion gaps. */
async function chooseNoTools(page: Page): Promise<void> {
  const tools = page.getByRole("region", { name: "本作業使用工具" });
  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === "PUT" && response.url().includes("/api/inspection-work/work"),
    { timeout: 20_000 },
  );
  await tools.getByRole("radio", { name: "未使用工具（N/A）", exact: true }).click();
  expect((await saved).ok()).toBeTruthy();
  await expect(workHeader(page).getByText("已儲存", { exact: true })).toBeVisible();
}

async function saveNote(page: Page, text: string): Promise<void> {
  const note = page.getByLabel("作業備註");
  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === "PUT" && response.url().includes("/api/inspection-work/work"),
    { timeout: 20_000 },
  );
  await note.fill(text);
  await note.blur();
  expect((await saved).ok()).toBeTruthy();
  await expect(workHeader(page).getByText("已儲存", { exact: true })).toBeVisible();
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

async function closeProblems(page: Page, count: string): Promise<void> {
  const button = toolbarOf(page).getByRole("button", { name: `作業問題 ${count}` });
  if ((await button.getAttribute("aria-expanded")) === "true") {
    await button.click();
  }
  await expect(button).toHaveAttribute("aria-expanded", "false");
}

test("檢測作業問題集中在單一清單：去重、自動展開、保存後清除與錯誤邊界", async ({
  page,
  request,
}) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1920, height: 1080 });
  await seedCatalog(request, {
    groupId: "e2e.workproblems.general",
    groupName: "作業問題驗收一般",
    fieldId: "e2e.workproblems.client",
    fieldName: "作業問題驗收委託單位",
    photoGroupId: "e2e.workproblems.photos",
    requiredPhotoGroups: 1,
  });
  const standardVersionId = await seedActiveStandard(
    request,
    `e2e-work-problems-${Date.now()}`,
    "E2E 檢測作業問題規範",
    [
      {
        test_item_id: "6.1.1",
        name: "機體盤查",
        targets: ["UAV"],
        purpose: "確認機體外觀",
        method: "目視檢查",
        criteria: ["外觀無損傷"],
        criteria_logic: "AND",
      },
    ],
  );
  const projectPath = await createProject(
    request,
    standardVersionId,
    path.join(parentRoot, "projects"),
    "檢測作業問題驗收專案",
  );

  await openInspectionWork(page, projectPath);
  await createLiveFlowProblems(page);

  // 完成檢測因完整性問題失敗：同一個 Popover 自動展開並去重。
  await toolbarOf(page).getByRole("button", { name: "完成檢測" }).click();
  const countButton = toolbarOf(page).getByRole("button", { name: "作業問題 5" });
  await expect(countButton).toHaveAttribute("aria-expanded", "true");
  const problems = page.getByRole("dialog", { name: "檢測作業問題" });
  await expect(problems).toBeVisible();
  for (const text of [
    "操作內容尚未填寫",
    "情境流程尚未連接到任何結果節點",
    "參與情境的名稱尚未填寫",
    "工具狀態尚未確認，完成檢測前必須先確認",
    "尚未設定有效的作業期間",
  ]) {
    await expect(problems.getByText(text, { exact: true })).toHaveCount(1);
  }

  // 點擊可定位的完成缺漏會關閉 Popover。
  await problems.getByRole("button", { name: /操作內容尚未填寫/ }).click();
  await expect(countButton).toHaveAttribute("aria-expanded", "false");

  // 工具、判定、期間與畫布下方不再重複完整缺漏。
  await page.getByRole("tab", { name: "其他" }).click();
  await expect(page.getByRole("region", { name: "完成檢測缺漏" })).toHaveCount(0);
  await expect(
    page
      .getByRole("region", { name: "本作業使用工具" })
      .getByText("工具狀態尚未確認，完成檢測前必須先確認", { exact: true }),
  ).toHaveCount(0);
  await expect(
    page
      .getByRole("region", { name: "本作業判定" })
      .getByText("唯一情境到達的結果與作業判定不一致", { exact: true }),
  ).toHaveCount(0);
  await expect(
    page.locator('[data-field-path="period"]').getByText("尚未設定有效的作業期間", { exact: true }),
  ).toHaveCount(0);

  // 成功保存只清除完成缺漏，即時流程問題仍在。
  await saveNote(page, "保存後只留即時問題");
  await expect(toolbarOf(page).getByRole("button", { name: "作業問題 2" })).toBeVisible();
  const liveOnly = await openProblems(page, "2");
  await expect(liveOnly.getByText("操作內容尚未填寫", { exact: true })).toHaveCount(1);
  await expect(liveOnly.getByText("情境流程尚未連接到任何結果節點", { exact: true })).toHaveCount(
    1,
  );
  await expect(
    liveOnly.getByText("工具狀態尚未確認，完成檢測前必須先確認", { exact: true }),
  ).toHaveCount(0);
  await expect(liveOnly.getByText("尚未設定有效的作業期間", { exact: true })).toHaveCount(0);
  await closeProblems(page, "2");

  // 再次完成檢測以新的完整結果取代舊結果。
  await chooseNoTools(page);
  await expect(toolbarOf(page).getByRole("button", { name: "作業問題 2" })).toBeVisible();
  await toolbarOf(page).getByRole("button", { name: "完成檢測" }).click();
  const refreshed = await openProblems(page, "4");
  await expect(
    refreshed.getByText("工具狀態尚未確認，完成檢測前必須先確認", { exact: true }),
  ).toHaveCount(0);
  for (const text of [
    "操作內容尚未填寫",
    "情境流程尚未連接到任何結果節點",
    "參與情境的名稱尚未填寫",
    "尚未設定有效的作業期間",
  ]) {
    await expect(refreshed.getByText(text, { exact: true })).toHaveCount(1);
  }
  await closeProblems(page, "4");

  // 完成檢測 API 錯誤留在頁首命令錯誤區，不進入清單也不清除舊缺漏。
  await page.route("**/api/inspection-work/complete", async (route) => {
    await route.fulfill({
      status: 500,
      contentType: "application/json",
      body: JSON.stringify({
        code: "inspection_work_write_failed",
        message_key: "errors.inspectionWork.writeFailed",
        field_path: null,
        params: {},
        issues: [],
      }),
    });
  });
  await toolbarOf(page).getByRole("button", { name: "完成檢測" }).click();
  await expect(
    workHeader(page).getByRole("alert").filter({ hasText: "檢測作業儲存失敗" }),
  ).toBeVisible();
  await expect(toolbarOf(page).getByRole("button", { name: "作業問題 4" })).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  const afterError = await openProblems(page, "4");
  await expect(afterError.getByText("尚未設定有效的作業期間", { exact: true })).toHaveCount(1);
  await expect(afterError.getByText("檢測作業儲存失敗", { exact: false })).toHaveCount(0);
  await page.unroute("**/api/inspection-work/complete");
});
