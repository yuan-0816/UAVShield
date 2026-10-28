import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import "../i18n";
import { ProjectOpenPage } from "./ProjectOpenPage";
import { ProjectWorkspacePage } from "./ProjectWorkspacePage";

function jsonResponse(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body } as Response;
}

function errorResponse(status: number, body: unknown): Response {
  return { ok: false, status, json: async () => body } as Response;
}

function renderOpen() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={["/projects/open"]}>
        <Routes>
          <Route path="/projects/open" element={<ProjectOpenPage />} />
          <Route path="/projects/workspace" element={<ProjectWorkspacePage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("開啟專案", () => {
  it("手動輸入路徑成功後進入工作區", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url === "/api/projects/open" && init?.method === "POST") {
        return jsonResponse({
          project_id: "33333333-3333-3333-3333-333333333333",
          name: "測試專案",
          path: "C:\\projects\\測試專案",
          standard_id: "uav-security",
          standard_version: "1.0",
          standard_version_id: "11111111-1111-1111-1111-111111111111",
          chapter_ids: ["6"],
          values: {},
        });
      }
      if (url === "/api/project-information/catalog") {
        return jsonResponse({ groups: [] });
      }
      if (url === "/api/standards/11111111-1111-1111-1111-111111111111") {
        return jsonResponse({
          standard_version_id: "11111111-1111-1111-1111-111111111111",
          standard_id: "uav-security",
          name: "無人機資安規範",
          version: "1.0",
          status: "active",
          structure_locked: true,
          locked_at: null,
          last_corrected_at: null,
          chapters: [{ chapter_id: "6", name: "無人機系統", test_items: [] }],
        });
      }
      throw new Error(`unexpected ${url}`);
    });
    const user = userEvent.setup();
    renderOpen();

    await user.type(
      screen.getByPlaceholderText("請選擇或輸入包含專案設定的資料夾完整路徑"),
      "C:\\projects\\測試專案",
    );
    await user.click(screen.getByRole("button", { name: "開啟專案" }));

    expect(await screen.findByText("33333333-3333-3333-3333-333333333333")).toBeInTheDocument();
  });

  it("無效資料夾顯示具體錯誤", async () => {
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
    const user = userEvent.setup();
    renderOpen();

    await user.type(
      screen.getByPlaceholderText("請選擇或輸入包含專案設定的資料夾完整路徑"),
      "C:\\projects\\空資料夾",
    );
    await user.click(screen.getByRole("button", { name: "開啟專案" }));

    expect(
      await screen.findByText("找不到專案設定，請確認選擇的資料夾包含專案設定"),
    ).toBeInTheDocument();
  });

  it("選擇器忙碌有明確文字", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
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
    renderOpen();

    await user.click(screen.getByRole("button", { name: "選擇資料夾" }));
    expect(await screen.findByText("另一個選擇視窗已開啟，請先完成或取消")).toBeInTheDocument();
  });
});
