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
  it("在首頁顯示兩個專案操作，並在標頭顯示三個管理入口", () => {
    mockHealth({ ok: true, body: { status: "ok", version: "0.1.0" } });
    renderApp();

    const navigation = screen.getByRole("navigation", { name: "主要功能" });
    expect(
      within(navigation)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["開啟專案", "建立專案"]);

    const management = screen.getByRole("navigation", { name: "系統管理" });
    expect(
      within(management)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual(["檢測規範管理", "專案資訊設定", "檢測工具管理"]);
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

  it("管理入口標示目前所在位置", () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      const body = url === "/api/standards" ? { groups: [] } : { status: "ok", version: "0.1.0" };
      return { ok: true, json: async () => body } as Response;
    });
    renderApp("/standards");

    expect(screen.getByRole("link", { name: "檢測規範管理" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.queryByRole("link", { name: "回首頁" })).not.toBeInTheDocument();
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
