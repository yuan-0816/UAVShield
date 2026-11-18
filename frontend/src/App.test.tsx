import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import "./i18n";
import { appRoutes } from "./routes";

function renderApp(initialPath = "/") {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const router = createMemoryRouter(appRoutes, { initialEntries: [initialPath] });

  return render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

function mockHealth(response: { ok: boolean; body?: unknown }) {
  vi.spyOn(globalThis, "fetch").mockResolvedValue({
    ok: response.ok,
    json: async () => response.body ?? {},
  } as Response);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("系統首頁", () => {
  it("以繁體中文顯示五個功能入口", () => {
    mockHealth({ ok: true, body: { status: "ok", version: "0.1.0" } });
    renderApp();

    const navigation = screen.getByRole("navigation", { name: "主要功能" });
    const links = within(navigation).getAllByRole("link");

    expect(links.map((link) => link.textContent)).toEqual([
      "建立專案",
      "開啟專案",
      "檢測規範管理",
      "專案資訊設定",
      "檢測工具管理",
    ]);
    expect(document.title).toBe("UAVShield");
  });

  it("點選入口後進入對應工作區", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      const body = url === "/api/standards" ? { groups: [] } : { status: "ok", version: "0.1.0" };
      return { ok: true, json: async () => body } as Response;
    });
    const user = userEvent.setup();
    renderApp();

    await user.click(screen.getByRole("link", { name: "檢測規範管理" }));

    expect(await screen.findByRole("heading", { name: "檢測規範管理" })).toBeInTheDocument();
  });

  it("後端可用時以文字顯示正常狀態", async () => {
    mockHealth({ ok: true, body: { status: "ok", version: "0.1.0" } });
    renderApp();

    expect(await screen.findByText("正常")).toBeInTheDocument();
  });

  it("後端無法連線時以文字顯示離線狀態", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("connection refused"));
    renderApp();

    expect(await screen.findByText("無法連線")).toBeInTheDocument();
  });
});
