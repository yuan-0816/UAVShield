import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
        excluded: false,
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
        excluded: false,
        fields: { "sf-2": { field_id: "sf-2", name: "介面名稱" } },
        field_values: { "sf-2": "microSD" },
        nodes: [
          {
            node_id: "entry-2",
            kind: "operation",
            text: `記錄 ${token("field-1")} 與 ${token("sf-2")}`,
          },
        ],
        connections: [],
      },
    ],
    common_field_values: { "field-1": "DJI Matrice 300" },
  };
}

type MockOptions = {
  onPut?: (body: Record<string, unknown>, server: ServerWork) => Response | null;
};

function invalidResponse(fieldPath: string, messageKey: string): Response {
  return errorResponse(422, {
    code: "inspection_work_invalid",
    message_key: "errors.inspectionWork.invalid",
    field_path: fieldPath,
    params: {},
    issues: [{ field_path: fieldPath, message_key: messageKey, params: {} }],
  });
}

function mockInspectionApi(options: MockOptions = {}) {
  const server = initialServerWork();
  const putBodies: Record<string, unknown>[] = [];
  const posts: { path: string; body: Record<string, unknown> }[] = [];
  const commonFields: FieldRecord[] = [
    { field_id: "field-1", name: "受測設備型號", value: "", references: [] },
    { field_id: "field-2", name: "序號", value: "", references: [] },
  ];
  let scenarioFieldCounter = 0;

  function fieldsResponse(): unknown {
    return {
      project_id: "project-1",
      test_item_id: "6.1.1",
      target: "UAV",
      revision: server.revision,
      common_fields: commonFields.map((record) => ({
        ...record,
        value: server.common_field_values[record.field_id] ?? "",
        references: fieldReferences(record.field_id),
      })),
      scenario_fields: server.scenarios.map((scenario) => ({
        scenario_id: scenario.scenario_id,
        scenario_name: scenario.name,
        fields: Object.entries(scenario.fields ?? {}).map(([fieldId, definition]) => ({
          field_id: fieldId,
          name: definition.name,
          value: scenario.field_values?.[fieldId] ?? "",
          references: fieldReferences(fieldId),
        })),
      })),
    };
  }

  function tokensIn(text: string): string[] {
    const pattern = new RegExp(
      `${FIELD_TOKEN_START}f:([^${FIELD_TOKEN_START}${FIELD_TOKEN_END}]+)${FIELD_TOKEN_END}`,
      "g",
    );
    const found: string[] = [];
    let match = pattern.exec(text);
    while (match !== null) {
      found.push(match[1] ?? "");
      match = pattern.exec(text);
    }
    return found;
  }

  function fieldReferences(fieldId: string): unknown[] {
    const references: unknown[] = [];
    server.common_steps.forEach((step, index) => {
      if (tokensIn(step.text).includes(fieldId)) {
        references.push({
          work_target: "UAV",
          scenario_id: null,
          scenario_name: "",
          node_id: step.node_id,
          node_kind: "common_step",
          node_index: index,
        });
      }
    });
    server.scenarios.forEach((scenario) => {
      (scenario.nodes ?? []).forEach((node, index) => {
        if (tokensIn(node.text).includes(fieldId)) {
          references.push({
            work_target: "UAV",
            scenario_id: scenario.scenario_id,
            scenario_name: scenario.name,
            node_id: node.node_id,
            node_kind: node.kind === "result" ? "result" : "operation",
            node_index: index,
          });
        }
      });
    });
    return references;
  }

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
      return jsonResponse(fieldsResponse());
    }
    if (method === "POST") {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      posts.push({ path: url, body });
      if (url.endsWith("/inspection-work/field")) {
        const name = String(body["name"] ?? "").trim();
        if (name === "") {
          return invalidResponse("name", "errors.inspectionWork.fieldNameRequired");
        }
        if (commonFields.some((record) => record.name.toLowerCase() === name.toLowerCase())) {
          return invalidResponse("name", "errors.inspectionWork.duplicateFieldName");
        }
        const fieldId = `field-${commonFields.length + 1}`;
        commonFields.push({ field_id: fieldId, name, value: "", references: [] });
        return jsonResponse(fieldsResponse());
      }
      if (url.endsWith("/inspection-work/scenario-field")) {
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
        const scenario = server.scenarios.find(
          (entry) => entry.scenario_id === String(body["scenario_id"]),
        );
        if (scenario === undefined) {
          return errorResponse(404, {
            code: "inspection_work_not_found",
            message_key: "errors.inspectionWork.notFound",
            field_path: null,
            params: {},
            issues: [],
          });
        }
        const name = String(body["name"] ?? "").trim();
        if (name === "") {
          return invalidResponse("name", "errors.inspectionWork.fieldNameRequired");
        }
        const existing = Object.values(scenario.fields ?? {});
        if (existing.some((definition) => definition.name.toLowerCase() === name.toLowerCase())) {
          return invalidResponse("name", "errors.inspectionWork.duplicateFieldName");
        }
        scenarioFieldCounter += 1;
        const fieldId = `sf-new-${scenarioFieldCounter}`;
        scenario.fields = { ...(scenario.fields ?? {}), [fieldId]: { field_id: fieldId, name } };
        server.revision += 1;
        return jsonResponse({ ...server });
      }
      server.revision += 1;
      if (url.includes("/inspection-work/scenario-step")) {
        const scenarioId = String(body["scenario_id"]);
        server.scenarios = server.scenarios.map((entry) =>
          entry.scenario_id === scenarioId
            ? {
                ...entry,
                nodes: [
                  ...(entry.nodes ?? []),
                  { node_id: `node-${server.revision}`, kind: "operation", text: "" },
                ],
              }
            : entry,
        );
      } else if (url.includes("/inspection-work/common-step")) {
        server.common_steps = [
          ...server.common_steps,
          { node_id: `step-${server.revision}`, kind: "operation", text: "" },
        ];
      } else if (url.includes("/inspection-work/scenario-node")) {
        // Node creation is not exercised in this file; keep the revision bump only.
      } else if (url.includes("/inspection-work/scenario-connection")) {
        // Connection commands are not exercised in this file.
      } else if (url.includes("/inspection-work/scenario")) {
        server.scenarios = [
          ...server.scenarios,
          {
            scenario_id: `scenario-${server.revision}`,
            name: "",
            excluded: false,
            fields: {},
            field_values: {},
            nodes: [],
            connections: [],
          },
        ];
      }
      return jsonResponse({ ...server });
    }
    if (method === "PATCH" || method === "DELETE") {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      posts.push({ path: url, body });
      const notFound = errorResponse(404, {
        code: "inspection_field_not_found",
        message_key: "errors.inspectionWork.fieldNotFound",
        field_path: null,
        params: {},
        issues: [],
      });
      if (url.endsWith("/inspection-work/field")) {
        const fieldId = String(body["field_id"]);
        const index = commonFields.findIndex((record) => record.field_id === fieldId);
        if (index < 0) {
          return notFound;
        }
        if (method === "PATCH") {
          const name = String(body["name"] ?? "").trim();
          if (name === "") {
            return invalidResponse("name", "errors.inspectionWork.fieldNameRequired");
          }
          if (
            commonFields.some(
              (record, position) =>
                position !== index && record.name.toLowerCase() === name.toLowerCase(),
            )
          ) {
            return invalidResponse("name", "errors.inspectionWork.duplicateFieldName");
          }
          commonFields[index] = { ...(commonFields[index] as FieldRecord), name };
          return jsonResponse(fieldsResponse());
        }
        if (fieldReferences(fieldId).length > 0) {
          return errorResponse(409, {
            code: "inspection_field_in_use",
            message_key: "errors.inspectionWork.fieldInUse",
            field_path: "field_id",
            params: {},
            issues: [
              {
                field_path: "field_id",
                message_key: "errors.inspectionWork.fieldInUseLocation",
                params: { location: "UAV / 共用步驟 1" },
              },
            ],
          });
        }
        if ((server.common_field_values[fieldId] ?? "") !== "" && body["confirm"] !== true) {
          return errorResponse(422, {
            code: "inspection_field_confirm_required",
            message_key: "errors.inspectionWork.fieldConfirmRequired",
            field_path: "confirm",
            params: {},
            issues: [],
          });
        }
        commonFields.splice(index, 1);
        delete server.common_field_values[fieldId];
        return jsonResponse(fieldsResponse());
      }
      if (url.endsWith("/inspection-work/scenario-field")) {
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
        const scenario = server.scenarios.find(
          (entry) => entry.scenario_id === String(body["scenario_id"]),
        );
        const fieldId = String(body["field_id"]);
        if (scenario === undefined || (scenario.fields ?? {})[fieldId] === undefined) {
          return notFound;
        }
        if (method === "PATCH") {
          const name = String(body["name"] ?? "").trim();
          if (name === "") {
            return invalidResponse("name", "errors.inspectionWork.fieldNameRequired");
          }
          if (
            Object.entries(scenario.fields ?? {}).some(
              ([id, definition]) =>
                id !== fieldId && definition.name.toLowerCase() === name.toLowerCase(),
            )
          ) {
            return invalidResponse("name", "errors.inspectionWork.duplicateFieldName");
          }
          scenario.fields = {
            ...(scenario.fields ?? {}),
            [fieldId]: { field_id: fieldId, name },
          };
          server.revision += 1;
          return jsonResponse({ ...server });
        }
        if (fieldReferences(fieldId).length > 0) {
          return errorResponse(409, {
            code: "inspection_field_in_use",
            message_key: "errors.inspectionWork.fieldInUse",
            field_path: "field_id",
            params: {},
            issues: [
              {
                field_path: "field_id",
                message_key: "errors.inspectionWork.fieldInUseLocation",
                params: { location: "UAV / USB-A / 操作節點 1" },
              },
            ],
          });
        }
        if ((scenario.field_values?.[fieldId] ?? "") !== "" && body["confirm"] !== true) {
          return errorResponse(422, {
            code: "inspection_field_confirm_required",
            message_key: "errors.inspectionWork.fieldConfirmRequired",
            field_path: "confirm",
            params: {},
            issues: [],
          });
        }
        const rest = { ...(scenario.fields ?? {}) };
        delete rest[fieldId];
        scenario.fields = rest;
        const restValues = { ...(scenario.field_values ?? {}) };
        delete restValues[fieldId];
        scenario.field_values = restValues;
        server.revision += 1;
        return jsonResponse({ ...server });
      }
      throw new Error(`unexpected ${url}`);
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

  return { server, putBodies, posts };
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

/** 「管理欄位」是低頻操作，收在頁首「更多」選單（票 35）。 */
async function openFieldsPanel(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: "作業更多操作" }));
  await user.click(await screen.findByRole("menuitem", { name: "管理欄位" }));
}

