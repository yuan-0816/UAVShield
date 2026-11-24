import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import "../i18n";
import { ProjectWorkspacePage } from "./ProjectWorkspacePage";

function jsonResponse(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body } as Response;
}

const projectPath = "C:\\projects\\測試專案";

const project = {
  project_id: "33333333-3333-3333-3333-333333333333",
  name: "測試專案",
  path: projectPath,
  standard_id: "uav-security",
  standard_version: "1.0",
  standard_version_id: "11111111-1111-1111-1111-111111111111",
  chapter_ids: ["6"],
  values: {},
};

const catalog = { groups: [] };

const standard = {
  standard_version_id: "11111111-1111-1111-1111-111111111111",
  standard_id: "uav-security",
  name: "無人機資安規範",
  version: "1.0",
  status: "active",
  structure_locked: true,
  locked_at: "2026-10-28T00:00:00+08:00",
  last_corrected_at: null,
  chapters: [{ chapter_id: "6", name: "無人機系統", test_items: [] }],
};

const workspace = {
  project_id: project.project_id,
  standard_version_id: project.standard_version_id,
  chapter_ids: ["6"],
  chapters: [],
};

function trackFetch(): string[] {
  const urls: string[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input);
    urls.push(url);
    if (url === "/api/projects/open") return jsonResponse(project);
    if (url === "/api/project-information/catalog") return jsonResponse(catalog);
    if (url === "/api/standards/11111111-1111-1111-1111-111111111111")
      return jsonResponse(standard);
    if (url.includes("/api/inspection-work/workspace")) return jsonResponse(workspace);
    throw new Error(`unexpected fetch ${url}`);
  });
  return urls;
}

function renderWorkspace() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter
        initialEntries={[`/projects/workspace?path=${encodeURIComponent(projectPath)}`]}
      >
        <Routes>
          <Route path="/projects/workspace" element={<ProjectWorkspacePage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("專案總覽預設入口", () => {
  it("開啟專案後預設進入專案總覽且不載入任何測項", async () => {
    const urls = trackFetch();
    renderWorkspace();

    expect(await screen.findByRole("heading", { name: "專案總覽" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "前往專案資訊" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "前往檢測作業" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "前往檢測工具" })).not.toBeInTheDocument();
    // 總覽只載入工作區進度投影（票 23），不載入任何測項作業內容。
    expect(urls.some((url) => url.includes("/api/inspection-work/workspace"))).toBe(true);
    expect(urls.some((url) => url.includes("/api/inspection-work/work?"))).toBe(false);
  });

  it("單列專案入口包含四個入口並標示目前位置", async () => {
    trackFetch();
    renderWorkspace();

    const nav = await screen.findByRole("navigation", { name: "專案主導覽" });
    expect(within(nav).getByRole("button", { name: "總覽" })).toBeInTheDocument();
    expect(within(nav).getByRole("button", { name: "專案資訊" })).toBeInTheDocument();
    expect(within(nav).getByRole("button", { name: "檢測工具" })).toBeInTheDocument();
    expect(within(nav).getByRole("button", { name: "檢測作業" })).toBeInTheDocument();
    expect(within(nav).getByRole("button", { name: "總覽" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    // 專案模式不再渲染左側主導覽與獨立工作區頁首（票 35）。
    expect(document.querySelector(".workspace-project-header")).toBeNull();
    expect(document.querySelector(".project-nav")).toBeNull();
  });

  it("專案識別碼、路徑與綁定規範放在摘要 popover 並可複製", async () => {
    trackFetch();
    const user = userEvent.setup();
    // userEvent 會替換 navigator.clipboard，先 setup 再接上我們的觀察器。
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    renderWorkspace();

    const trigger = await screen.findByRole("button", { name: /檢測專案/ });
    await user.click(trigger);

    await screen.findByText("專案摘要");
    const summary = document.querySelector(".project-summary");
    expect(summary).not.toBeNull();
    expect(within(summary as HTMLElement).getByText(project.project_id)).toBeInTheDocument();
    expect(within(summary as HTMLElement).getByText(projectPath)).toBeInTheDocument();
    expect(within(summary as HTMLElement).getByText("無人機資安規範 1.0")).toBeInTheDocument();

    await user.click(
      within(summary as HTMLElement).getByRole("button", { name: "複製：專案識別碼" }),
    );
    expect(writeText).toHaveBeenCalledWith(project.project_id);
    // 儲存狀態與外部上傳入口仍在同一列頁首。
    expect(await screen.findByText("已儲存")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "外部上傳" })).toBeInTheDocument();
  });

  it("由總覽入口分別進入專案資訊與檢測作業", async () => {
    trackFetch();
    const user = userEvent.setup();
    renderWorkspace();

    await user.click(await screen.findByRole("button", { name: "前往專案資訊" }));
    expect(await screen.findByRole("tab", { name: "檢測範圍" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "專案資訊" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "專案總覽" })).not.toBeInTheDocument();

    const nav = screen.getByRole("navigation", { name: "專案主導覽" });
    await user.click(within(nav).getByRole("button", { name: "總覽" }));
    expect(await screen.findByRole("heading", { name: "專案總覽" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "前往檢測作業" }));
    expect(await screen.findByRole("navigation", { name: "章節與測項導覽" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "專案總覽" })).not.toBeInTheDocument();
  });

  it("導覽中的檢測工具入口顯示專案工具頁籤", async () => {
    trackFetch();
    const user = userEvent.setup();
    renderWorkspace();

    const nav = await screen.findByRole("navigation", { name: "專案主導覽" });
    await user.click(within(nav).getByRole("button", { name: "檢測工具" }));
    expect(await screen.findByRole("heading", { name: "檢測工具" })).toBeInTheDocument();
    expect(screen.getByText("本案工具清單")).toBeInTheDocument();
    expect(within(nav).getByRole("button", { name: "檢測工具" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });
});
