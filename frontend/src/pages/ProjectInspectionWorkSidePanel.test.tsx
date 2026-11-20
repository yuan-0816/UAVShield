import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import "../i18n";
import { ProjectInspectionWorkTab } from "./ProjectInspectionWorkTab";

// React Flow rendering makes these interaction tests heavier than average, and
// the shared machine load pushes the default 5s limit into flake territory.
vi.setConfig({ testTimeout: 15000 });

function jsonResponse(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body } as Response;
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
          targets: ["UAV", "GCS"],
          mode: "separate",
          works: [
            {
              target: "UAV",
              work_id: "work-uav",
              status: "not_started",
              revision: 0,
              is_active: true,
            },
            {
              target: "GCS",
              work_id: "work-gcs",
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

function workBody(
  target: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    project_id: "project-1",
    chapter_id: "6",
    test_item_id: "6.1.1",
    target,
    work_id: target === "UAV" ? "work-uav" : "work-gcs",
    status: "not_started",
    revision: 0,
    note: "",
    common_steps: [],
    scenarios: [],
    tools_state: "unconfirmed",
    tool_ids: [],
    criteria: ["條件一", "條件二"],
    criteria_logic: "AND",
    condition_values: {},
    not_applicable: false,
    working_result: "fail",
    ...overrides,
  };
}

function photoRecord(displayName: string, materialId: string): Record<string, unknown> {
  return {
    material_id: materialId,
    kind: "photo",
    serial: 1,
    display_name: displayName,
    description: "",
    original_filename: "截圖.png",
    size_bytes: 500,
    content_type: "image/png",
    presence: "normal",
    used: false,
  };
}

function requestTarget(url: string, init?: RequestInit): string {
  const method = init?.method ?? "GET";
  if (method !== "GET") {
    try {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      if (typeof body["target"] === "string") {
        return body["target"];
      }
    } catch {
      // Fall through to the query string.
    }
  }
  return new URL(url, "http://localhost").searchParams.get("target") ?? "UAV";
}

function mockSidePanelApi() {
  const servers: Record<string, Record<string, unknown>> = {
    UAV: workBody("UAV"),
    // The GCS work carries its own tool state and judgment so the switch can
    // prove the whole right column follows the selected target.
    GCS: workBody("GCS", {
      tools_state: "na",
      not_applicable: true,
      condition_values: { "0": true },
    }),
  };

  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    if (url.includes("/api/inspection-work/workspace")) {
      return jsonResponse(workspaceBody);
    }
    if (url.includes("/api/inspection-work/materials")) {
      const target = requestTarget(url, init);
      return jsonResponse({
        project_id: "project-1",
        test_item_id: "6.1.1",
        target,
        photos: [photoRecord(`照片_${target}`, `m-${target}`)],
        files: [],
      });
    }
    if (url.includes("/api/inspection-work/fields")) {
      return jsonResponse({ common_fields: [] });
    }
    if (method === "PUT") {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      const server = servers[String(body["target"])];
      if (server === undefined) {
        throw new Error(`unknown target ${String(body["target"])}`);
      }
      server["revision"] = Number(server["revision"]) + 1;
      if (typeof body["note"] === "string") {
        server["note"] = body["note"];
      }
      if (body["tools_state"] !== undefined) {
        server["tools_state"] = body["tools_state"];
      }
      if (body["not_applicable"] !== undefined) {
        server["not_applicable"] = body["not_applicable"];
      }
      if (body["condition_values"] !== undefined) {
        server["condition_values"] = body["condition_values"];
      }
      return jsonResponse({ ...server });
    }
    if (url.includes("/api/inspection-work/work")) {
      const server = servers[requestTarget(url, init)];
      if (server === undefined) {
        throw new Error(`unknown target ${requestTarget(url, init)}`);
      }
      return jsonResponse({ ...server });
    }
    throw new Error(`unexpected ${url}`);
  });

  return { servers };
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