/** Let queued timers and microtasks run so "nothing happened" is meaningful. */
async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("欄位值同步與自動儲存", () => {
  it("共用欄位在任一引用位置修改並失焦後，同一作用範圍同步並保存", async () => {
    const api = mockInspectionApi();
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const atoms = await screen.findAllByRole("button", { name: /欄位引用：受測設備型號/ });
    expect(atoms).toHaveLength(4);
    for (const atom of atoms) {
      expect(atom).toHaveTextContent("DJI Matrice 300");
    }

    await user.click(atoms[0] as HTMLElement);
    const input = screen.getByLabelText("欄位值：受測設備型號");
    await user.clear(input);
    await user.type(input, "DJI Matrice 350");

    // 句子立即更新：同一欄位的所有引用一起顯示新值；失焦才提交保存。
    const during = screen.getAllByRole("button", { name: /欄位引用：受測設備型號/ });
    for (const atom of during) {
      expect(atom).toHaveTextContent("DJI Matrice 350");
    }
    expect(api.putBodies).toHaveLength(0);

    await user.tab();
    await waitFor(() => expect(api.putBodies).toHaveLength(1));
    const synced = screen.getAllByRole("button", { name: /欄位引用：受測設備型號/ });
    for (const atom of synced) {
      expect(atom).toHaveTextContent("DJI Matrice 350");
    }
    expect(api.putBodies[0]?.["common_field_values"]).toEqual({ "field-1": "DJI Matrice 350" });
    expect(api.putBodies[0]?.["expected_revision"]).toBe(0);
    expect(await screen.findByText("已儲存")).toBeInTheDocument();
  });

  it("欄位值注音組字期間失焦不觸發儲存，組字結束後才保存", async () => {
    const api = mockInspectionApi();
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const atoms = await screen.findAllByRole("button", { name: /欄位引用：受測設備型號/ });
    await user.click(atoms[1] as HTMLElement);
    const editing = screen.getByLabelText("欄位值：受測設備型號") as HTMLInputElement;
    editing.focus();
    fireEvent.compositionStart(editing);
    fireEvent.change(editing, { target: { value: "中" } });
    fireEvent.blur(editing);

    await settle();
    expect(api.putBodies).toHaveLength(0);
    expect(editing).toHaveValue("中");

    fireEvent.compositionEnd(editing);
    await waitFor(() => expect(api.putBodies).toHaveLength(1));
    expect(api.putBodies[0]?.["common_field_values"]).toEqual({ "field-1": "中" });
    expect(await screen.findByText("已儲存")).toBeInTheDocument();
  });

  it("情境專用欄位只在所屬情境內同步且不影響同名的其他情境欄位", async () => {
    const api = mockInspectionApi();
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const atoms = await screen.findAllByRole("button", { name: /欄位引用：介面名稱/ });
    expect(atoms).toHaveLength(2);
    expect(atoms[0]).toHaveTextContent("USB-A");
    expect(atoms[1]).toHaveTextContent("microSD");

    await user.click(atoms[0] as HTMLElement);
    const input = screen.getByLabelText("欄位值：介面名稱");
    await user.clear(input);
    await user.type(input, "USB 3.2");

    const after = screen.getAllByRole("button", { name: /欄位引用：介面名稱/ });
    expect(after[0]).toHaveTextContent("USB 3.2");
    expect(after[1]).toHaveTextContent("microSD");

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

    const atoms = await screen.findAllByRole("button", { name: /欄位引用：受測設備型號/ });
    await user.click(atoms[0] as HTMLElement);
    const input = screen.getByLabelText("欄位值：受測設備型號");
    await user.clear(input);
    await user.type(input, "未儲存值");
    await user.tab();

    await waitFor(() => expect(screen.getByText("儲存失敗")).toBeInTheDocument());
    const shown = screen.getAllByRole("button", { name: /欄位引用：受測設備型號/ });
    for (const atom of shown) {
      expect(atom).toHaveTextContent("未儲存值");
    }
  });
});

