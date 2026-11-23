import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import "../i18n";
import { HomePage } from "./HomePage";

function jsonResponse(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body } as Response;
}

function errorResponse(status: number, body: unknown): Response {
  return { ok: false, status, json: async () => body } as Response;
}

function renderHome() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(
    [
      { path: "/", element: <HomePage /> },
      { path: "/projects/new", element: <h1>建立專案頁</h1> },
      { path: "/projects/workspace", element: <h1>專案工作區</h1> },
    ],
    { initialEntries: ["/"] },
  );
  return render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("首頁專案操作", () => {
  it("選取有效資料夾後立即開啟並進入工作區", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url === "/api/health") return jsonResponse({ status: "ok", version: "0.1.0" });
      if (url === "/api/picker/folder") {
        return jsonResponse({ status: "selected", path: "C:\\projects\\測試專案" });
      }
      if (url === "/api/projects/open" && init?.method === "POST") {
        return jsonResponse({ path: "C:\\projects\\測試專案" });
      }
      throw new Error(`unexpected ${url}`);
    });
    const user = userEvent.setup();
    renderHome();

    await user.click(screen.getByRole("button", { name: "開啟專案" }));

    expect(await screen.findByRole("heading", { name: "專案工作區" })).toBeInTheDocument();
    expect(globalThis.fetch).toHaveBeenCalledWith(
      "/api/projects/open",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ path: "C:\\projects\\測試專案" }),
      }),
    );
  });

  it("選擇及開啟期間顯示等待狀態並停用建立操作", async () => {
    let resolvePicker!: (response: Response) => void;
    let resolveOpen!: (response: Response) => void;
    const pickerResponse = new Promise<Response>((resolve) => {
      resolvePicker = resolve;
    });
    const openResponse = new Promise<Response>((resolve) => {
      resolveOpen = resolve;
    });
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url === "/api/health") return jsonResponse({ status: "ok", version: "0.1.0" });
      if (url === "/api/picker/folder") return pickerResponse;
      if (url === "/api/projects/open") return openResponse;
      throw new Error(`unexpected ${url}`);
    });
    const user = userEvent.setup();
    renderHome();

    await user.click(screen.getByRole("button", { name: "開啟專案" }));
    expect(screen.getByRole("button", { name: /正在選擇資料夾/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: "建立專案" })).toBeDisabled();

    resolvePicker(jsonResponse({ status: "selected", path: "C:\\projects\\測試專案" }));
    expect(await screen.findByRole("button", { name: /正在開啟專案/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: "建立專案" })).toBeDisabled();

    resolveOpen(jsonResponse({ path: "C:\\projects\\測試專案" }));
    expect(await screen.findByRole("heading", { name: "專案工作區" })).toBeInTheDocument();
  });

  it("取消資料夾選擇後留在首頁且不顯示錯誤", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url === "/api/health") return jsonResponse({ status: "ok", version: "0.1.0" });
      if (url === "/api/picker/folder") return jsonResponse({ status: "canceled", path: null });
      throw new Error(`unexpected ${url}`);
    });
    const user = userEvent.setup();
    renderHome();

    await user.click(screen.getByRole("button", { name: "開啟專案" }));

    expect(screen.getByRole("heading", { name: "系統首頁" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("專案驗證失敗時在首頁顯示具體錯誤", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url === "/api/health") return jsonResponse({ status: "ok", version: "0.1.0" });
      if (url === "/api/picker/folder") {
        return jsonResponse({ status: "selected", path: "C:\\projects\\空資料夾" });
      }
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
    renderHome();

    await user.click(screen.getByRole("button", { name: "開啟專案" }));

    expect(
      await screen.findByText("找不到專案設定，請確認選擇的資料夾包含專案設定"),
    ).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "系統首頁" })).toBeInTheDocument();
  });

  it("選擇器忙碌時在首頁顯示錯誤", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url === "/api/health") return jsonResponse({ status: "ok", version: "0.1.0" });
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
    renderHome();

    await user.click(screen.getByRole("button", { name: "開啟專案" }));

    expect(await screen.findByText("另一個選擇視窗已開啟，請先完成或取消")).toBeInTheDocument();
  });

  it("建立專案按鈕進入建立頁", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse({ status: "ok", version: "0.1.0" }),
    );
    const user = userEvent.setup();
    renderHome();

    await user.click(screen.getByRole("button", { name: "建立專案" }));

    expect(await screen.findByRole("heading", { name: "建立專案頁" })).toBeInTheDocument();
  });
});
