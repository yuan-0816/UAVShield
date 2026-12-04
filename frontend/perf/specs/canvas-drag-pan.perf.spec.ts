/**
 * Canvas drag / pan benchmark on a fixed heavy sample.
 *
 * Sample: 65 React Flow nodes, 63 edges, 56 TipTap editors, 4 figure groups,
 * 6 images and 6 scenario frames at fit view. Seeds one work through the public
 * API (the same payload the app saves), then measures:
 *
 *   - a 40-move drag of one operation node,
 *   - a 40-move Ctrl+drag pan.
 *
 * Each gesture records requestAnimationFrame intervals and reports p50, p95,
 * max and the number of frames above 16.7 / 33 / 50 ms. The acceptance gate is
 * drag p95 <= 33 ms and no frame above 100 ms in either gesture.
 *
 * One short drag and one short Ctrl pan run first as a discarded warm-up so
 * font loading, first paint and first layout are not part of the samples.
 *
 * This spec is not collected by the default `frontend/e2e` config; run it with
 * `pnpm --filter uavshield-frontend exec playwright test -c perf/playwright.config.ts`.
 */
import fs from "node:fs/promises";
import path from "node:path";

import { expect, test, type APIRequestContext } from "@playwright/test";

import {
  createProject,
  gotoWorkspace,
  seedActiveStandard,
  seedCatalog,
} from "../../e2e/seed-helpers";
import {
  ctrlPan,
  dragOperationNodeMoves,
  fitCanvas,
  measure,
  openHeavyWork,
  releaseDrag,
  sampleDom,
  warmUpCanvas,
} from "../canvas-harness";

const WORKSPACE = path.resolve(import.meta.dirname, "../..");
const OUTPUT_DIR = path.join(WORKSPACE, "test-results", "perf-canvas");
const PROJECTS_DIR = path.join(WORKSPACE, "test-results", "perf-projects");

const PNG_BYTES = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=",
  "base64",
);

const TEST_ITEM = {
  test_item_id: "6.1.1",
  name: "機體盤查",
  targets: ["UAV"],
  purpose: "確認機體外觀與隨附文件",
  method: "目視檢查與文件核對",
  criteria: ["外觀無損傷"],
  criteria_logic: "AND",
};

const EXPECTED_SAMPLE = {
  nodes: 65,
  edges: 63,
  editors: 56,
  figureGroups: 4,
  images: 6,
  scenarioFrames: 6,
  operationNodes: 45,
};

async function uploadPhoto(request: APIRequestContext, projectPath: string): Promise<string> {
  const response = await request.post("/api/inspection-work/materials/upload", {
    multipart: {
      path: projectPath,
      test_item_id: "6.1.1",
      target: "UAV",
      file: { name: "perf.png", mimeType: "image/png", buffer: PNG_BYTES },
    },
  });
  expect(
    response.ok(),
    `upload failed: ${response.status()} ${await response.text()}`,
  ).toBeTruthy();
  const record = (await response.json()) as { material_id: string };
  return record.material_id;
}

type Group = {
  group_id: string;
  layout: "single" | "double";
  caption: string;
  usages: Array<{ usage_id: string; material_id: string }>;
};