function nodeOf(nodeId: string): HTMLElement {
  const node = document.querySelector(`.react-flow__node[data-id="${nodeId}"]`);
  if (!(node instanceof HTMLElement)) {
    throw new Error(`node ${nodeId} not found`);
  }
  return node;
}

describe("插入欄位與就地新增", () => {
  it("從游標位置插入既有欄位引用並立即保存", async () => {
    const api = mockInspectionApi();
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const stepNode = await waitFor(() => nodeOf("step-1"));
    const editor = within(stepNode).getByRole("textbox", { name: "操作內容" });
    editor.focus();

    await user.click(within(stepNode).getByRole("button", { name: "插入欄位" }));
    await user.click(await screen.findByRole("menuitem", { name: "序號" }));

    await waitFor(() => expect(api.putBodies).toHaveLength(1));
    const steps = api.putBodies[0]?.["common_steps"] as InspectionCanvasNode[];
    expect(steps[0]?.text).toBe(`${token("field-2")}查驗 ${token("field-1")}`);
    expect(await screen.findByText("已儲存")).toBeInTheDocument();
    expect(within(stepNode).getAllByRole("button", { name: /欄位引用：序號/ })).toHaveLength(1);
  });

  it("在節點文字輸入 / 開啟選單，選取後移除 / 並在該位置插入引用", async () => {
    const api = mockInspectionApi();
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const stepNode = await waitFor(() => nodeOf("step-1"));
    const editor = within(stepNode).getByRole("textbox", { name: "操作內容" });
    editor.focus();
    await user.clear(editor);
    await user.type(editor, "查驗 /");

    const menu = await screen.findByRole("menu", { name: "插入欄位或圖號" });
    await user.click(within(menu).getByRole("menuitem", { name: "序號" }));

    await waitFor(() => expect(api.putBodies.length).toBeGreaterThan(0));
    const steps = api.putBodies[api.putBodies.length - 1]?.[
      "common_steps"
    ] as InspectionCanvasNode[];
    expect(steps[0]?.text).toBe(`查驗 ${token("field-2")}`);
    expect(within(stepNode).queryByRole("menu", { name: "插入欄位或圖號" })).toBeNull();
  });

  it("情境節點就地新增情境專用欄位，空白名稱顯示錯誤後成功建立並插入", async () => {
    const api = mockInspectionApi();
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const entryNode = await waitFor(() => nodeOf("entry-1"));
    const editor = within(entryNode).getByRole("textbox", { name: "操作內容" });
    editor.focus();

    await user.click(within(entryNode).getByRole("button", { name: "插入欄位" }));
    await user.click(await screen.findByRole("menuitem", { name: "新增情境專用欄位" }));

    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("欄位名稱"), "   ");
    await user.click(within(dialog).getByRole("button", { name: "建立" }));

    const alert = await within(dialog).findByRole("alert");
    expect(alert).toHaveTextContent("請填寫欄位名稱");
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    await user.clear(within(dialog).getByLabelText("欄位名稱"));
    await user.type(within(dialog).getByLabelText("欄位名稱"), "連接埠");
    await user.click(within(dialog).getByRole("button", { name: "建立" }));

    await waitFor(() =>
      expect(
        within(nodeOf("entry-1")).getByRole("button", { name: /欄位引用：連接埠/ }),
      ).toBeInTheDocument(),
    );
    expect(api.posts.some((post) => post.path.endsWith("/inspection-work/scenario-field"))).toBe(
      true,
    );
    await waitFor(() => expect(api.putBodies.length).toBeGreaterThan(0));
    const scenarios = api.putBodies[api.putBodies.length - 1]?.[
      "scenarios"
    ] as InspectionScenario[];
    const entry = scenarios[0]?.nodes?.find((node) => node.node_id === "entry-1");
    expect(entry?.text).toContain(token("sf-new-1"));
    const created = scenarios[0]?.fields?.["sf-new-1"];
    expect(created?.name).toBe("連接埠");
    expect(within(entryNode).getByRole("button", { name: /欄位引用：連接埠/ })).toBeInTheDocument();
  });

  it("共用步驟就地新增測項共用欄位後立即插入引用", async () => {
    const api = mockInspectionApi();
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const stepNode = await waitFor(() => nodeOf("step-1"));
    const editor = within(stepNode).getByRole("textbox", { name: "操作內容" });
    editor.focus();

    await user.click(within(stepNode).getByRole("button", { name: "插入欄位" }));
    await user.click(await screen.findByRole("menuitem", { name: "新增測項共用欄位" }));

    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("欄位名稱"), "測試環境");
    await user.click(within(dialog).getByRole("button", { name: "建立" }));

    await waitFor(() =>
      expect(
        within(nodeOf("step-1")).getByRole("button", { name: /欄位引用：測試環境/ }),
      ).toBeInTheDocument(),
    );
    expect(api.posts.some((post) => post.path.endsWith("/inspection-work/field"))).toBe(true);
    await waitFor(() => expect(api.putBodies.length).toBeGreaterThan(0));
    const steps = api.putBodies[api.putBodies.length - 1]?.[
      "common_steps"
    ] as InspectionCanvasNode[];
    expect(steps[0]?.text).toContain(token("field-3"));
    expect(
      within(stepNode).getByRole("button", { name: /欄位引用：測試環境/ }),
    ).toBeInTheDocument();
  });
});

