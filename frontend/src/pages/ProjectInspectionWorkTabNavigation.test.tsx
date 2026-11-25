import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import "../i18n";
import { ProjectInspectionWorkTab } from "./ProjectInspectionWorkTab";

function jsonResponse(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body } as Response;
}

function workSummary(
  target: string,
  workId: string,
  status: string,
  isActive: boolean,
): Record<string, unknown> {
  return { target, work_id: workId, status, revision: 0, is_active: isActive };
}

const workspaceBody = {
  project_id: "project-1",
  standard_version_id: "standard-1",
  chapter_ids: ["6", "8.1", "8.2"],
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
          works: [workSummary("UAV", "work-uav-only", "not_started", true)],
        },
        {
          test_item_id: "6.1.2",
          name: "地面站盤查",
          targets: ["UAV", "GCS"],
          mode: "separate",
          works: [
            workSummary("UAV", "work-split-uav", "completed", true),
            workSummary("GCS", "work-split-gcs", "in_progress", true),
            workSummary("UAV_GCS", "work-disabled-joint", "completed", false),
          ],
        },
        {
          // 規範資料的名稱自帶編號（moda 規範的「6.2.1 身分鑑別」同型）。
          test_item_id: "6.1.3",
          name: "6.1.3 身分鑑別",
          targets: ["UAV"],
          mode: null,
          works: [workSummary("UAV", "work-uav-extra", "not_started", true)],
        },
      ],
    },
    {
      chapter_id: "8.1",
      name: "一般安全",
      test_items: [
        {
          test_item_id: "8.1.1",
          name: "通行防護",
          targets: ["GCS"],
          mode: null,
          works: [workSummary("GCS", "work-gcs-only", "not_started", true)],
        },
      ],
    },
    {
      chapter_id: "8.2",
      name: "進階安全",
      test_items: [
        {
          test_item_id: "8.2.1",
          name: "進階驗證",
          targets: ["UAV", "GCS"],
          mode: "joint",
          works: [
            workSummary("UAV_GCS", "work-joint", "completed", true),
            workSummary("UAV", "work-disabled-uav", "not_started", false),
          ],
        },
      ],
    },
  ],
};

function chapterOf(testItemId: string): string {
  if (testItemId.startsWith("8.1")) return "8.1";
  if (testItemId.startsWith("8.2")) return "8.2";
  return "6";
}

function mockWorkspaceAndWork(): void {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input);
    if (url.includes("/api/inspection-work/workspace")) return jsonResponse(workspaceBody);
    if (url.includes("/api/inspection-work/work")) {
      const query = new URLSearchParams(url.split("?")[1] ?? "");
      const testItemId = query.get("test_item_id") ?? "";
      const target = query.get("target") ?? "UAV";
      return jsonResponse({
        project_id: "project-1",
        chapter_id: chapterOf(testItemId),
        test_item_id: testItemId,
        target,
        work_id: `work-${testItemId}-${target}`,
        status: "not_started",
        revision: 0,
        note: "",
      });
    }
    throw new Error(`unexpected ${url}`);
  });
}

