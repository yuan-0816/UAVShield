import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import "../i18n";
import type { InspectionCanvasNode, InspectionScenario } from "../api/inspectionWork";
import { ProjectInspectionWorkTab } from "./ProjectInspectionWorkTab";

// React Flow rendering makes these interaction tests heavier than average, and
// the shared machine load pushes the default 5s limit into flake territory.
vi.setConfig({ testTimeout: 15000 });

// The canvas props are captured so a test can observe whether one keystroke
// re-renders the whole flow (ticket 28, root cause one).
const capturedFlow = vi.hoisted(() => ({
  current: null as Record<string, unknown> | null,
}));

vi.mock("@xyflow/react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@xyflow/react")>();
  const React = await import("react");
  return {
    ...actual,
    ReactFlow: (props: Record<string, unknown>) => {
      capturedFlow.current = props;
      return React.createElement(actual.ReactFlow as never, props as never);
    },
  };
});

function jsonResponse(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body } as Response;
}

function errorResponse(status: number, body: unknown): Response {
  return { ok: false, status, json: async () => body } as Response;
}

const workspaceBody = {
  project_id: "project-1",
  standard_version_id: "standard-1",
  chapter_ids: ["6"],
  chapters: [
    {
      chapter_id: "6",
      name: "無人機系統",
      test_items: [
        {
          test_item_id: "6.1.1",
          name: "機體盤查",
          targets: ["UAV"],
          mode: null,
          works: [
            {
              target: "UAV",
              work_id: "work-1",
              status: "not_started",
              revision: 0,
              is_active: true,
            },
          ],
        },
      ],
    },
  ],
};

type ServerWork = {
  project_id: string;
  chapter_id: string;
  test_item_id: string;
  target: string;
  work_id: string;
  status: string;
  revision: number;
  note: string;
  common_steps: InspectionCanvasNode[];
  scenarios: InspectionScenario[];
};

function initialServerWork(): ServerWork {
  return {
    project_id: "project-1",
    chapter_id: "6",
    test_item_id: "6.1.1",
    target: "UAV",
    work_id: "work-1",
    status: "not_started",
    revision: 0,
    note: "",
    common_steps: [],
    scenarios: [],
  };
}

type ApiMockOptions = {
  onPut?: (
    body: Record<string, unknown>,
    server: ServerWork,
  ) => Response | null | Promise<Response | null>;
};

function mockInspectionApi(options: ApiMockOptions = {}) {
  const server = initialServerWork();
  const putBodies: Record<string, unknown>[] = [];

  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    if (url.includes("/api/inspection-work/workspace")) {
      return jsonResponse(workspaceBody);
    }
    if (url.includes("/api/inspection-work/materials")) {
      return jsonResponse({
        project_id: "project-1",
        test_item_id: "6.1.1",
        target: "UAV",
        photos: [],
        files: [],
      });
    }
    if (method === "PUT") {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      putBodies.push(body);
      const custom = await options.onPut?.(body, server);
      if (custom !== null && custom !== undefined) {
        return custom;
      }
      if (Number(body["expected_revision"]) !== server.revision) {
        return errorResponse(409, {
          code: "inspection_work_revision_conflict",
          message_key: "errors.inspectionWork.revisionConflict",
          field_path: null,
          params: {},
          issues: [],
        });
      }
      server.revision += 1;
      server.note = String(body["note"]);
      if (Array.isArray(body["common_steps"])) {
        server.common_steps = body["common_steps"] as InspectionCanvasNode[];
      }
      if (Array.isArray(body["scenarios"])) {
        server.scenarios = body["scenarios"] as InspectionScenario[];
      }
      return jsonResponse({ ...server });
    }
    if (url.includes("/api/inspection-work/work")) {
      return jsonResponse({ ...server });
    }
    throw new Error(`unexpected ${url}`);
  });

  return { server, putBodies };
}

/** One scenario with a single entry operation node, ready for text editing. */
function entryScenario(text = ""): InspectionScenario {
  return {
    scenario_id: "scenario-1",
    name: "USB 傳輸情境",
    excluded: false,
    nodes: [{ node_id: "entry-1", kind: "operation", text }],
    connections: [],
    answers: {},
  };
}

function renderTab() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <ProjectInspectionWorkTab projectPath="C:\projects\測試專案" />
    </QueryClientProvider>,
  );
}

async function openWork(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: "6 無人機系統" }));
  await user.click(await screen.findByRole("button", { name: /機體盤查/ }));
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("節點文字輸入體驗", () => {
  it("節點文字以本地狀態輸入，打字不重繪畫布、失焦後才保存一次", async () => {
    const api = mockInspectionApi();
    api.server.scenarios = [entryScenario()];
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const textarea = await screen.findByPlaceholderText("尚未填寫操作內容");
    await user.click(textarea);
    const nodesBefore = capturedFlow.current?.nodes;

    fireEvent.change(textarea, { target: { value: "查驗" } });
    // One keystroke must not rebuild the canvas node array (root cause one).
    expect(capturedFlow.current?.nodes).toBe(nodesBefore);
    expect(api.putBodies).toHaveLength(0);

    fireEvent.change(textarea, { target: { value: "查驗步驟" } });
    expect(capturedFlow.current?.nodes).toBe(nodesBefore);
    expect(api.putBodies).toHaveLength(0);

    await user.tab();
    await waitFor(() => expect(api.putBodies).toHaveLength(1));
    const scenarios = api.putBodies[0]?.["scenarios"] as InspectionScenario[];
    expect(scenarios[0]?.nodes?.[0]?.text).toBe("查驗步驟");
    expect(await screen.findByText("已儲存")).toBeInTheDocument();
    expect(textarea).toHaveValue("查驗步驟");
  });
});
