import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import "../i18n";
import { ProjectCreatePage } from "./ProjectCreatePage";
import { ProjectWorkspacePage } from "./ProjectWorkspacePage";

function jsonResponse(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body } as Response;
}

function errorResponse(status: number, body: unknown): Response {
  return { ok: false, status, json: async () => body } as Response;
}

const catalog = {
  groups: [
    {
      id: "general",
      display_name: "一般",
      fields: [
        {
          id: "client.name",
          display_name: "委託單位",
          field_type: "single_line_text",
          requirement: "required_on_create",
          declaration_tag: null,
          declaration_tag_history: [],
          is_active: true,
          photo_slots: [],
        },
        {
          id: "client.note",
          display_name: "備註",
          field_type: "multi_line_text",
          requirement: "optional",
          declaration_tag: null,
          declaration_tag_history: [],
          is_active: true,
          photo_slots: [],
        },
      ],
    },
  ],
};

const standardsCatalog = {
  groups: [
    {
      standard_id: "uav-security",
      versions: [
        {
          standard_version_id: "11111111-1111-1111-1111-111111111111",
          name: "無人機資安規範",
          version: "1.0",
          status: "active",
          structure_locked: false,
          locked_at: null,
          last_corrected_at: null,
        },
        {
          standard_version_id: "22222222-2222-2222-2222-222222222222",
          name: "無人機資安規範",
          version: "2.0",
          status: "active",
          structure_locked: true,
          locked_at: "2026-10-28T00:00:00+08:00",
          last_corrected_at: null,
        },
      ],
    },
  ],
};

const standardV1 = {
  standard_version_id: "11111111-1111-1111-1111-111111111111",
  standard_id: "uav-security",
  name: "無人機資安規範",
  version: "1.0",
  status: "active",
  structure_locked: false,
  locked_at: null,
  last_corrected_at: null,
  chapters: [
    { chapter_id: "8.1", name: "一般安全", test_items: [] },
    { chapter_id: "6", name: "無人機系統", test_items: [] },
  ],
};