describe("管理欄位面板", () => {
  it("管理欄位面板的欄位值注音組字期間失焦不觸發儲存", async () => {
    const api = mockInspectionApi();
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    await openFieldsPanel(user);
    const panel = await screen.findByRole("dialog", { name: "管理欄位" });
    const serialValue = within(panel).getByLabelText("欄位值：序號") as HTMLInputElement;
    serialValue.focus();
    fireEvent.compositionStart(serialValue);
    fireEvent.change(serialValue, { target: { value: "中" } });
    fireEvent.blur(serialValue);

    await settle();
    expect(api.putBodies).toHaveLength(0);
    expect(serialValue).toHaveValue("中");

    fireEvent.compositionEnd(serialValue);
    await waitFor(() => expect(api.putBodies).toHaveLength(1));
    expect(api.putBodies[0]?.["common_field_values"]).toMatchObject({
      "field-2": "中",
    });
    expect(await screen.findByText("已儲存")).toBeInTheDocument();
  });

  it("沒有專用欄位的情境仍顯示區塊，並可從該區塊建立第一個欄位", async () => {
    const api = mockInspectionApi();
    api.server.scenarios.push({
      scenario_id: "scenario-3",
      name: "空情境",
      excluded: false,
      fields: {},
      field_values: {},
      nodes: [{ node_id: "entry-3", kind: "operation", text: "" }],
      connections: [],
    });
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    await openFieldsPanel(user);
    const panel = await screen.findByRole("dialog", { name: "管理欄位" });
    const heading = within(panel).getByRole("heading", { name: "空情境 情境專用欄位" });
    const section = heading.closest("section") as HTMLElement;
    expect(within(section).getByText("尚無情境專用欄位")).toBeInTheDocument();

    await user.click(within(section).getByRole("button", { name: "新增情境專用欄位" }));
    const dialog = await screen.findByRole("dialog", { name: "新增欄位" });
    await user.type(within(dialog).getByLabelText("欄位名稱"), "第一個欄位");
    await user.click(within(dialog).getByRole("button", { name: "建立" }));

    expect(await within(section).findByLabelText("欄位值：第一個欄位")).toBeInTheDocument();
    expect(within(section).queryByText("尚無情境專用欄位")).toBeNull();
    expect(api.posts.some((post) => post.path.endsWith("/inspection-work/scenario-field"))).toBe(
      true,
    );
  });

  it("面板可建立、改名、改值並依確認規則刪除情境專用欄位", async () => {
    const api = mockInspectionApi();
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    await openFieldsPanel(user);
    const panel = await screen.findByRole("dialog", { name: "管理欄位" });
    const usbHeading = within(panel).getByRole("heading", { name: "USB-A 情境專用欄位" });
    const usbSection = usbHeading.closest("section") as HTMLElement;

    await user.click(within(usbSection).getByRole("button", { name: "新增情境專用欄位" }));
    const create = await screen.findByRole("dialog", { name: "新增欄位" });
    await user.type(within(create).getByLabelText("欄位名稱"), "連接埠");
    await user.click(within(create).getByRole("button", { name: "建立" }));
    expect(await within(usbSection).findByLabelText("欄位值：連接埠")).toBeInTheDocument();

    let newRow = within(usbSection)
      .getAllByRole("listitem")
      .find((row) => row.textContent?.includes("連接埠")) as HTMLElement;
    await user.click(within(newRow).getByRole("button", { name: "重新命名" }));
    const rename = await screen.findByRole("dialog", { name: "重新命名欄位" });
    await user.clear(within(rename).getByLabelText("欄位名稱"));
    await user.type(within(rename).getByLabelText("欄位名稱"), "連接埠名稱");
    await user.click(within(rename).getByRole("button", { name: "儲存名稱" }));
    expect(await within(usbSection).findByLabelText("欄位值：連接埠名稱")).toBeInTheDocument();

    newRow = within(usbSection)
      .getAllByRole("listitem")
      .find((row) => row.textContent?.includes("連接埠名稱")) as HTMLElement;
    await user.type(within(newRow).getByLabelText("欄位值：連接埠名稱"), "USB 3.2");
    await user.tab();
    await waitFor(() => expect(api.putBodies.length).toBeGreaterThan(0));
    const savedScenarios = api.putBodies[api.putBodies.length - 1]?.[
      "scenarios"
    ] as InspectionScenario[];
    expect(savedScenarios[0]?.["field_values"]).toEqual({ "sf-1": "USB-A", "sf-new-1": "USB 3.2" });

    const referencedRow = within(usbSection)
      .getAllByRole("listitem")
      .find((row) => row.textContent?.includes("介面名稱")) as HTMLElement;
    expect(within(referencedRow).getByRole("button", { name: "刪除" })).toBeDisabled();

    await user.click(within(newRow).getByRole("button", { name: "刪除" }));
    const confirm = await screen.findByRole("dialog", { name: "刪除欄位" });
    expect(within(confirm).getByText(/仍有欄位值，刪除後值將永久移除/)).toBeInTheDocument();
    await user.click(within(confirm).getByRole("button", { name: "刪除" }));

    await waitFor(() =>
      expect(
        within(usbSection)
          .getAllByRole("listitem")
          .some((row) => row.textContent?.includes("連接埠名稱")),
      ).toBe(false),
    );
    expect(api.posts.some((post) => post.path.endsWith("/inspection-work/scenario-field"))).toBe(
      true,
    );
  });

  it("欄位儲存失敗後，面板的建立、改名與刪除維持鎖定", async () => {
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

    await openFieldsPanel(user);
    const panel = await screen.findByRole("dialog", { name: "管理欄位" });
    const serialRow = within(panel)
      .getAllByRole("listitem")
      .find((row) => row.textContent?.includes("序號")) as HTMLElement;
    await user.type(within(serialRow).getByLabelText("欄位值：序號"), "SN-001");
    await user.tab();
    await waitFor(() => expect(screen.getByText("儲存失敗")).toBeInTheDocument());

    expect(within(panel).getByRole("button", { name: "新增測項共用欄位" })).toBeDisabled();
    for (const button of within(panel).getAllByRole("button", { name: "新增情境專用欄位" })) {
      expect(button).toBeDisabled();
    }
    for (const button of within(panel).getAllByRole("button", { name: "重新命名" })) {
      expect(button).toBeDisabled();
    }
  });

  it("列出測項共用欄位與各情境專用欄位並顯示值與引用位置", async () => {
    mockInspectionApi();
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    await openFieldsPanel(user);
    const panel = await screen.findByRole("dialog", { name: "管理欄位" });

    expect(within(panel).getByRole("heading", { name: "測項共用欄位" })).toBeInTheDocument();
    expect(within(panel).getByRole("heading", { name: "USB-A 情境專用欄位" })).toBeInTheDocument();
    expect(within(panel).getByRole("heading", { name: "SD 卡 情境專用欄位" })).toBeInTheDocument();

    expect(within(panel).getByText("已引用 4 處")).toBeInTheDocument();
    expect(within(panel).getByText("未被引用")).toBeInTheDocument();
    expect(within(panel).getAllByLabelText("欄位值：介面名稱")).toHaveLength(2);
    expect(within(panel).getByLabelText("欄位值：受測設備型號")).toHaveValue("DJI Matrice 300");
    expect(within(panel).getAllByLabelText("欄位值：介面名稱")[0]).toHaveValue("USB-A");

    expect(within(panel).getByText("UAV・共用步驟 1")).toBeInTheDocument();
    expect(within(panel).getAllByText("UAV・USB-A・操作節點 1").length).toBeGreaterThan(0);
    expect(within(panel).getByText("UAV・USB-A・結果節點 2")).toBeInTheDocument();

    const modelRow = within(panel)
      .getAllByRole("listitem")
      .find((row) => row.textContent?.includes("受測設備型號")) as HTMLElement;
    expect(within(modelRow).getByRole("button", { name: "刪除" })).toBeDisabled();
  });

  it("重新命名共用欄位後所有引用位置立即顯示新名稱且文字不變", async () => {
    const api = mockInspectionApi();
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const before = (api.server.common_steps[0]?.text ?? "").length;
    await openFieldsPanel(user);
    const panel = await screen.findByRole("dialog", { name: "管理欄位" });

    const rows = within(panel).getAllByRole("listitem");
    const commonRow = rows.find((row) => row.textContent?.includes("受測設備型號"));
    expect(commonRow).toBeDefined();
    await user.click(within(commonRow as HTMLElement).getByRole("button", { name: "重新命名" }));

    const dialog = await screen.findByRole("dialog", { name: "重新命名欄位" });
    await user.clear(within(dialog).getByLabelText("欄位名稱"));
    await user.type(within(dialog).getByLabelText("欄位名稱"), "產品型號");
    await user.click(within(dialog).getByRole("button", { name: "儲存名稱" }));

    expect(await within(panel).findByLabelText("欄位值：產品型號")).toBeInTheDocument();
    expect(
      within(nodeOf("step-1")).getByRole("button", { name: /欄位引用：產品型號/ }),
    ).toBeInTheDocument();
    expect(
      within(nodeOf("step-1")).queryByRole("button", { name: /欄位引用：受測設備型號/ }),
    ).toBeNull();
    // The stored token keeps the stable id, so the text is byte-identical.
    const stepText = api.server.common_steps[0]?.text ?? "";
    expect(stepText.length).toBe(before);
    expect(stepText).toContain(token("field-1"));
    expect(
      api.putBodies.every((body) => !String(body["common_steps"] ?? "").includes("產品型號")),
    ).toBe(true);
  });

  it("有引用的欄位禁止刪除，未被引用但有值須確認，空值直接刪除", async () => {
    const api = mockInspectionApi();
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    await openFieldsPanel(user);
    let panel = await screen.findByRole("dialog", { name: "管理欄位" });

    // 受測設備型號 still has references: the delete button stays disabled.
    const referencedRow = within(panel)
      .getAllByRole("listitem")
      .find((row) => row.textContent?.includes("受測設備型號")) as HTMLElement;
    expect(within(referencedRow).getByRole("button", { name: "刪除" })).toBeDisabled();

    // Give the unreferenced 序號 a value through the panel, then confirm deletion.
    const serialRow = within(panel)
      .getAllByRole("listitem")
      .find((row) => row.textContent?.includes("序號")) as HTMLElement;
    const serialValue = within(serialRow).getByLabelText("欄位值：序號");
    await user.type(serialValue, "SN-001");
    await user.tab();
    await waitFor(() => expect(api.putBodies.length).toBeGreaterThan(0));
    expect(api.putBodies[api.putBodies.length - 1]?.["common_field_values"]).toMatchObject({
      "field-2": "SN-001",
    });

    await user.click(within(serialRow).getByRole("button", { name: "刪除" }));
    const confirm = await screen.findByRole("dialog", { name: "刪除欄位" });
    expect(within(confirm).getByText(/仍有欄位值，刪除後值將永久移除/)).toBeInTheDocument();
    await user.click(within(confirm).getByRole("button", { name: "刪除" }));

    await waitFor(() =>
      expect(
        within(panel)
          .getAllByRole("listitem")
          .some((row) => row.textContent?.includes("序號")),
      ).toBe(false),
    );
    expect(api.posts.some((post) => post.path.endsWith("/inspection-work/field"))).toBe(true);

    // An unreferenced field without a value deletes without confirmation.
    await user.click(within(panel).getByRole("button", { name: "新增測項共用欄位" }));
    const create = await screen.findByRole("dialog", { name: "新增欄位" });
    await user.type(within(create).getByLabelText("欄位名稱"), "備用欄位");
    await user.click(within(create).getByRole("button", { name: "建立" }));
    await waitFor(() =>
      expect(
        within(panel)
          .getAllByRole("listitem")
          .some((row) => row.textContent?.includes("備用欄位")),
      ).toBe(true),
    );

    panel = await screen.findByRole("dialog", { name: "管理欄位" });
    const backupRow = within(panel)
      .getAllByRole("listitem")
      .find((row) => row.textContent?.includes("備用欄位")) as HTMLElement;
    await user.click(within(backupRow).getByRole("button", { name: "刪除" }));
    await waitFor(() =>
      expect(
        within(panel)
          .getAllByRole("listitem")
          .some((row) => row.textContent?.includes("備用欄位")),
      ).toBe(false),
    );
    expect(screen.queryByRole("dialog", { name: "刪除欄位" })).toBeNull();
  });

  it("移除最後一個引用後欄位保留並標示未被引用", async () => {
    const api = mockInspectionApi();
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const entryTwo = await waitFor(() => nodeOf("entry-2"));
    await user.click(within(entryTwo).getByRole("button", { name: /欄位引用：介面名稱/ }));
    await user.click(await screen.findByRole("button", { name: "移除引用：介面名稱" }));
    await waitFor(() => expect(api.putBodies.length).toBeGreaterThan(0));
    expect(api.putBodies[api.putBodies.length - 1]?.["scenarios"]).toBeDefined();
    const scenarios = api.putBodies[api.putBodies.length - 1]?.[
      "scenarios"
    ] as InspectionScenario[];
    expect(scenarios[1]?.nodes?.[0]?.text?.replace(/\s+/g, " ")).toBe(
      `記錄 ${token("field-1")} 與 `,
    );

    await openFieldsPanel(user);
    const panel = await screen.findByRole("dialog", { name: "管理欄位" });
    const sdRow = within(panel)
      .getAllByRole("listitem")
      .find(
        (row) => row.textContent?.includes("介面名稱") && row.textContent?.includes("未被引用"),
      ) as HTMLElement;
    expect(sdRow).toBeDefined();
    expect(within(sdRow).getByText("未被引用")).toBeInTheDocument();
  });

  it("關閉面板後回到原本的檢測位置", async () => {
    mockInspectionApi();
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const stepNode = await waitFor(() => nodeOf("step-1"));
    const textarea = within(stepNode).getByRole("textbox", { name: "操作內容" });
    textarea.focus();
    expect(document.activeElement).toBe(textarea);

    await openFieldsPanel(user);
    const panel = await screen.findByRole("dialog", { name: "管理欄位" });
    await user.click(within(panel).getByRole("button", { name: "關閉" }));

    await waitFor(() => expect(screen.queryByRole("dialog", { name: "管理欄位" })).toBeNull());
    expect(document.activeElement).toBe(textarea);
  });
});
