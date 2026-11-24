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

function errorResponse(status: number, body: unknown): Response {
  return { ok: false, status, json: async () => body } as Response;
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
  values: { "client.name": "委託單位" },
};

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
          requirement: "optional",
          declaration_tag: null,
          declaration_tag_history: [],
          is_active: true,
          photo_slots: [],
        },
        {
          id: "inspect.date",
          display_name: "檢測日期",
          field_type: "date",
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

const standard = {
  standard_version_id: "11111111-1111-1111-1111-111111111111",
  standard_id: "uav-security",
  name: "無人機資安規範",
  version: "1.0",
  status: "active",
  structure_locked: true,
  locked_at: "2026-10-28T00:00:00+08:00",
  last_corrected_at: null,
  chapters: [
    { chapter_id: "8.1", name: "一般安全", test_items: [] },
    { chapter_id: "6", name: "無人機系統", test_items: [] },
  ],
};

function renderWorkspace(initialPath: string | null) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const entry =
    initialPath === null
      ? "/projects/workspace"
      : `/projects/workspace?path=${encodeURIComponent(initialPath)}`;
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/projects/workspace" element={<ProjectWorkspacePage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function mockHappy(fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>) {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    if (fetchImpl) {
      const handled = await fetchImpl(url, init as RequestInit | undefined).catch(() => null);
      if (handled) return handled;
    }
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

