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

type TestItemFixture = {
  test_item_id: string;
  name: string;
  targets: string[];
  mode: string | null;
  works: {
    target: string;
    work_id: string;
    status: string;
    revision: number;
    is_active: boolean;
  }[];
};

function singleItem(): TestItemFixture {
  return {
    test_item_id: "6.1.1",
    name: "機體盤查",
    targets: ["UAV"],
    mode: null,
    works: [workSummary("UAV", "work-1", "not_started", true)],
  };
}

function separateItem(): TestItemFixture {
  return {
    test_item_id: "6.1.2",
    name: "地面站盤查",
    targets: ["UAV", "GCS"],
    mode: "separate",
    works: [
      workSummary("UAV", "work-2", "completed", true, 5),
      workSummary("GCS", "work-3", "in_progress", true, 2),
    ],
  };
}

function jointItem(): TestItemFixture {
  return {
    test_item_id: "6.1.2",
    name: "地面站盤查",
    targets: ["UAV", "GCS"],
    mode: "joint",
    works: [
      workSummary("UAV", "work-2", "completed", false, 5),
      workSummary("GCS", "work-3", "in_progress", false, 2),
      workSummary("UAV_GCS", "work-4", "not_started", true),
    ],
  };
}

function workspaceBodyWith(dualItem: TestItemFixture) {
  return {
    project_id: "project-1",
    standard_version_id: "standard-1",
    chapter_ids: ["6"],
    chapters: [
      {
        chapter_id: "6",
        name: "無人機系統",
        test_items: [singleItem(), dualItem],
      },
    ],
  };
}

function workspaceBody() {
  return workspaceBodyWith(separateItem());
}

function jointWorkspaceBody() {
  return workspaceBodyWith(jointItem());
}

function workBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    project_id: "project-1",
    chapter_id: "6",
    test_item_id: "6.1.2",
    target: "UAV_GCS",
    work_id: "work-4",
    status: "not_started",
    revision: 0,
    note: "",
    ...overrides,
  };
}

type MockOptions = {
  modeResponse?: unknown;
  modeError?: { status: number; body: unknown };
  workspace?: unknown;
};