function renderTab() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <ProjectInspectionWorkTab projectPath="C:\projects\測試專案" />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("測項導覽章節分組", () => {
  it("章節預設收合且可獨立展開與收合", async () => {
    mockWorkspaceAndWork();
    const user = userEvent.setup();
    renderTab();

    const chapterSix = await screen.findByRole("button", { name: "6 無人機系統" });
    expect(chapterSix).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("button", { name: "8.1 一般安全" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(screen.queryByText("機體盤查")).not.toBeInTheDocument();

    await user.click(chapterSix);
    expect(await screen.findByText("機體盤查")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "6 無人機系統" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(screen.queryByText("通行防護")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "8.1 一般安全" }));
    expect(await screen.findByText("通行防護")).toBeInTheDocument();
    expect(screen.getByText("機體盤查")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "6 無人機系統" }));
    expect(screen.queryByText("機體盤查")).not.toBeInTheDocument();
    expect(screen.getByText("通行防護")).toBeInTheDocument();
  });

  it("首次進入測項只展開所在章節，其他章節收合，之後自行展開的保留", async () => {
    mockWorkspaceAndWork();
    const user = userEvent.setup();
    renderTab();

    // 使用者先自行展開兩個章節。
    await user.click(await screen.findByRole("button", { name: "8.1 一般安全" }));
    await user.click(screen.getByRole("button", { name: "6 無人機系統" }));
    expect(screen.getByText("通行防護")).toBeInTheDocument();

    // 首次進入測項：只保留目前測項所屬章節展開（GLOSSARY.md:42、US11）。
    await user.click(screen.getByRole("button", { name: /機體盤查/ }));
    expect(
      await screen.findByRole("heading", { name: "測項 6.1.1 機體盤查・UAV" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("通行防護")).not.toBeInTheDocument();

    // 使用者之後自行展開的章節不被重設。
    await user.click(screen.getByRole("button", { name: "8.1 一般安全" }));
    expect(await screen.findByText("通行防護")).toBeInTheDocument();

    // 切換測項只補展開所在章節，不收合其他章節。
    await user.click(screen.getByRole("button", { name: /通行防護/ }));
    expect(
      await screen.findByRole("heading", { name: "測項 8.1.1 通行防護・GCS" }),
    ).toBeInTheDocument();
    expect(screen.getByText("機體盤查")).toBeInTheDocument();
  });

  it("首次進入測項只展開其所在章節，切換測項不重設既有展開狀態", async () => {
    mockWorkspaceAndWork();
    const user = userEvent.setup();
    renderTab();

    await user.click(await screen.findByRole("button", { name: "6 無人機系統" }));
    await user.click(screen.getByRole("button", { name: /機體盤查/ }));
    expect(
      await screen.findByRole("heading", { name: "測項 6.1.1 機體盤查・UAV" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("通行防護")).not.toBeInTheDocument();
    expect(screen.queryByText("進階驗證")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "8.1 一般安全" }));
    await user.click(screen.getByRole("button", { name: /通行防護/ }));
    expect(
      await screen.findByRole("heading", { name: "測項 8.1.1 通行防護・GCS" }),
    ).toBeInTheDocument();
    expect(screen.getByText("機體盤查")).toBeInTheDocument();
  });

  it("測項名稱本身已含編號時，組合標題不重複顯示編號", async () => {
    mockWorkspaceAndWork();
    const user = userEvent.setup();
    renderTab();

    await user.click(await screen.findByRole("button", { name: "6 無人機系統" }));
    await user.click(screen.getByRole("button", { name: /身分鑑別/ }));

    expect(
      await screen.findByRole("heading", { name: "測項 6.1.3 身分鑑別・UAV" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /6\.1\.3 6\.1\.3/ })).toBeNull();
  });
});

describe("三欄工作台骨架", () => {
  it("測項導覽、作業主體與右欄面板在同一容器內依序排列", async () => {
    mockWorkspaceAndWork();
    const user = userEvent.setup();
    renderTab();

    const nav = await screen.findByRole("navigation", { name: "章節與測項導覽" });
    const side = screen.getByRole("complementary", { name: "素材與作業面板" });
    const hint = screen.getByText("請選擇一個測項以載入檢測作業");

    expect(side.parentElement).toBe(nav.parentElement);
    expect(nav.compareDocumentPosition(hint) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    expect(hint.compareDocumentPosition(side) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);

    await user.click(await screen.findByRole("button", { name: "6 無人機系統" }));
    await user.click(screen.getByRole("button", { name: /機體盤查/ }));
    const work = await screen.findByRole("region", { name: "檢測對象作業" });
    expect(work.closest("aside")).toBeNull();
    expect(nav.compareDocumentPosition(work) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    expect(work.compareDocumentPosition(side) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
  });
});

describe("測項列結構", () => {
  it("測項列分段呈現編號、名稱與各對象狀態標籤", async () => {
    mockWorkspaceAndWork();
    const user = userEvent.setup();
    renderTab();

    await user.click(await screen.findByRole("button", { name: "6 無人機系統" }));
    const row = screen.getByRole("button", { name: /地面站盤查/ });

    const id = within(row).getByText("6.1.2");
    const name = within(row).getByText("地面站盤查");
    const uav = within(row).getByText("UAV 已完成");
    const gcs = within(row).getByText("GCS 進行中");

    // 編號先於名稱，形成章節到測項的層級順序。
    expect(id.compareDocumentPosition(name) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    // 各對象狀態集中在獨立狀態區，不與編號、名稱裸文字相連。
    expect(uav.parentElement).toBe(gcs.parentElement);
    expect(uav.parentElement).not.toBe(row);
    // 三態狀態標籤各自帶狀態類別，交由 CSS 呈現不同標籤視覺（票 34）。
    expect(uav).toHaveClass("inspection-test-item__status--completed");
    expect(gcs).toHaveClass("inspection-test-item__status--in_progress");
    // 可及名稱分段可讀，不再是重複編號的相連文字。
    expect(row).toHaveAccessibleName("6.1.2 地面站盤查 UAV 已完成 GCS 進行中");
  });

  it("測項名稱已含編號時，列上的編號只顯示一次", async () => {
    mockWorkspaceAndWork();
    const user = userEvent.setup();
    renderTab();

    await user.click(await screen.findByRole("button", { name: "6 無人機系統" }));
    const row = screen.getByRole("button", { name: /身分鑑別/ });

    // 編號 span 與名稱 span 各顯示一次，不再出現「6.1.3 6.1.3 身分鑑別」。
    expect(within(row).getByText("6.1.3")).toBeInTheDocument();
    expect(within(row).queryByText("6.1.3 身分鑑別")).toBeNull();
    expect(row).toHaveAccessibleName("6.1.3 身分鑑別 UAV 未開始");
    expect(row.textContent?.match(/6\.1\.3/g) ?? []).toHaveLength(1);
  });
});

describe("測項狀態呈現與預設選擇", () => {
  it("單一 UAV 測項顯示 UAV 狀態並直接開啟 UAV 作業", async () => {
    mockWorkspaceAndWork();
    const user = userEvent.setup();
    renderTab();

    await user.click(await screen.findByRole("button", { name: "6 無人機系統" }));
    const row = screen.getByRole("button", { name: /機體盤查/ });
    const status = within(row).getByText("UAV 未開始");
    expect(status).toHaveClass("inspection-test-item__status--not_started");

    await user.click(row);
    expect(
      await screen.findByRole("heading", { name: "測項 6.1.1 機體盤查・UAV" }),
    ).toBeInTheDocument();
    // 單一對象測項不顯示對象切換 radio（工具狀態 radio 不屬於對象切換）。
    expect(screen.queryByRole("radio", { name: "UAV" })).not.toBeInTheDocument();
    expect(screen.queryByRole("radio", { name: "GCS" })).not.toBeInTheDocument();
  });

  it("單一 GCS 測項顯示 GCS 狀態並直接開啟 GCS 作業", async () => {
    mockWorkspaceAndWork();
    const user = userEvent.setup();
    renderTab();

    await user.click(await screen.findByRole("button", { name: "8.1 一般安全" }));
    const row = screen.getByRole("button", { name: /通行防護/ });
    expect(within(row).getByText("GCS 未開始")).toBeInTheDocument();

    await user.click(row);
    expect(
      await screen.findByRole("heading", { name: "測項 8.1.1 通行防護・GCS" }),
    ).toBeInTheDocument();
    // 單一對象測項不顯示對象切換 radio（工具狀態 radio 不屬於對象切換）。
    expect(screen.queryByRole("radio", { name: "GCS" })).not.toBeInTheDocument();
    expect(screen.queryByRole("radio", { name: "UAV" })).not.toBeInTheDocument();
  });

  it("分開檢測測項顯示 UAV 與 GCS 狀態，點擊狀態文字仍以 UAV 為預設", async () => {
    mockWorkspaceAndWork();
    const user = userEvent.setup();
    renderTab();

    await user.click(await screen.findByRole("button", { name: "6 無人機系統" }));
    const row = screen.getByRole("button", { name: /地面站盤查/ });
    expect(within(row).getByText("UAV 已完成")).toBeInTheDocument();
    expect(within(row).getByText("GCS 進行中")).toBeInTheDocument();
    expect(within(row).queryByText("UAV＋GCS 已完成")).not.toBeInTheDocument();

    await user.click(within(row).getByText("GCS 進行中"));
    expect(
      await screen.findByRole("heading", { name: "測項 6.1.2 地面站盤查・UAV" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "UAV" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "GCS" })).toBeInTheDocument();
  });

  it("共同檢測測項顯示 UAV＋GCS 狀態並直接開啟共同作業", async () => {
    mockWorkspaceAndWork();
    const user = userEvent.setup();
    renderTab();

    await user.click(await screen.findByRole("button", { name: "8.2 進階安全" }));
    const row = screen.getByRole("button", { name: /進階驗證/ });
    expect(within(row).getByText("UAV＋GCS 已完成")).toBeInTheDocument();
    expect(within(row).queryByText("UAV 未開始")).not.toBeInTheDocument();

    await user.click(row);
    expect(
      await screen.findByRole("heading", { name: "測項 8.2.1 進階驗證・UAV＋GCS" }),
    ).toBeInTheDocument();
    // No target switcher in joint mode; the mode slider radios remain available.
    expect(screen.queryByRole("radio", { name: "UAV" })).not.toBeInTheDocument();
    expect(screen.queryByRole("radio", { name: "GCS" })).not.toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "UAV＋GCS 共同檢測" })).toBeChecked();
  });
});
