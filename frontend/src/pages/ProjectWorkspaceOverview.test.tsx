import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import "../i18n";
import { ProjectWorkspaceOverview } from "./ProjectWorkspaceOverview";

function jsonResponse(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body } as Response;
}

const projectPath = "C:\\projects\\測試專案";

const workspaceBody = {
  project_id: "33333333-3333-3333-3333-333333333333",
  standard_version_id: "11111111-1111-1111-1111-111111111111",
  chapter_ids: ["6", "8.1"],
  chapters: [],
  progress: {
    targets: [
      { target: "UAV", completed: 1, total: 4, in_progress: 2 },
      { target: "GCS", completed: 0, total: 3, in_progress: 0 },
    ],
    chapters: [
      { chapter_id: "6", name: "無人機系統", completed: 1, total: 2, in_progress: 1 },
      { chapter_id: "8.1", name: "一般安全", completed: 0, total: 1, in_progress: 0 },
    ],
  },
};

function renderOverview(onNavigate: (section: string) => void = vi.fn()) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={queryClient}>
      <ProjectWorkspaceOverview projectPath={projectPath} onNavigate={onNavigate as never} />
    </QueryClientProvider>,
  );
  return { ...view, onNavigate };
}

function mockWorkspace(body: unknown = workspaceBody) {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input);
    if (url.includes("/api/inspection-work/workspace")) return jsonResponse(body);
    throw new Error(`unexpected fetch ${url}`);
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("專案總覽進度", () => {
  it("顯示對象進度卡的完成數、總數、進度條與進行中數", async () => {
    mockWorkspace();
    renderOverview();

    const cards = await screen.findByRole("list", { name: "檢測對象進度" });
    expect(within(cards).getByText("UAV")).toBeInTheDocument();
    expect(within(cards).getByText("已完成 1 / 4")).toBeInTheDocument();
    expect(within(cards).getByText("進行中 2")).toBeInTheDocument();
    expect(within(cards).getByText("已完成 0 / 3")).toBeInTheDocument();

    const uavBar = within(cards).getByRole("progressbar", { name: "UAV 進度" });
    expect(uavBar).toHaveAttribute("aria-valuenow", "1");
    expect(uavBar).toHaveAttribute("aria-valuemax", "4");
    // 進行中只顯示在次要數字，不進度條也不分子。
    expect(uavBar).not.toHaveAttribute("aria-valuenow", "3");
  });

  it("顯示目前範圍的章節進度清單", async () => {
    mockWorkspace();
    renderOverview();

    const chapters = await screen.findByRole("list", { name: "章節進度" });
    expect(within(chapters).getByText("無人機系統")).toBeInTheDocument();
    expect(within(chapters).getByText("已完成 1 / 2")).toBeInTheDocument();
    expect(within(chapters).getByText("進行中 1")).toBeInTheDocument();
    expect(within(chapters).getByText("一般安全")).toBeInTheDocument();
    const chapterBar = within(chapters).getByRole("progressbar", { name: "無人機系統 進度" });
    expect(chapterBar).toHaveAttribute("aria-valuenow", "1");
    expect(chapterBar).toHaveAttribute("aria-valuemax", "2");
  });

  it("進度卡與章節清單只供顯示，點擊不導覽也不改變畫面", async () => {
    mockWorkspace();
    const { onNavigate } = renderOverview();

    const cards = await screen.findByRole("list", { name: "檢測對象進度" });
    const chapters = await screen.findByRole("list", { name: "章節進度" });
    expect(within(cards).queryAllByRole("button")).toHaveLength(0);
    expect(within(cards).queryAllByRole("link")).toHaveLength(0);
    expect(within(chapters).queryAllByRole("button")).toHaveLength(0);
    expect(within(chapters).queryAllByRole("link")).toHaveLength(0);

    for (const element of [...cards.querySelectorAll("li"), ...chapters.querySelectorAll("li")]) {
      fireEvent.click(element);
    }
    expect(onNavigate).not.toHaveBeenCalled();
    expect(screen.getByRole("list", { name: "章節進度" })).toBeInTheDocument();
  });

  it("載入失敗時保留入口並顯示錯誤", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
      throw new Error("network down");
    });
    renderOverview();

    expect(await screen.findByRole("alert")).toHaveTextContent("無法載入進度總覽");
    expect(screen.getByRole("button", { name: "前往檢測作業" })).toBeInTheDocument();
  });
});
