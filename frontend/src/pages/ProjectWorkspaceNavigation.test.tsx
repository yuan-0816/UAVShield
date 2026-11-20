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

  it("專案主導覽包含四個入口並維持專案識別資訊", async () => {
    trackFetch();
    renderWorkspace();

    const nav = await screen.findByRole("navigation", { name: "專案主導覽" });
    expect(within(nav).getByRole("button", { name: "總覽" })).toBeInTheDocument();
    expect(within(nav).getByRole("button", { name: "專案資訊" })).toBeInTheDocument();
    expect(within(nav).getByRole("button", { name: "檢測工具" })).toBeInTheDocument();
    expect(within(nav).getByRole("button", { name: "檢測作業" })).toBeInTheDocument();
    expect(screen.getByText("33333333-3333-3333-3333-333333333333")).toBeInTheDocument();
    expect(screen.getByText(projectPath)).toBeInTheDocument();
    expect(screen.getByText("無人機資安規範 1.0")).toBeInTheDocument();
  });

  it("專案識別碼、路徑與綁定規範固定顯示於工作區頁首", async () => {
    trackFetch();
    renderWorkspace();

    const header = await screen.findByLabelText("專案工作區頁首");
    expect(within(header).getByText(project.project_id)).toBeInTheDocument();
    expect(within(header).getByText(projectPath)).toBeInTheDocument();
    expect(within(header).getByText("無人機資安規範 1.0")).toBeInTheDocument();
    // 儲存狀態與外部上傳入口固定在頁首狀態區，且不混入識別資訊清單。
    expect(within(header).getByRole("button", { name: "外部上傳" })).toBeInTheDocument();
    const saveTag = within(header).getByText("已儲存");
    expect(saveTag).toBeInTheDocument();
    expect(saveTag.closest("dl")).toBeNull();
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

describe("專案主導覽收合", () => {
  it("收合切換以圖示按鈕呈現且保留完整名稱", async () => {
    trackFetch();
    const user = userEvent.setup();
    renderWorkspace();

    const collapseToggle = await screen.findByRole("button", { name: "收合主導覽" });
    expect(collapseToggle.querySelector("svg")).not.toBeNull();
    expect(collapseToggle.textContent).toBe("");
    expect(collapseToggle).toHaveAttribute("aria-expanded", "true");

    await user.click(collapseToggle);
    const expandToggle = await screen.findByRole("button", { name: "展開主導覽" });
    expect(expandToggle.querySelector("svg")).not.toBeNull();
    expect(expandToggle.textContent).toBe("");
    expect(expandToggle).toHaveAttribute("aria-expanded", "false");
  });

  it("進入檢測作業預設收合、離開後恢復展開且可手動控制", async () => {
    trackFetch();
    const user = userEvent.setup();
    renderWorkspace();

    expect(await screen.findByRole("button", { name: "收合主導覽" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );

    await user.click(screen.getByRole("button", { name: "前往檢測作業" }));

    const expandToggle = await screen.findByRole("button", { name: "展開主導覽" });
    expect(expandToggle).toHaveAttribute("aria-expanded", "false");
    let nav = screen.getByRole("navigation", { name: "專案主導覽" });
    expect(within(nav).getByText("作業")).toBeInTheDocument();
    expect(within(nav).queryByText("檢測作業")).not.toBeInTheDocument();

    await user.click(expandToggle);
    expect(screen.getByRole("button", { name: "收合主導覽" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    nav = screen.getByRole("navigation", { name: "專案主導覽" });
    expect(within(nav).getByText("檢測作業")).toBeInTheDocument();

    await user.click(within(nav).getByRole("button", { name: "總覽" }));
    expect(await screen.findByRole("button", { name: "收合主導覽" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );

    await user.click(screen.getByRole("button", { name: "前往檢測作業" }));
    expect(await screen.findByRole("button", { name: "展開主導覽" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  });
});
