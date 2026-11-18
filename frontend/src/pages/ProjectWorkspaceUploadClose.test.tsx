import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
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
  locked_at: null,
  last_corrected_at: null,
  chapters: [{ chapter_id: "6", name: "無人機系統", test_items: [] }],
};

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

describe("離開專案撤銷外部上傳工作階段", () => {
  it("工作區卸載時關閉專案並送出專案路徑", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url === "/api/projects/open") return jsonResponse(project);
      if (url === "/api/project-information/catalog") return jsonResponse(catalog);
      if (url === "/api/standards/11111111-1111-1111-1111-111111111111") {
        return jsonResponse(standard);
      }
      if (url === "/api/projects/close") {
        return jsonResponse({ path: projectPath, upload_session_revoked: true });
      }
      throw new Error(`unexpected fetch ${url}`);
    });

    const view = renderWorkspace();
    expect(await screen.findByText("33333333-3333-3333-3333-333333333333")).toBeInTheDocument();

    view.unmount();

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        "/api/projects/close",
        expect.objectContaining({ method: "POST" }),
      );
    });
    const closeCall = fetchSpy.mock.calls.find(
      ([input]) => String(input) === "/api/projects/close",
    );
    const body = String((closeCall?.[1] as RequestInit | undefined)?.body);
    expect(JSON.parse(body).path).toBe(projectPath);
  });
});
