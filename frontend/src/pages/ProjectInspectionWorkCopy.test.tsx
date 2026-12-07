import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import "../i18n";
import { ProjectInspectionWorkTab } from "./ProjectInspectionWorkTab";

function jsonResponse(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body } as Response;
}

function errorResponse(status: number, body: unknown): Response {
  return { ok: false, status, json: async () => body } as Response;
}

function workSummary(
  target: string,
  workId: string,
  status: string,
  isActive: boolean,
  revision = 0,
) {
  return { target, work_id: workId, status, revision, is_active: isActive };
}

type WorkSummaries = ReturnType<typeof workSummary>[];

function workspaceBody(works: WorkSummaries, mode: string) {
  return {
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
            works: [workSummary("UAV", "work-1", "not_started", true)],
          },
          {
            test_item_id: "6.1.2",
            name: "地面站盤查",
            targets: ["UAV", "GCS"],
            mode,
            works,
          },
        ],
      },
    ],
  };
}

function separateWorkspace() {
  return workspaceBody(
    [
      workSummary("UAV", "work-2", "not_started", true),
      workSummary("GCS", "work-3", "not_started", true),
      workSummary("UAV_GCS", "work-4", "not_started", false),
    ],
    "separate",
  );
}

function jointWorkspace() {
  return workspaceBody(
    [
      workSummary("UAV", "work-2", "not_started", false),
      workSummary("GCS", "work-3", "not_started", false),
      workSummary("UAV_GCS", "work-4", "not_started", true),
    ],
    "joint",
  );
}

function workBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    project_id: "project-1",
    chapter_id: "6",
    test_item_id: "6.1.2",
    target: "UAV",
    work_id: "work-2",
    status: "not_started",
    revision: 0,
    note: "",
    period: null,
    effective_period: null,
    common_steps: [],
    scenarios: [],
    tools_state: "unconfirmed",
    tool_ids: [],
    common_field_values: {},
    figure_numbers: {},
    criteria: ["條件"],
    criteria_logic: "AND",
    condition_values: {},
    not_applicable: false,
    working_result: "fail",
    ...overrides,
  };
}

function impactBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    source_target: "UAV_GCS",
    destination_target: "UAV",
    destination_status: "in_progress",
    common_step_count: 1,
    scenario_count: 1,
    node_count: 4,
    connection_count: 2,
    field_value_count: 2,
    tool_count: 1,
    tools_state: "using",
    answer_count: 1,
    result_count: 1,
    condition_count: 1,
    figure_usage_count: 1,
    empty: false,
    ...overrides,
  };
}

type MockOptions = {
  workspace?: unknown;
  impact?: unknown;
  copyError?: { status: number; body: unknown };
  /** Keep the work PUT in flight so a dirty state stays observable. */
  holdWorkPut?: boolean;
};

function mockFetch(options: MockOptions = {}) {
  const impactGets: string[] = [];
  const copyCalls: Record<string, unknown>[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.includes("/api/inspection-work/workspace")) {
      return jsonResponse(options.workspace ?? separateWorkspace());
    }
    if (url.includes("/api/inspection-work/structure-copy-impact")) {
      impactGets.push(url);
      return jsonResponse(options.impact ?? impactBody());
    }
    if (url.includes("/api/inspection-work/structure-copy")) {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      copyCalls.push(body);
      if (options.copyError) {
        return errorResponse(options.copyError.status, options.copyError.body);
      }
      return jsonResponse(workBody({ revision: 1 }));
    }
    if (url.includes("/api/inspection-work/work") && init?.method === "PUT") {
      if (options.holdWorkPut) {
        return await new Promise<Response>(() => {});
      }
      return jsonResponse(workBody());
    }
    if (url.includes("/api/inspection-work/work")) {
      return jsonResponse(workBody());
    }
    throw new Error(`unexpected ${url}`);
  });
  return { impactGets, copyCalls };
}

function renderTab() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <ProjectInspectionWorkTab projectPath="C:\projects\測試專案" />
    </QueryClientProvider>,
  );
}

/** Chapters start collapsed (ticket 02); expand chapter 6 to reach the test items. */
async function openDualItem(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await user.click(await screen.findByRole("button", { name: "6 無人機系統" }));
  await user.click(await screen.findByRole("button", { name: /地面站盤查/ }));
}

/** 「複製流程結構」是低頻操作，收在頁首「更多」選單（票 35）。 */
async function openCopyMenu(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await user.click(await screen.findByRole("button", { name: "作業更多操作" }));
}