function mockFetch(options: MockOptions = {}) {
  const modeCalls: Record<string, unknown>[] = [];
  const workGets: string[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.includes("/api/inspection-work/workspace")) {
      return jsonResponse(options.workspace ?? workspaceBody());
    }
    if (url.includes("/api/inspection-work/mode")) {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      modeCalls.push(body);
      if (options.modeError) {
        return errorResponse(options.modeError.status, options.modeError.body);
      }
      return jsonResponse(options.modeResponse ?? jointItem());
    }
    if (url.includes("/api/inspection-work/work") && init?.method === "PUT") {
      return jsonResponse(workBody({ note: "x", revision: 1 }));
    }
    if (url.includes("/api/inspection-work/work")) {
      workGets.push(url);
      return jsonResponse(workBody());
    }
    throw new Error(`unexpected ${url}`);
  });
  return { modeCalls, workGets };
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
async function expandChapterSix(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await user.click(await screen.findByRole("button", { name: "6 無人機系統" }));
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("檢測方式二態滑桿", () => {
  it("雙對象測項顯示完整名稱的兩端，單一對象測項不顯示滑桿", async () => {
    mockFetch();
    const user = userEvent.setup();
    renderTab();
    await expandChapterSix(user);

    await user.click(await screen.findByRole("button", { name: /機體盤查/ }));
    expect(screen.queryByRole("radiogroup", { name: "檢測方式" })).not.toBeInTheDocument();
    expect(screen.queryByRole("radio", { name: "UAV 與 GCS 分開檢測" })).not.toBeInTheDocument();
    expect(screen.queryByRole("radio", { name: "UAV＋GCS 共同檢測" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /地面站盤查/ }));
    // 二態滑桿：兩端是滑桿內的完整方式名稱，不是開關語意。
    const slider = screen.getByRole("radiogroup", { name: "檢測方式" });
    expect(within(slider).getByRole("radio", { name: "UAV 與 GCS 分開檢測" })).toBeInTheDocument();
    expect(within(slider).getByRole("radio", { name: "UAV＋GCS 共同檢測" })).toBeInTheDocument();
    expect(within(slider).getByRole("radio", { name: "UAV 與 GCS 分開檢測" })).toBeChecked();
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
    // 控件本身不再是 AntD Segmented（偏離 14）。
    expect(document.querySelector(".ant-segmented")).toBeNull();
  });

  it("切換前列出將停用及將啟用的作業，確認後送出切換命令", async () => {
    const { modeCalls } = mockFetch();
    const user = userEvent.setup();
    renderTab();
    await expandChapterSix(user);

    await user.click(await screen.findByRole("button", { name: /地面站盤查/ }));
    await user.click(screen.getByText("UAV＋GCS 共同檢測"));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("將停用的作業")).toBeInTheDocument();
    expect(within(dialog).getByText("UAV 已完成")).toBeInTheDocument();
    expect(within(dialog).getByText("GCS 進行中")).toBeInTheDocument();
    expect(within(dialog).getByText("將啟用的作業")).toBeInTheDocument();
    expect(within(dialog).getByText("UAV＋GCS 將建立空白作業")).toBeInTheDocument();

    // A completed work is involved, so a second confirmation is required first.
    const confirm = within(dialog).getByRole("button", { name: "確認切換" });
    expect(confirm).toBeDisabled();

    await user.click(within(dialog).getByRole("checkbox", { name: "我已了解切換的影響" }));
    expect(confirm).toBeEnabled();

    await user.click(confirm);
    expect(modeCalls).toHaveLength(1);
    expect(modeCalls[0]).toEqual({
      path: "C:\\projects\\測試專案",
      test_item_id: "6.1.2",
      mode: "joint",
    });

    expect(await screen.findByText("測項 6.1.2 地面站盤查・UAV＋GCS")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "UAV＋GCS 共同檢測" })).toBeChecked();
  });

  it("共同方式直接顯示 UAV＋GCS 作業且不顯示對象切換", async () => {
    const { workGets } = mockFetch({ workspace: jointWorkspaceBody() });
    const user = userEvent.setup();
    renderTab();
    await expandChapterSix(user);

    await user.click(await screen.findByRole("button", { name: /地面站盤查/ }));

    expect(await screen.findByText("測項 6.1.2 地面站盤查・UAV＋GCS")).toBeInTheDocument();
    expect(workGets.some((url) => url.includes("target=UAV_GCS"))).toBe(true);
    expect(screen.queryByRole("radio", { name: "GCS" })).not.toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "UAV＋GCS 共同檢測" })).toBeChecked();
  });

  it("分開方式進入測項預設顯示 UAV", async () => {
    const { workGets } = mockFetch();
    const user = userEvent.setup();
    renderTab();
    await expandChapterSix(user);

    await user.click(await screen.findByRole("button", { name: /地面站盤查/ }));

    expect(await screen.findByText("測項 6.1.2 地面站盤查・UAV")).toBeInTheDocument();
    expect(workGets.some((url) => url.includes("target=UAV"))).toBe(true);
  });

  it("切回分開方式時顯示保留作業的原狀態並直接可確認", async () => {
    const workspace = workspaceBodyWith({
      ...jointItem(),
      works: [
        workSummary("UAV", "work-2", "in_progress", false, 3),
        workSummary("GCS", "work-3", "not_started", false, 0),
        workSummary("UAV_GCS", "work-4", "in_progress", true, 1),
      ],
    });
    const { modeCalls } = mockFetch({ workspace, modeResponse: separateItem() });
    const user = userEvent.setup();
    renderTab();
    await expandChapterSix(user);

    await user.click(await screen.findByRole("button", { name: /地面站盤查/ }));
    await user.click(screen.getByText("UAV 與 GCS 分開檢測"));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("UAV＋GCS 進行中")).toBeInTheDocument();
    expect(within(dialog).getByText("UAV 進行中")).toBeInTheDocument();
    expect(within(dialog).getByText("GCS 未開始")).toBeInTheDocument();
    // No completed work involved, so no second confirmation is required.
    expect(within(dialog).getByRole("button", { name: "確認切換" })).toBeEnabled();

    await user.click(within(dialog).getByRole("button", { name: "確認切換" }));
    expect(modeCalls).toHaveLength(1);
    expect(modeCalls[0]).toMatchObject({ test_item_id: "6.1.2", mode: "separate" });
    expect(await screen.findByText("測項 6.1.2 地面站盤查・UAV")).toBeInTheDocument();
  });

  it("切換失敗時錯誤顯示在確認視窗內且保留原方式", async () => {
    mockFetch({
      modeError: {
        status: 422,
        body: {
          code: "inspection_mode_not_applicable",
          message_key: "errors.inspectionWork.modeNotApplicable",
          field_path: "mode",
          params: {},
          issues: [],
        },
      },
    });
    const user = userEvent.setup();
    renderTab();
    await expandChapterSix(user);

    await user.click(await screen.findByRole("button", { name: /地面站盤查/ }));
    await user.click(screen.getByText("UAV＋GCS 共同檢測"));

    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("checkbox", { name: "我已了解切換的影響" }));
    await user.click(within(dialog).getByRole("button", { name: "確認切換" }));

    expect(
      await within(dialog).findByText("此測項只適用單一檢測對象，無法切換檢測方式"),
    ).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "UAV 與 GCS 分開檢測" })).toBeChecked();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});
