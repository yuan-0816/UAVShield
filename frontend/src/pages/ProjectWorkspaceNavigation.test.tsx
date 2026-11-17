import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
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

function trackFetch(): string[] {
  const urls: string[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input);
    urls.push(url);
    if (url === "/api/projects/open") return jsonResponse(project);
    if (url === "/api/project-information/catalog") return jsonResponse(catalog);
    if (url === "/api/standards/11111111-1111-1111-1111-111111111111")
      return jsonResponse(standard);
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
    expect(urls.some((url) => url.includes("/api/inspection-work/workspace"))).toBe(false);
  });
});