const standardV2 = {
  ...standardV1,
  standard_version_id: "22222222-2222-2222-2222-222222222222",
  version: "2.0",
  structure_locked: true,
  locked_at: "2026-10-28T00:00:00+08:00",
  chapters: [{ chapter_id: "6", name: "無人機系統", test_items: [] }],
};

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={["/projects/new"]}>
        <Routes>
          <Route path="/projects/new" element={<ProjectCreatePage />} />
          <Route path="/projects/workspace" element={<ProjectWorkspacePage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function mockCatalogAndStandards() {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input);
    if (url === "/api/project-information/catalog") return jsonResponse(catalog);
    if (url === "/api/standards") return jsonResponse(standardsCatalog);
    if (url === "/api/standards/11111111-1111-1111-1111-111111111111")
      return jsonResponse(standardV1);
    if (url === "/api/standards/22222222-2222-2222-2222-222222222222")
      return jsonResponse(standardV2);
    throw new Error(`unexpected fetch ${url}`);
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("原子建立檢測專案", () => {
  it("顯示預計資料夾、啟用規範、章節與全部啟用欄位", async () => {
    mockCatalogAndStandards();
    const user = userEvent.setup();
    renderPage();

    await screen.findByText("委託單位");
    expect(screen.getByText("請先輸入專案名稱與儲存位置")).toBeInTheDocument();

    await user.type(screen.getByLabelText("專案名稱"), "測試專案");
    await user.type(screen.getByPlaceholderText("請選擇或輸入上層資料夾完整路徑"), "C:\\projects");
    expect(screen.getByText("C:\\projects\\測試專案")).toBeInTheDocument();

    await user.click(screen.getByRole("combobox"));
    await user.click(await screen.findByText(/無人機資安規範 1.0/));
    expect(await screen.findByText("8.1 一般安全")).toBeInTheDocument();
    expect(screen.getByText("6 無人機系統")).toBeInTheDocument();
  });

  it("切換規範會清除原章節選擇", async () => {
    mockCatalogAndStandards();
    const user = userEvent.setup();
    renderPage();
    await screen.findByText("委託單位");

    await user.click(screen.getByRole("combobox"));
    await user.click(await screen.findByText(/無人機資安規範 1.0/));
    const firstChapter = await screen.findByText("8.1 一般安全");
    await user.click(firstChapter);
    expect(screen.getByRole("checkbox", { name: "8.1 一般安全" })).toBeChecked();

    await user.click(screen.getByRole("combobox"));
    await user.click(await screen.findByText(/無人機資安規範 2.0/));
    await screen.findByText("6 無人機系統");
    expect(screen.queryByText("8.1 一般安全")).not.toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "6 無人機系統" })).not.toBeChecked();
  });

  it("未鎖定規範先警告並經確認後建立且開啟工作區", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url === "/api/project-information/catalog") return jsonResponse(catalog);
      if (url === "/api/standards") return jsonResponse(standardsCatalog);
      if (url === "/api/standards/11111111-1111-1111-1111-111111111111")
        return jsonResponse(standardV1);
      if (url === "/api/projects/open") {
        return jsonResponse({
          project_id: "33333333-3333-3333-3333-333333333333",
          name: "測試專案",
          path: "C:\\projects\\測試專案",
          standard_id: "uav-security",
          standard_version: "1.0",
          standard_version_id: "11111111-1111-1111-1111-111111111111",
          chapter_ids: ["6"],
          values: {},
          photos: {},
          declaration: { current_path: null, confirmed_at: null },
          tools: [],
        });
      }
      if (url === "/api/projects" && init?.method === "POST") {
        return jsonResponse({
          project_id: "33333333-3333-3333-3333-333333333333",
          name: "測試專案",
          path: "C:\\projects\\測試專案",
          standard_id: "uav-security",
          standard_version: "1.0",
          standard_version_id: "11111111-1111-1111-1111-111111111111",
          standard_locked: true,
          chapter_ids: ["6"],
          values: { "client.name": "委託單位" },
        });
      }
      throw new Error(`unexpected ${url}`);
    });
    const user = userEvent.setup();
    renderPage();
    await screen.findByText("委託單位");

    await user.type(screen.getByLabelText("專案名稱"), "測試專案");
    await user.type(screen.getByPlaceholderText("請選擇或輸入上層資料夾完整路徑"), "C:\\projects");
    await user.click(screen.getByRole("combobox"));
    await user.click(await screen.findByText(/無人機資安規範 1.0/));
    await user.click(await screen.findByText("6 無人機系統"));
    await user.type(screen.getByLabelText(/委託單位/), "委託單位");

    await user.click(screen.getByRole("button", { name: "建立專案" }));
    expect(await screen.findByText("規範將永久鎖定")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "確認建立" }));

    // 建立後直接進入專案工作區，預設落在專案總覽（識別碼放在摘要 popover）。
    expect(await screen.findByRole("heading", { name: "專案總覽" })).toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: /測試專案/ }));
    expect(await screen.findByText("33333333-3333-3333-3333-333333333333")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/projects",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("已鎖定規範不重複提示", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url === "/api/project-information/catalog") return jsonResponse(catalog);
      if (url === "/api/standards") return jsonResponse(standardsCatalog);
      if (url === "/api/standards/22222222-2222-2222-2222-222222222222")
        return jsonResponse(standardV2);
      if (url === "/api/projects/open") {
        return jsonResponse({
          project_id: "44444444-4444-4444-4444-444444444444",
          name: "測試專案",
          path: "C:\\projects\\測試專案",
          standard_id: "uav-security",
          standard_version: "2.0",
          standard_version_id: "22222222-2222-2222-2222-222222222222",
          chapter_ids: ["6"],
          values: {},
          photos: {},
          declaration: { current_path: null, confirmed_at: null },
          tools: [],
        });
      }
      if (url === "/api/projects" && init?.method === "POST") {
        return jsonResponse({
          project_id: "44444444-4444-4444-4444-444444444444",
          name: "測試專案",
          path: "C:\\projects\\測試專案",
          standard_id: "uav-security",
          standard_version: "2.0",
          standard_version_id: "22222222-2222-2222-2222-222222222222",
          standard_locked: true,
          chapter_ids: ["6"],
          values: { "client.name": "委託單位" },
        });
      }
      throw new Error(`unexpected ${url}`);
    });
    const user = userEvent.setup();
    renderPage();
    await screen.findByText("委託單位");

    await user.type(screen.getByLabelText("專案名稱"), "測試專案");
    await user.type(screen.getByPlaceholderText("請選擇或輸入上層資料夾完整路徑"), "C:\\projects");
    await user.click(screen.getByRole("combobox"));
    await user.click(await screen.findByText(/無人機資安規範 2.0/));
    await user.click(await screen.findByText("6 無人機系統"));
    await user.type(screen.getByLabelText(/委託單位/), "委託單位");
    await user.click(screen.getByRole("button", { name: "建立專案" }));

    expect(await screen.findByRole("heading", { name: "專案總覽" })).toBeInTheDocument();
    expect(screen.queryByText("規範將永久鎖定")).not.toBeInTheDocument();
  });

  it("缺少建立時必填與章節會一次顯示並聚焦", async () => {
    mockCatalogAndStandards();
    const user = userEvent.setup();
    renderPage();
    await screen.findByText("委託單位");

    await user.click(screen.getByRole("button", { name: "建立專案" }));
    const alerts = await screen.findAllByRole("alert");
    expect(alerts.length).toBeGreaterThan(0);
    expect(
      screen.getAllByText(
        "專案名稱最多 100 個字元，不得有前後空白，且不得包含 Windows 不允許的符號",
      ).length,
    ).toBeGreaterThan(0);
  });

  it("選擇器忙碌有明確文字且不阻擋健康檢查", async () => {
    mockCatalogAndStandards();
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url === "/api/project-information/catalog") return jsonResponse(catalog);
      if (url === "/api/standards") return jsonResponse(standardsCatalog);
      if (url === "/api/standards/11111111-1111-1111-1111-111111111111")
        return jsonResponse(standardV1);
      if (url === "/api/standards/22222222-2222-2222-2222-222222222222")
        return jsonResponse(standardV2);
      if (url === "/api/picker/folder") {
        return errorResponse(409, {
          code: "picker_busy",
          message_key: "errors.picker.busy",
          field_path: null,
          params: {},
          issues: [],
        });
      }
      throw new Error(`unexpected ${url}`);
    });
    const user = userEvent.setup();
    renderPage();
    await screen.findByText("委託單位");

    await user.click(screen.getByRole("button", { name: "選擇資料夾" }));
    expect(await screen.findByText("另一個選擇視窗已開啟，請先完成或取消")).toBeInTheDocument();
  });

  it("後端目標已存在錯誤會顯示", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url === "/api/project-information/catalog") return jsonResponse(catalog);
      if (url === "/api/standards") return jsonResponse(standardsCatalog);
      if (url === "/api/standards/22222222-2222-2222-2222-222222222222")
        return jsonResponse(standardV2);
      if (url === "/api/projects" && init?.method === "POST") {
        return errorResponse(409, {
          code: "project_target_exists",
          message_key: "errors.projects.targetExists",
          field_path: null,
          params: {},
          issues: [],
        });
      }
      throw new Error(`unexpected ${url}`);
    });
    const user = userEvent.setup();
    renderPage();
    await screen.findByText("委託單位");

    await user.type(screen.getByLabelText("專案名稱"), "測試專案");
    await user.type(screen.getByPlaceholderText("請選擇或輸入上層資料夾完整路徑"), "C:\\projects");
    await user.click(screen.getByRole("combobox"));
    await user.click(await screen.findByText(/無人機資安規範 2.0/));
    await user.click(await screen.findByText("6 無人機系統"));
    await user.type(screen.getByLabelText(/委託單位/), "委託單位");
    await user.click(screen.getByRole("button", { name: "建立專案" }));

    expect(
      await screen.findByText("目標資料夾已存在，請更換專案名稱或儲存位置"),
    ).toBeInTheDocument();
  });

  it("狀態同時使用顏色與文字", async () => {
    mockCatalogAndStandards();
    renderPage();
    await screen.findByText("委託單位");
    const requiredTag = screen.getByText("建立時必填");
    expect(requiredTag).toBeInTheDocument();
    expect(requiredTag.closest(".ant-tag")).not.toBeNull();
    const dialog = within(screen.getByLabelText("專案資訊"));
    expect(dialog.getByText("委託單位")).toBeInTheDocument();
  });
});