async function clickCopy(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await openCopyMenu(user);
  await user.click(await screen.findByRole("menuitem", { name: "複製流程結構" }));
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("流程結構複製", () => {
  it("空白目的作業直接接收共同作業的複製", async () => {
    const { impactGets, copyCalls } = mockFetch({ impact: impactBody({ empty: true }) });
    const user = userEvent.setup();
    renderTab();
    await openDualItem(user);

    await clickCopy(user);

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("來源：UAV＋GCS")).toBeInTheDocument();
    expect(within(dialog).getByText("目的作業目前為空白，可直接接收複製。")).toBeInTheDocument();
    expect(impactGets[0]).toContain("source_target=UAV_GCS");
    expect(impactGets[0]).toContain("destination_target=UAV");

    const confirm = within(dialog).getByRole("button", { name: "複製" });
    expect(confirm).toBeEnabled();
    await user.click(confirm);

    expect(copyCalls).toHaveLength(1);
    expect(copyCalls[0]).toEqual({
      path: "C:\\projects\\測試專案",
      test_item_id: "6.1.2",
      source_target: "UAV_GCS",
      destination_target: "UAV",
      overwrite: false,
    });
    expect(await screen.findByText("測項 6.1.2 地面站盤查・UAV")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("已有內容的目的作業先列出將被清除的內容並要求再次確認", async () => {
    const { copyCalls } = mockFetch();
    const user = userEvent.setup();
    renderTab();
    await openDualItem(user);

    await clickCopy(user);

    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByText(
        "目的作業已有內容，一般複製不會靜默取代。只有完全覆蓋會清除下列內容：",
      ),
    ).toBeInTheDocument();
    expect(within(dialog).getByText("共用步驟 1")).toBeInTheDocument();
    expect(within(dialog).getByText("情境 1")).toBeInTheDocument();
    expect(within(dialog).getByText("節點 4")).toBeInTheDocument();
    expect(within(dialog).getByText("欄位值 2")).toBeInTheDocument();
    expect(within(dialog).getByText("判斷答案 1")).toBeInTheDocument();
    expect(within(dialog).getByText("素材使用關聯 1")).toBeInTheDocument();
    expect(within(dialog).getByText("完成狀態：進行中")).toBeInTheDocument();
    expect(
      within(dialog).getByText(
        "目的素材區的照片與 Raw data 原檔會完整保留並改為未使用，不會被刪除或移入回收區。",
      ),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText("目的作業的作業備註與期間覆寫會保留，不會被清除。"),
    ).toBeInTheDocument();

    const confirm = within(dialog).getByRole("button", { name: "完全覆蓋並複製" });
    expect(confirm).toBeDisabled();

    await user.click(within(dialog).getByRole("checkbox", { name: "我已了解完全覆蓋的影響" }));
    expect(confirm).toBeEnabled();
    await user.click(confirm);

    expect(copyCalls).toHaveLength(1);
    expect(copyCalls[0]).toMatchObject({
      source_target: "UAV_GCS",
      destination_target: "UAV",
      overwrite: true,
    });
    expect(await screen.findByText("測項 6.1.2 地面站盤查・UAV")).toBeInTheDocument();
  });

  it("複製到共同作業時必須明確選擇 UAV 或 GCS 其中一份作為來源", async () => {
    const { impactGets, copyCalls } = mockFetch({
      workspace: jointWorkspace(),
      impact: impactBody({ source_target: "UAV", empty: true }),
    });
    const user = userEvent.setup();
    renderTab();
    await openDualItem(user);

    await clickCopy(user);

    const dialog = await screen.findByRole("dialog");
    const confirm = within(dialog).getByRole("button", { name: "複製" });
    expect(within(dialog).getByText("請先選擇一份複製來源")).toBeInTheDocument();
    expect(confirm).toBeDisabled();
    expect(impactGets).toHaveLength(0);

    await user.click(within(dialog).getByText("UAV"));

    expect(within(dialog).getByRole("radio", { name: "UAV" })).toBeChecked();
    expect(impactGets[0]).toContain("source_target=UAV");
    expect(impactGets[0]).toContain("destination_target=UAV_GCS");
    expect(
      await within(dialog).findByText("目的作業目前為空白，可直接接收複製。"),
    ).toBeInTheDocument();

    await user.click(confirm);
    expect(copyCalls).toHaveLength(1);
    expect(copyCalls[0]).toMatchObject({
      source_target: "UAV",
      destination_target: "UAV_GCS",
      overwrite: false,
    });
  });

  it("作業有未儲存變更時停用複製並提示先儲存", async () => {
    mockFetch({ holdWorkPut: true });
    const user = userEvent.setup();
    renderTab();
    await openDualItem(user);

    await screen.findByRole("button", { name: "作業更多操作" });
    // 備註收在右欄的其他頁籤。
    await user.click(await screen.findByRole("tab", { name: "其他" }));
    await user.type(screen.getByPlaceholderText("輸入本作業的備註"), "尚未儲存的備註");
    // 備註是本地草稿，失焦才提交並排程保存，保存完成前複製保持停用。
    await user.tab();

    expect(
      screen.getByText("本作業有未儲存變更，請先完成儲存再複製流程結構。"),
    ).toBeInTheDocument();
    await openCopyMenu(user);
    await expect(screen.getByRole("menuitem", { name: "複製流程結構" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });

  it("複製失敗時錯誤顯示在確認視窗內", async () => {
    const { copyCalls } = mockFetch({
      copyError: {
        status: 409,
        body: {
          code: "inspection_copy_target_occupied",
          message_key: "errors.inspectionWork.copyTargetOccupied",
          field_path: "overwrite",
          params: {},
          issues: [],
        },
      },
    });
    const user = userEvent.setup();
    renderTab();
    await openDualItem(user);

    await clickCopy(user);
    const dialog = await screen.findByRole("dialog");
    // The destination fills in between opening the dialog and confirming.
    await user.click(within(dialog).getByRole("checkbox", { name: "我已了解完全覆蓋的影響" }));
    await user.click(within(dialog).getByRole("button", { name: "完全覆蓋並複製" }));

    expect(copyCalls).toHaveLength(1);
    expect(
      await within(dialog).findByText("目的作業已有內容，請改以完全覆蓋並再次確認後複製"),
    ).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});
