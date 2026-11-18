import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import "../i18n";
import type { InspectionCanvasNode, InspectionScenario } from "../api/inspectionWork";
import { FIELD_TOKEN_END, FIELD_TOKEN_START } from "./inspectionFieldTokens";
import { ProjectInspectionWorkTab } from "./ProjectInspectionWorkTab";

// React Flow rendering makes these interaction tests heavier than average, and
// the shared machine load pushes the default 5s limit into flake territory.
vi.setConfig({ testTimeout: 15000 });

function token(fieldId: string): string {
  return `${FIELD_TOKEN_START}f:${fieldId}${FIELD_TOKEN_END}`;
}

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
  common_field_values: Record<string, string>;
};

type FieldRecord = { field_id: string; name: string; value: string; references: unknown[] };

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
    common_steps: [{ node_id: "step-1", kind: "operation", text: `查驗 ${token("field-1")}` }],
    scenarios: [
      {
        scenario_id: "scenario-1",
        name: "USB-A",
        fields: { "sf-1": { field_id: "sf-1", name: "介面名稱" } },
        field_values: { "sf-1": "USB-A" },
        nodes: [
          {
            node_id: "entry-1",
            kind: "operation",
            text: `記錄 ${token("field-1")} 與 ${token("sf-1")}`,
          },
          {
            node_id: "result-1",
            kind: "result",
            result_type: "pass",
            text: `通過 ${token("field-1")}`,
          },
        ],
        connections: [
          {
            connection_id: "conn-1",
            source_node_id: "entry-1",
            target_node_id: "result-1",
            source_handle: "right",
            target_handle: "left",
          },
        ],
      },
      {
        scenario_id: "scenario-2",
        name: "SD 卡",
        fields: { "sf-2": { field_id: "sf-2", name: "介面名稱" } },
        field_values: { "sf-2": "microSD" },
        nodes: [{ node_id: "entry-2", kind: "operation", text: `記錄 ${token("sf-2")}` }],
        connections: [],
      },
    ],
    common_field_values: { "field-1": "DJI Matrice 300" },
  };
}

type MockOptions = {
  onPut?: (body: Record<string, unknown>, server: ServerWork) => Response | null;
};

function mockInspectionApi(options: MockOptions = {}) {
  const server = initialServerWork();
  const putBodies: Record<string, unknown>[] = [];
  const commonFields: FieldRecord[] = [
    { field_id: "field-1", name: "受測設備型號", value: "", references: [] },
  ];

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
    if (url.includes("/api/inspection-work/fields")) {
      return jsonResponse({
        project_id: "project-1",
        test_item_id: "6.1.1",
        target: "UAV",
        revision: server.revision,
        common_fields: commonFields.map((record) => ({
          ...record,
          value: server.common_field_values[record.field_id] ?? "",
        })),
        scenario_fields: [],
      });
    }
    if (method === "PUT") {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      putBodies.push(body);
      const custom = options.onPut?.(body, server);
      if (custom !== null && custom !== undefined) {
        return custom;
      }
      if (Number(body["expected_revision"]) !== server.revision) {
        return errorResponse(409, {
          code: "inspection_work_revision_conflict",
          message_key: "errors.inspectionWork.revisionConflict",
          field_path: null,
          params: {
            expected: String(body["expected_revision"]),
            actual: String(server.revision),
          },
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
      if (body["common_field_values"] !== null && body["common_field_values"] !== undefined) {
        server.common_field_values = body["common_field_values"] as Record<string, string>;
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

describe("欄位值同步與自動儲存", () => {
  it("共用欄位在任一引用位置修改後同一作用範圍立即同步並失焦保存", async () => {
    const api = mockInspectionApi();
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const inputs = await screen.findAllByLabelText("欄位值：受測設備型號");
    expect(inputs).toHaveLength(3);
    for (const input of inputs) {
      expect(input).toHaveValue("DJI Matrice 300");
    }

    await user.clear(inputs[0] as HTMLElement);
    await user.type(inputs[0] as HTMLElement, "DJI Matrice 350");

    const synced = screen.getAllByLabelText("欄位值：受測設備型號");
    for (const input of synced) {
      expect(input).toHaveValue("DJI Matrice 350");
    }
    expect(api.putBodies).toHaveLength(0);

    await user.tab();
    await waitFor(() => expect(api.putBodies).toHaveLength(1));
    expect(api.putBodies[0]?.["common_field_values"]).toEqual({ "field-1": "DJI Matrice 350" });
    expect(api.putBodies[0]?.["expected_revision"]).toBe(0);
    expect(await screen.findByText("已儲存")).toBeInTheDocument();
  });

  it("情境專用欄位只在所屬情境內同步且不影響同名的其他情境欄位", async () => {
    const api = mockInspectionApi();
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const inputs = await screen.findAllByLabelText("欄位值：介面名稱");
    expect(inputs).toHaveLength(2);
    expect(inputs[0]).toHaveValue("USB-A");
    expect(inputs[1]).toHaveValue("microSD");

    await user.clear(inputs[0] as HTMLElement);
    await user.type(inputs[0] as HTMLElement, "USB 3.2");

    const after = screen.getAllByLabelText("欄位值：介面名稱");
    expect(after[0]).toHaveValue("USB 3.2");
    expect(after[1]).toHaveValue("microSD");

    await user.tab();
    await waitFor(() => expect(api.putBodies).toHaveLength(1));
    const scenarios = api.putBodies[0]?.["scenarios"] as InspectionScenario[];
    expect(scenarios[0]?.["field_values"]).toEqual({ "sf-1": "USB 3.2" });
    expect(scenarios[1]?.["field_values"]).toEqual({ "sf-2": "microSD" });
    expect(await screen.findByText("已儲存")).toBeInTheDocument();
  });

  it("保存失敗時所有引用位置顯示一致的未儲存值", async () => {
    mockInspectionApi({
      onPut: () =>
        errorResponse(500, {
          code: "inspection_work_write_failed",
          message_key: "errors.inspectionWork.writeFailed",
          field_path: null,
          params: {},
          issues: [],
        }),
    });
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const inputs = await screen.findAllByLabelText("欄位值：受測設備型號");
    await user.clear(inputs[0] as HTMLElement);
    await user.type(inputs[0] as HTMLElement, "未儲存值");
    await user.tab();

    await waitFor(() => expect(screen.getByText("儲存失敗")).toBeInTheDocument());
    const shown = screen.getAllByLabelText("欄位值：受測設備型號");
    for (const input of shown) {
      expect(input).toHaveValue("未儲存值");
    }
  });
});