/** The fixed sample: 6 scenarios, 4 figure groups, 6 images, one 4-option decision. */
function buildHeavyWork(materialId: string): { common_steps: unknown[]; scenarios: unknown[] } {
  const group = (id: string, layout: "single" | "double", usages: number): Group => ({
    group_id: id,
    layout,
    caption: `圖組 ${id}`,
    usages: Array.from({ length: usages }, (_, index) => ({
      usage_id: `${id}-usage-${index}`,
      material_id: materialId,
    })),
  });

  const commonSteps = [0, 1, 2].map((index) => ({
    node_id: `c${index}`,
    kind: "operation",
    text: `共用步驟 ${index + 1}：確認機體外觀、序號與標示，並記錄量測結果。`,
    figure_groups: index === 2 ? [group("g-common", "double", 2)] : [],
  }));

  const operation = (id: string, text: string, figures: Group[] = []) => ({
    node_id: id,
    kind: "operation",
    text,
    figure_groups: figures,
  });
  const result = (id: string, type: "pass" | "fail" | "not_applicable") => ({
    node_id: id,
    kind: "result",
    result_type: type,
    text:
      type === "pass"
        ? "檢查結果符合規範。"
        : type === "fail"
          ? "檢查結果不符合規範。"
          : "本項不適用於此機型。",
  });

  const scenarios: unknown[] = [];

  {
    const nodes: unknown[] = [operation("s1-entry", "開始執行第一情境的量測與記錄作業。")];
    const options = [1, 2, 3, 4].map((index) => ({
      option_id: `s1-opt${index}`,
      text: `路徑 ${index}`,
    }));
    nodes.push({
      node_id: "s1-decision",
      kind: "decision",
      question: "量測結果是否落在容許範圍內？",
      options,
    });
    const connections: unknown[] = [
      {
        connection_id: "s1-link-entry",
        source_node_id: "s1-entry",
        target_node_id: "s1-decision",
      },
    ];
    for (let index = 1; index <= 4; index += 1) {
      nodes.push(
        operation(
          `s1-op${index}`,
          `依選項 ${index} 執行後續處置：拆解、清潔、複測並記錄所有觀察結果。`,
          index === 1
            ? [group("g-s1-op1", "single", 1)]
            : index === 2
              ? [group("g-s1-op2", "double", 2)]
              : [],
        ),
      );
      connections.push({
        connection_id: `s1-link-opt${index}`,
        source_node_id: "s1-decision",
        target_node_id: `s1-op${index}`,
        source_option_id: `s1-opt${index}`,
      });
    }
    const resultTypes = ["pass", "fail", "not_applicable"] as const;
    resultTypes.forEach((type, index) => {
      nodes.push(result(`s1-result${index + 1}`, type));
      connections.push({
        connection_id: `s1-link-result${index + 1}`,
        source_node_id: `s1-op${index + 1}`,
        target_node_id: `s1-result${index + 1}`,
      });
    });
    scenarios.push({
      scenario_id: "scenario-1",
      name: "外觀與文件複查",
      nodes,
      connections,
      answers: { "s1-decision": "s1-opt1" },
    });
  }

  for (let s = 2; s <= 6; s += 1) {
    const nodes: unknown[] = [];
    const connections: unknown[] = [];
    for (let index = 1; index <= 8; index += 1) {
      nodes.push(
        operation(
          `s${s}-op${index}`,
          `情境 ${s} 第 ${index} 步：依程序執行檢查、比對紀錄並填寫觀察結果。`,
          s === 2 && index === 1 ? [group(`g-s${s}-op1`, "single", 1)] : [],
        ),
      );
      if (index > 1) {
        connections.push({
          connection_id: `s${s}-link-${index}`,
          source_node_id: `s${s}-op${index - 1}`,
          target_node_id: `s${s}-op${index}`,
        });
      }
    }
    nodes.push(result(`s${s}-result`, s === 5 ? "fail" : "pass"));
    connections.push({
      connection_id: `s${s}-link-result`,
      source_node_id: `s${s}-op8`,
      target_node_id: `s${s}-result`,
    });
    scenarios.push({ scenario_id: `scenario-${s}`, name: `情境 ${s}`, nodes, connections });
  }

  return { common_steps: commonSteps, scenarios };
}

async function saveWork(request: APIRequestContext, projectPath: string): Promise<void> {
  const materialId = await uploadPhoto(request, projectPath);
  const work = buildHeavyWork(materialId);
  const response = await request.put("/api/inspection-work/work", {
    data: {
      path: projectPath,
      test_item_id: "6.1.1",
      target: "UAV",
      expected_revision: 0,
      note: "",
      common_steps: work.common_steps,
      scenarios: work.scenarios,
    },
  });
  expect(
    response.ok(),
    `save work failed: ${response.status()} ${await response.text()}`,
  ).toBeTruthy();
}

test("heavy canvas drag and pan stay within the frame budget", async ({ page, request }) => {
  test.setTimeout(900_000);
  await page.setViewportSize({ width: 1600, height: 1000 });

  const { operationNodes, ...expectedDom } = EXPECTED_SAMPLE;
  await seedCatalog(request, {
    groupId: "e2e.perf.general",
    groupName: "效能樣本一般",
    fieldId: "e2e.perf.client",
    fieldName: "委託單位",
    photoGroupId: "e2e.perf.photos",
    requiredPhotoGroups: 3,
  });
  const standardVersionId = await seedActiveStandard(request, "e2e-perf-canvas", "效能樣本規範", [
    TEST_ITEM,
  ]);
  const projectPath = await createProject(
    request,
    standardVersionId,
    PROJECTS_DIR,
    `效能樣本-${Date.now()}`,
  );
  await saveWork(request, projectPath);

  await gotoWorkspace(page, projectPath);
  await openHeavyWork(page);
  await expect(page.locator(".react-flow__node-operation")).toHaveCount(operationNodes, {
    timeout: 30_000,
  });
  await fitCanvas(page);

  const dom = await sampleDom(page);
  expect(dom).toEqual(expectedDom);

  await warmUpCanvas(page);

  const drag = await measure(page, () => dragOperationNodeMoves(page));
  const dropCommit = await measure(page, () => releaseDrag(page));
  const pan = await measure(page, () => ctrlPan(page));

  const result = {
    date: new Date().toISOString(),
    sample: dom,
    drag,
    dropCommit,
    pan,
  };
  await fs.mkdir(OUTPUT_DIR, { recursive: true });
  const file = path.join(OUTPUT_DIR, `canvas-${Date.now()}.json`);
  await fs.writeFile(file, JSON.stringify(result, null, 2));
  console.log("CANVAS_PERF_RESULT_START");
  console.log(JSON.stringify(result, null, 2));
  console.log("CANVAS_PERF_RESULT_END");
  console.log(`saved: ${file}`);

  expect(drag.p95, "drag p95 (ms)").toBeLessThanOrEqual(33);
  expect(drag.max, "drag max frame (ms)").toBeLessThanOrEqual(100);
  expect(pan.p95, "pan p95 (ms)").toBeLessThanOrEqual(33);
  expect(pan.max, "pan max frame (ms)").toBeLessThanOrEqual(100);
});
