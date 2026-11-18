import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import "../i18n";
import { ProjectWorkspacePage } from "./ProjectWorkspacePage";

function jsonResponse(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body } as Response;
}

const projectPath = "C:\\projects\\test-project";

const standard = {
  standard_version_id: "11111111-1111-1111-1111-111111111111",
  standard_id: "uav-security",
  name: "standard-name",
  version: "1.0",
  status: "active",
  structure_locked: true,
  locked_at: "2026-10-28T00:00:00+08:00",
  last_corrected_at: null,
  chapters: [{ chapter_id: "6", name: "chapter-six", test_items: [] }],
};

function renderWorkspace(initialPath: string = projectPath) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter
        initialEntries={[`/projects/workspace?path=${encodeURIComponent(initialPath)}`]}
      >
        <Routes>
          <Route path="/projects/workspace" element={<ProjectWorkspacePage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function mockApis(project: unknown, catalog: unknown) {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input);
    if (url === "/api/projects/open") return jsonResponse(project);
    if (url === "/api/project-information/catalog") return jsonResponse(catalog);
    if (url === "/api/standards/11111111-1111-1111-1111-111111111111")
      return jsonResponse(standard);
    throw new Error(`unexpected fetch ${url}`);
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

function field(
  id: string,
  displayName: string,
  fieldType: string,
  requirement: string,
  isActive: boolean,
) {
  return {
    id,
    display_name: displayName,
    field_type: fieldType,
    requirement,
    declaration_tag: null,
    declaration_tag_history: [],
    is_active: isActive,
    photo_slots: [],
  };
}

function catalogWith(fields: unknown[]) {
  return { groups: [{ id: "general", display_name: "general-group", fields }] };
}

function projectWith(values: Record<string, unknown>) {
  return {
    project_id: "33333333-3333-3333-3333-333333333333",
    name: "test-project",
    path: projectPath,
    standard_id: "uav-security",
    standard_version: "1.0",
    standard_version_id: "11111111-1111-1111-1111-111111111111",
    chapter_ids: ["6"],
    values,
  };
}

describe("live catalog changes", () => {
  it("shows deactivated field with value and hides empty deactivated", async () => {
    const project = projectWith({ "client.name": "value-a", "old.field": "old-value" });
    const catalog = catalogWith([
      field("client.name", "field-a", "single_line_text", "optional", true),
      field("old.field", "old-field", "single_line_text", "optional", false),
      field("hidden.field", "hidden-field", "single_line_text", "optional", false),
    ]);
    mockApis(project, catalog);
    renderWorkspace();
    await userEvent.click(await screen.findByRole("button", { name: "專案資訊" }));

    expect(await screen.findByDisplayValue("value-a")).toBeInTheDocument();
    expect(await screen.findByDisplayValue("old-value")).toBeInTheDocument();
    expect(screen.queryByText("hidden-field")).not.toBeInTheDocument();
  });

  it("shows newly added active field as empty", async () => {
    const project = projectWith({ "client.name": "value-a" });
    const catalog = catalogWith([
      field("client.name", "field-a", "single_line_text", "optional", true),
      field("new.field", "new-field", "single_line_text", "optional", true),
    ]);
    mockApis(project, catalog);
    renderWorkspace();
    await userEvent.click(await screen.findByRole("button", { name: "專案資訊" }));

    expect(await screen.findByText("new-field")).toBeInTheDocument();
    expect(await screen.findByDisplayValue("value-a")).toBeInTheDocument();
  });

  it("shows reactivated field normally without deactivated tag", async () => {
    const project = projectWith({ "old.field": "old-value" });
    const catalog = catalogWith([
      field("old.field", "old-field", "single_line_text", "optional", true),
    ]);
    mockApis(project, catalog);
    renderWorkspace();
    await userEvent.click(await screen.findByRole("button", { name: "專案資訊" }));

    expect(await screen.findByDisplayValue("old-value")).toBeInTheDocument();
    expect(screen.queryByText("已停用")).not.toBeInTheDocument();
  });

  it("keeps incompatible value with error", async () => {
    const project = projectWith({ "client.name": "hello" });
    const catalog = catalogWith([field("client.name", "field-a", "date", "optional", true)]);
    mockApis(project, catalog);
    renderWorkspace();
    await userEvent.click(await screen.findByRole("button", { name: "專案資訊" }));

    expect(await screen.findByDisplayValue("hello")).toBeInTheDocument();
    expect(
      await screen.findByText("既有值與目前欄位型別不相容，請清除後重新填寫"),
    ).toBeInTheDocument();
  });

  it("shows missing for new required rules without blocking open", async () => {
    const project = projectWith({});
    const catalog = catalogWith([
      field("client.name", "field-a", "single_line_text", "required_on_create", true),
      field("report.field", "field-b", "single_line_text", "required_before_report", true),
    ]);
    mockApis(project, catalog);
    renderWorkspace();
    await userEvent.click(await screen.findByRole("button", { name: "專案資訊" }));

    expect(await screen.findByText("建立時必填／尚未填寫")).toBeInTheDocument();
    expect(await screen.findByText("報告前必填／尚未填寫")).toBeInTheDocument();
  });

  it("preserves incompatible while saving other field", async () => {
    const user = userEvent.setup();
    const project = projectWith({ "client.name": "hello", "inspect.note": "old" });
    const catalog = catalogWith([
      field("client.name", "field-a", "date", "optional", true),
      field("inspect.note", "note-field", "single_line_text", "optional", true),
    ]);
    let savedBody: unknown = null;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url === "/api/projects/open") return jsonResponse(project);
      if (url === "/api/project-information/catalog") return jsonResponse(catalog);
      if (url === "/api/standards/11111111-1111-1111-1111-111111111111")
        return jsonResponse(standard);
      if (url === "/api/projects/save") {
        savedBody = JSON.parse(String((init as RequestInit).body));
        const body = savedBody as { values: Record<string, unknown> };
        return jsonResponse({ ...project, values: body.values });
      }
      throw new Error(`unexpected ${url}`);
    });
    renderWorkspace();
    await userEvent.click(await screen.findByRole("button", { name: "專案資訊" }));

    expect(await screen.findByDisplayValue("hello")).toBeInTheDocument();
    await user.clear(screen.getByDisplayValue("old"));
    await user.type(screen.getByLabelText(/note-field/), "new");
    await user.click(screen.getByRole("button", { name: "儲存專案" }));

    expect(await screen.findByText("已儲存")).toBeInTheDocument();
    const body = savedBody as { values: Record<string, unknown> };
    expect(body.values["client.name"]).toBe("hello");
    expect(body.values["inspect.note"]).toBe("new");
    expect(
      await screen.findByText("既有值與目前欄位型別不相容，請清除後重新填寫"),
    ).toBeInTheDocument();
  });
});