function follows(later: Node, earlier: Node): boolean {
  return (earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("右側素材與作業面板", () => {
  it("右欄依序固定顯示流程問題、工具、判定、照片區與檔案室", async () => {
    mockSidePanelApi();
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const aside = await screen.findByRole("complementary", { name: "素材與作業面板" });
    const tools = await within(aside).findByRole("region", { name: "本作業使用工具" });
    const judgment = within(aside).getByRole("region", { name: "本作業判定" });
    const materials = within(aside).getByRole("region", { name: "素材區" });

    // 畫布主欄不再容納工具、判定、備註與期間區塊，素材區也不在畫布下方。
    const work = screen.getByRole("region", { name: "檢測對象作業" });
    expect(within(work).queryByRole("region", { name: "本作業使用工具" })).toBeNull();
    expect(within(work).queryByRole("region", { name: "本作業判定" })).toBeNull();
    expect(within(work).queryByRole("region", { name: "素材區" })).toBeNull();
    expect(within(work).queryByLabelText("作業備註")).toBeNull();
    expect(within(work).queryByRole("heading", { name: "作業期間" })).toBeNull();

    // 備註與期間跟著右欄，工具區固定展開、判定顯示規範條件核取方塊。
    expect(within(aside).getByLabelText("作業備註")).toBeInTheDocument();
    expect(within(aside).getByRole("heading", { name: "作業期間" })).toBeInTheDocument();
    expect(within(tools).getByRole("group", { name: "工具狀態" })).toBeInTheDocument();
    expect(within(tools).getByRole("radio", { name: "尚未確認" })).toBeChecked();
    expect(within(judgment).getByRole("checkbox", { name: "條件一" })).toBeInTheDocument();

    // 照片區固定在檔案室之前。
    const photos = within(materials).getByRole("heading", { name: "照片區" });
    const files = within(materials).getByRole("heading", { name: "檔案室" });
    expect(follows(files, photos)).toBe(true);

    // 流程問題清單展開後位於右欄最上方，在素材區之上。
    await user.click(await screen.findByRole("button", { name: "流程問題 0" }));
    const flow = await within(aside).findByRole("region", { name: "流程問題" });
    expect(follows(tools, flow)).toBe(true);
    expect(follows(judgment, tools)).toBe(true);
    expect(follows(materials, judgment)).toBe(true);
    expect(within(flow).getByRole("button", { name: "收合清單" })).toBeInTheDocument();
  });

  it("切換檢測對象時右欄整體切換", async () => {
    mockSidePanelApi();
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const aside = await screen.findByRole("complementary", { name: "素材與作業面板" });
    const uavTools = await within(aside).findByRole("region", { name: "本作業使用工具" });
    expect(within(uavTools).getByRole("radio", { name: "尚未確認" })).toBeChecked();
    const uavJudgment = within(aside).getByRole("region", { name: "本作業判定" });
    expect(within(uavJudgment).getByRole("checkbox", { name: "本作業不適用" })).not.toBeChecked();
    expect(await within(aside).findByText("照片_UAV")).toBeInTheDocument();

    // antd radio-button inputs are pointer-events: none; the wrapper handles the click.
    const gcsRadio = screen.getByRole("radio", { name: "GCS" });
    await user.click(gcsRadio.closest("label") ?? gcsRadio);

    await screen.findByRole("heading", { name: "測項 6.1.1・GCS" });
    const gcsTools = await within(aside).findByRole("region", { name: "本作業使用工具" });
    expect(await within(gcsTools).findByRole("radio", { name: "未使用工具（N/A）" })).toBeChecked();
    const gcsJudgment = await within(aside).findByRole("region", { name: "本作業判定" });
    expect(within(gcsJudgment).getByRole("checkbox", { name: "本作業不適用" })).toBeChecked();
    expect(within(gcsJudgment).getByRole("checkbox", { name: "條件一" })).toBeChecked();
    expect(await within(aside).findByText("照片_GCS")).toBeInTheDocument();
    await waitFor(() => expect(within(aside).queryByText("照片_UAV")).not.toBeInTheDocument());
  });
});