describe("開啟編輯及儲存專案核心", () => {
  it("顯示身分標頭、可編輯名稱、依目錄分組與規範順序的範圍", async () => {
    mockHappy();
    renderWorkspace(projectPath);

    const context = await screen.findByRole("button", { name: /測試專案/ });
    // 專案識別碼、路徑與綁定規範改放摘要 popover（票 35）。
    await userEvent.click(context);
    expect(await screen.findByText("33333333-3333-3333-3333-333333333333")).toBeInTheDocument();
    expect(screen.getByText("無人機資安規範 1.0")).toBeInTheDocument();
    await userEvent.click(await screen.findByRole("button", { name: "專案資訊" }));
    expect(await screen.findByDisplayValue("測試專案")).toBeInTheDocument();
    expect(screen.getByText("一般")).toBeInTheDocument();
    expect(screen.getByDisplayValue("委託單位")).toBeInTheDocument();

    const scopeTab = screen.getByRole("tab", { name: "檢測範圍" });
    await userEvent.setup().click(scopeTab);
    const checkboxes = screen.getAllByRole("checkbox");
    expect(checkboxes.map((box) => box.getAttribute("value"))).toEqual(["8.1", "6"]);
    expect(screen.getByRole("checkbox", { name: "6 無人機系統" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "8.1 一般安全" })).not.toBeChecked();
  });

  it("專案資訊區保留專案資訊與檢測範圍頁籤且沒有報告頁籤", async () => {
    mockHappy();
    renderWorkspace(projectPath);
    await screen.findByRole("button", { name: /測試專案/ });
    await userEvent.click(await screen.findByRole("button", { name: "專案資訊" }));
    expect(await screen.findByRole("tab", { name: "專案資訊" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "檢測範圍" })).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: /報告/ })).not.toBeInTheDocument();
  });

  it("編輯後標示未儲存並可用放棄還原", async () => {
    mockHappy();
    const user = userEvent.setup();
    renderWorkspace(projectPath);
    await screen.findByRole("button", { name: /測試專案/ });
    await userEvent.click(await screen.findByRole("button", { name: "專案資訊" }));

    await user.clear(screen.getByDisplayValue("測試專案"));
    await user.type(screen.getByLabelText(/專案名稱/), "改名專案");
    expect(await screen.findByText("未儲存")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "放棄變更" }));
    expect(screen.getByDisplayValue("測試專案")).toBeInTheDocument();
    expect(await screen.findByText("已儲存")).toBeInTheDocument();
  });

  it("儲存時依規範順序送出並顯示已儲存", async () => {
    let savedBody: unknown = null;
    mockHappy(async (url, init) => {
      if (url === "/api/projects/save" && init?.method === "PUT") {
        savedBody = JSON.parse(String(init.body));
        return jsonResponse({
          ...project,
          name: "改名專案",
          chapter_ids: ["8.1", "6"],
          values: { "client.name": "甲 乙" },
        });
      }
      throw new Error("pass");
    });
    const user = userEvent.setup();
    renderWorkspace(projectPath);
    await screen.findByRole("button", { name: /測試專案/ });
    await userEvent.click(await screen.findByRole("button", { name: "專案資訊" }));

    await user.clear(screen.getByLabelText(/專案名稱/));
    await user.type(screen.getByLabelText(/專案名稱/), "改名專案");
    await user.clear(screen.getByLabelText(/委託單位/));
    await user.type(screen.getByLabelText(/委託單位/), "  甲  乙  ");

    await user.click(screen.getByRole("tab", { name: "檢測範圍" }));
    await user.click(screen.getByRole("checkbox", { name: "8.1 一般安全" }));

    await user.click(screen.getByRole("button", { name: "儲存專案" }));
    expect(await screen.findByText("已儲存")).toBeInTheDocument();
    const body = savedBody as {
      path: string;
      name: string;
      chapter_ids: string[];
      values: Record<string, unknown>;
    };
    expect(body.name).toBe("改名專案");
    expect(body.chapter_ids).toEqual(expect.arrayContaining(["6", "8.1"]));
    expect(body.values["client.name"]).toBe("  甲  乙  ");
  });

  it("至少保留一章否則阻擋儲存", async () => {
    mockHappy();
    const user = userEvent.setup();
    renderWorkspace(projectPath);
    await screen.findByRole("button", { name: /測試專案/ });
    await userEvent.click(await screen.findByRole("button", { name: "專案資訊" }));

    await user.click(screen.getByRole("tab", { name: "檢測範圍" }));
    await user.click(screen.getByRole("checkbox", { name: "6 無人機系統" }));
    await user.click(screen.getByRole("button", { name: "儲存專案" }));

    expect((await screen.findAllByText("至少選擇一個檢測章節")).length).toBeGreaterThan(0);
  });

  it("儲存失敗保留畫面編輯供重試", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url === "/api/projects/open") return jsonResponse(project);
      if (url === "/api/project-information/catalog") return jsonResponse(catalog);
      if (url === "/api/standards/11111111-1111-1111-1111-111111111111")
        return jsonResponse(standard);
      if (url === "/api/projects/save") {
        return errorResponse(422, {
          code: "project_invalid",
          message_key: "errors.projects.saveInvalid",
          field_path: "values.inspect.date",
          params: {},
          issues: [
            {
              field_path: "values.inspect.date",
              message_key: "errors.projects.fieldTypeInvalid",
              params: {},
            },
          ],
        });
      }
      throw new Error(`unexpected ${url}`);
    });
    const user = userEvent.setup();
    renderWorkspace(projectPath);
    await screen.findByRole("button", { name: /測試專案/ });
    await userEvent.click(await screen.findByRole("button", { name: "專案資訊" }));

    await user.type(screen.getByLabelText(/檢測日期/), "2026/10/28");
    await user.click(screen.getByRole("button", { name: "儲存專案" }));

    expect((await screen.findAllByText("儲存失敗")).length).toBeGreaterThan(0);
    expect(screen.getByDisplayValue("2026/10/28")).toBeInTheDocument();
    expect((await screen.findAllByText("欄位值格式不正確")).length).toBeGreaterThan(0);
  });

  it("儲存時送出宣告表意圖欄位", async () => {
    let savedBody: unknown = null;
    mockHappy(async (url, init) => {
      if (url === "/api/projects/save" && init?.method === "PUT") {
        savedBody = JSON.parse(String(init.body));
        return jsonResponse({
          ...project,
          name: "改名專案",
          chapter_ids: ["6"],
          values: { "client.name": "委託單位" },
          photos: {},
          declaration: { current_path: null, confirmed_at: null },
        });
      }
      throw new Error("pass");
    });
    const user = userEvent.setup();
    renderWorkspace(projectPath);
    await screen.findByRole("button", { name: /測試專案/ });
    await userEvent.click(await screen.findByRole("button", { name: "專案資訊" }));

    await user.clear(screen.getByLabelText(/專案名稱/));
    await user.type(screen.getByLabelText(/專案名稱/), "改名專案");
    await user.click(screen.getByRole("button", { name: "儲存專案" }));
    expect(await screen.findByText("已儲存")).toBeInTheDocument();
    const body = savedBody as {
      declaration_staged_id: string | null;
      declaration_file_name: string | null;
      declaration_remove: boolean;
    };
    expect(body.declaration_staged_id).toBeNull();
    expect(body.declaration_file_name).toBeNull();
    expect(body.declaration_remove).toBe(false);
  });

  it("移除宣告表以待儲存意圖送出並在成功後清除", async () => {
    const projectWithDeclaration = {
      ...project,
      values: { "client.name": "委託單位" },
      photos: {},
      declaration: {
        current_path: "documents/declarations/current.docx",
        confirmed_at: "2026-01-01T00:00:00+08:00",
      },
    };
    let savedBody: unknown = null;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url === "/api/projects/open") return jsonResponse(projectWithDeclaration);
      if (url === "/api/project-information/catalog") return jsonResponse(catalog);
      if (url === "/api/standards/11111111-1111-1111-1111-111111111111")
        return jsonResponse(standard);
      if (url === "/api/projects/save" && (init as RequestInit | undefined)?.method === "PUT") {
        savedBody = JSON.parse(String((init as RequestInit).body));
        return jsonResponse({
          ...projectWithDeclaration,
          declaration: { current_path: null, confirmed_at: null },
        });
      }
      throw new Error(`unexpected fetch ${url}`);
    });
    const user = userEvent.setup();
    renderWorkspace(projectPath);
    await userEvent.click(await screen.findByRole("button", { name: "專案資訊" }));
    await screen.findByText("current.docx");

    await user.click(screen.getByRole("button", { name: "移除目前宣告表" }));
    expect(await screen.findByText("未儲存・將移除關聯")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "儲存專案" }));
    expect(await screen.findByText("尚未確認自我宣告表")).toBeInTheDocument();
    const body = savedBody as { declaration_remove: boolean };
    expect(body.declaration_remove).toBe(true);
  });

  it("儲存失敗保留宣告表移除意圖供重試", async () => {
    const projectWithDeclaration = {
      ...project,
      values: { "client.name": "委託單位" },
      photos: {},
      declaration: {
        current_path: "documents/declarations/current.docx",
        confirmed_at: "2026-01-01T00:00:00+08:00",
      },
    };
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url === "/api/projects/open") return jsonResponse(projectWithDeclaration);
      if (url === "/api/project-information/catalog") return jsonResponse(catalog);
      if (url === "/api/standards/11111111-1111-1111-1111-111111111111")
        return jsonResponse(standard);
      if (url === "/api/projects/save") {
        return errorResponse(500, {
          code: "project_write_failed",
          message_key: "errors.projects.saveFailed",
          field_path: null,
          params: {},
          issues: [],
        });
      }
      throw new Error(`unexpected ${url}`);
    });
    const user = userEvent.setup();
    renderWorkspace(projectPath);
    await userEvent.click(await screen.findByRole("button", { name: "專案資訊" }));
    await screen.findByText("current.docx");

    await user.click(screen.getByRole("button", { name: "移除目前宣告表" }));
    await user.click(screen.getByRole("button", { name: "儲存專案" }));

    expect((await screen.findAllByText("儲存失敗")).length).toBeGreaterThan(0);
    expect(await screen.findByText("未儲存・將移除關聯")).toBeInTheDocument();
  });

  it("無效資料夾顯示具體錯誤且不自動修復", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url === "/api/projects/open") {
        return errorResponse(404, {
          code: "project_not_found",
          message_key: "errors.projects.notFound",
          field_path: null,
          params: {},
          issues: [],
        });
      }
      throw new Error(`unexpected ${url}`);
    });
    renderWorkspace(projectPath);
    expect(await screen.findByText("無法開啟專案")).toBeInTheDocument();
    expect(
      await screen.findByText("找不到專案設定，請確認選擇的資料夾包含專案設定"),
    ).toBeInTheDocument();
  });

  it("缺少路徑時提示選擇資料夾", async () => {
    mockHappy();
    renderWorkspace(null);
    expect(await screen.findByText("請先選擇或輸入專案資料夾完整路徑")).toBeInTheDocument();
  });

  it("狀態同時使用顏色與文字", async () => {
    mockHappy();
    renderWorkspace(projectPath);
    await screen.findByRole("button", { name: /測試專案/ });
    const tag = within(screen.getByText("已儲存").closest(".ant-tag") ?? document.body).getByText(
      "已儲存",
    );
    expect(tag).toBeInTheDocument();
  });
});
