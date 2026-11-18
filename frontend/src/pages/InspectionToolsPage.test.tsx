import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import "../i18n";
import { InspectionToolsPage } from "./InspectionToolsPage";

type ToolBody = {
  tool_id: string;
  name: string;
  active: boolean;
  versions: string[];
};

function jsonResponse(body: unknown, status = 200): Response {
  return { ok: status < 300, status, json: async () => body } as Response;
}

function errorBody(
  messageKey: string,
  fieldPath: string | null = null,
  issues: unknown[] = [],
): unknown {
  return {
    code: "error",
    message_key: messageKey,
    field_path: fieldPath,
    params: {},
    issues,
  };
}

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={["/inspection-tools"]}>
        <InspectionToolsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("檢測工具管理", () => {
  it("依後端順序顯示工具清單、狀態與版本歷史", async () => {
    const tools: ToolBody[] = [
      { tool_id: "t1", name: "burp suite", active: false, versions: ["2026.1"] },
      { tool_id: "t2", name: "Nmap", active: true, versions: ["7.95"] },
      {
        tool_id: "t3",
        name: "Wireshark",
        active: true,
        versions: ["4.4.5", "4.4.6"],
      },
    ];
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse({ tools }));

    renderPage();

    expect(await screen.findByText("burp suite")).toBeInTheDocument();
    const rows = screen.getAllByRole("row");
    expect(rows[1]).toHaveTextContent("burp suite");
    expect(rows[1]).toHaveTextContent("停用");
    expect(rows[2]).toHaveTextContent("Nmap");
    expect(rows[2]).toHaveTextContent("啟用");
    expect(rows[2]).toHaveTextContent("7.95");
    expect(rows[3]).toHaveTextContent("Wireshark");
    const cells = within(rows[3]).getAllByRole("cell");
    expect(cells[1]).toHaveTextContent("4.4.6");
    expect(cells[3]).toHaveTextContent("4.4.5");
    expect(cells[3]).toHaveTextContent("4.4.6");
  });

  it("新增工具送出名稱與版本並顯示新項目", async () => {
    const stored: ToolBody[] = [
      { tool_id: "t1", name: "Nmap", active: true, versions: ["7.95"] },
    ];
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input, init) => {
        const url = String(input);
        if (url === "/api/tools" && (!init?.method || init.method === "GET")) {
          return jsonResponse({ tools: stored });
        }
        if (url === "/api/tools" && init?.method === "POST") {
          const body = JSON.parse(String(init.body)) as { name: string; version: string };
          stored.push({
            tool_id: "created",
            name: body.name,
            active: true,
            versions: [body.version],
          });
          return jsonResponse(
            {
              tool_id: "created",
              name: body.name,
              active: true,
              versions: [body.version],
            },
            201,
          );
        }
        return jsonResponse({});
      });
    const user = userEvent.setup();

    renderPage();

    await user.type(await screen.findByLabelText("工具名稱"), "Wireshark");
    await user.type(screen.getByLabelText("版本"), "4.4.5");
    await user.click(screen.getByRole("button", { name: "建立" }));

    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          (call) =>
            String(call[0]) === "/api/tools" && call[1]?.method === "POST",
        ),
      ).toBe(true),
    );
    const post = fetchMock.mock.calls.find(
      (call) => String(call[0]) === "/api/tools" && call[1]?.method === "POST",
    );
    expect(JSON.parse(String(post?.[1]?.body))).toEqual({
      name: "Wireshark",
      version: "4.4.5",
    });
    expect(await screen.findByText("Wireshark")).toBeInTheDocument();
    expect(screen.getByLabelText("工具名稱")).toHaveValue("");
  });

  it("名稱重複時在名稱欄位顯示錯誤", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url === "/api/tools" && (!init?.method || init.method === "GET")) {
        return jsonResponse({ tools: [] });
      }
      return jsonResponse(errorBody("errors.inspectionTools.nameConflict", "name"), 409);
    });
    const user = userEvent.setup();

    renderPage();

    await user.type(await screen.findByLabelText("工具名稱"), "Nmap");
    await user.type(screen.getByLabelText("版本"), "7.96");
    await user.click(screen.getByRole("button", { name: "建立" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveAttribute("data-field-path", "name");
    expect(alert).toHaveTextContent("相同名稱的工具已存在（含已停用），請改用其他名稱");
  });

  it("停用工具時送出啟用狀態切換", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(
        jsonResponse({
          tools: [{ tool_id: "t2", name: "Wireshark", active: true, versions: ["4.4.5"] }],
        }),
      );
    const user = userEvent.setup();

    renderPage();

    const row = (await screen.findByText("Wireshark")).closest("tr");
    expect(row).not.toBeNull();
    await user.click(within(row as HTMLElement).getByRole("button", { name: "停用" }));

    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          (call) =>
            String(call[0]) === "/api/tools/t2/deactivate" &&
            call[1]?.method === "POST",
        ),
      ).toBe(true),
    );
  });

  it("刪除仍被規範引用的工具時列出引用位置", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input, init) => {
        const url = String(input);
        if (url === "/api/tools/t1" && init?.method === "DELETE") {
          return jsonResponse(
            errorBody("errors.inspectionTools.inUse", null, [
              {
                field_path: "standards.svid.6.6.1.1",
                message_key: "errors.inspectionTools.reference",
                params: {
                  standard: "無人機資安規範",
                  chapter: "無人機系統",
                  testItem: "機體盤查",
                },
              },
            ]),
            409,
          );
        }
        if (url === "/api/tools" && (!init?.method || init.method === "GET")) {
          return jsonResponse({
            tools: [{ tool_id: "t1", name: "Wireshark", active: true, versions: ["4.4.5"] }],
          });
        }
        return jsonResponse({});
      });
    const user = userEvent.setup();

    renderPage();

    const row = (await screen.findByText("Wireshark")).closest("tr");
    await user.click(within(row as HTMLElement).getByRole("button", { name: "刪除" }));
    await user.click(await screen.findByRole("button", { name: "確認刪除" }));

    expect(
      await screen.findByText("此工具仍被下列規範測項引用，請先從測項移除關聯"),
    ).toBeInTheDocument();
    expect(
      await screen.findByText("無人機資安規範／無人機系統／機體盤查"),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          (call) => String(call[0]) === "/api/tools/t1" && call[1]?.method === "DELETE",
        ),
      ).toBe(true),
    );
  });

  it("清單為空時顯示尚無檢測工具", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse({ tools: [] }));

    renderPage();

    expect(await screen.findByText("尚無檢測工具")).toBeInTheDocument();
  });
});
