import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import "../i18n";
import { ProjectToolsTab } from "./ProjectToolsTab";

function jsonResponse(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body } as Response;
}

function errorResponse(status: number, body: unknown): Response {
  return { ok: false, status, json: async () => body } as Response;
}

const projectToolsBody = {
  tools: [
    {
      tool_id: "tool-1",
      source_tool_id: null,
      name: "Wireshark",
      version: "4.4.5",
      test_item_ids: ["6.1.1"],
    },
    {
      tool_id: "tool-2",
      source_tool_id: "src-nmap",
      name: "Nmap",
      version: "7.95",
      test_item_ids: ["6.1.1", "6.1.2"],
    },
  ],
};

const workspaceBody = {
  project_id: "project-1",
  standard_version_id: "standard-1",
  chapter_ids: ["6"],
  chapters: [
    {
      chapter_id: "6",
      name: "無人機系統",
      test_items: [
        { test_item_id: "6.1.1", name: "機體盤查", targets: ["UAV"], mode: null, works: [] },
        {
          test_item_id: "6.1.2",
          name: "地面站盤查",
          targets: ["UAV", "GCS"],
          mode: "separate",
          works: [],
        },
      ],
    },
  ],
};

const globalToolsBody = {
  tools: [
    { tool_id: "src-wireshark", name: "Wireshark", active: true, versions: ["4.4.5", "4.4.6"] },
    { tool_id: "src-burp", name: "burp suite", active: true, versions: ["2026.1"] },
    { tool_id: "src-nmap", name: "Nmap", active: true, versions: ["7.95"] },
  ],
};

type Handlers = {
  posts?: Record<string, unknown>[];
  puts?: Record<string, unknown>[];
  onPost?: (body: Record<string, unknown>) => Response;
  onPut?: (body: Record<string, unknown>) => Response;
  onDelete?: () => Response;
};

function mockFetch(handlers: Handlers = {}): void {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    if (url.includes("/api/inspection-work/workspace")) {
      return jsonResponse(workspaceBody);
    }
    if (url.includes("/api/tools")) {
      return jsonResponse(globalToolsBody);
    }
    if (url.includes("/api/inspection-tools/project") && method === "POST") {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      handlers.posts?.push(body);
      if (handlers.onPost) {
        return handlers.onPost(body);
      }
      return jsonResponse({
        tool_id: "tool-new",
        source_tool_id: body["source_tool_id"] ?? null,
        name: String(body["name"] ?? "New Tool"),
        version: String(body["version"] ?? "1.0"),
        test_item_ids: [body["test_item_id"]],
      });
    }
    if (url.includes("/api/inspection-tools/project/") && method === "PUT") {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      handlers.puts?.push(body);
      if (handlers.onPut) {
        return handlers.onPut(body);
      }
      return jsonResponse({
        tool_id: "tool-1",
        source_tool_id: null,
        name: body["name"],
        version: body["version"],
        test_item_ids: ["6.1.1"],
      });
    }
    if (url.includes("/api/inspection-tools/project/") && method === "DELETE") {
      if (handlers.onDelete) {
        return handlers.onDelete();
      }
      return { ok: true, status: 204, json: async () => ({}) } as Response;
    }
    if (url.includes("/api/inspection-tools/project")) {
      return jsonResponse(projectToolsBody);
    }
    throw new Error(`unexpected ${url}`);
  });
}

function renderTab(props: { currentTestItemId?: string | null } = {}) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <ProjectToolsTab
        projectPath="C:\projects\測試專案"
        currentTestItemId={props.currentTestItemId ?? null}
      />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("專案工具頁籤", () => {
  it("列出本案工具並顯示來源與可用測項", async () => {
    mockFetch();
    renderTab();

    expect(await screen.findByText("Wireshark")).toBeInTheDocument();
    expect(screen.getByText("Nmap")).toBeInTheDocument();
    expect(screen.getByText("4.4.5")).toBeInTheDocument();
    expect(screen.getByText("專案專屬")).toBeInTheDocument();
    expect(screen.getByText("來自全域清單")).toBeInTheDocument();
    expect(screen.getByText("機體盤查")).toBeInTheDocument();
    expect(screen.getByText("機體盤查、地面站盤查")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "編輯" })).toHaveLength(2);
  });

  it("從全域清單加入最新名稱與版本並帶入當下測項", async () => {
    const posts: Record<string, unknown>[] = [];
    mockFetch({ posts });
    const user = userEvent.setup();
    renderTab({ currentTestItemId: "6.1.2" });

    const search = await screen.findByPlaceholderText("輸入工具名稱搜尋");
    expect(await screen.findByText("6.1.2 地面站盤查")).toBeInTheDocument();
    await user.type(search, "burp");

    const add = await screen.findByRole("button", { name: "加入" });
    await user.click(add);
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toMatchObject({
      path: "C:\\projects\\測試專案",
      test_item_id: "6.1.2",
      source_tool_id: "src-burp",
    });
    expect(posts[0]).not.toHaveProperty("name");
  });

  it("已在該測項的全域工具顯示已加入且不可重複加入", async () => {
    mockFetch();
    const user = userEvent.setup();
    renderTab({ currentTestItemId: "6.1.1" });

    const search = await screen.findByPlaceholderText("輸入工具名稱搜尋");
    await user.type(search, "nmap");

    expect(await screen.findByRole("button", { name: "已加入" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "已加入" })).toBeInTheDocument();
  });

  it("建立專案專屬工具並在空白名稱時就地顯示錯誤", async () => {
    const posts: Record<string, unknown>[] = [];
    mockFetch({
      posts,
      onPost: (body) => {
        if (!String(body["name"] ?? "").trim()) {
          return errorResponse(422, {
            code: "inspection_project_tool_invalid",
            message_key: "errors.inspectionTools.nameRequired",
            field_path: "name",
            params: {},
            issues: [
              {
                field_path: "name",
                message_key: "errors.inspectionTools.nameRequired",
                params: {},
              },
            ],
          });
        }
        return jsonResponse({
          tool_id: "tool-local",
          source_tool_id: null,
          name: body["name"],
          version: body["version"],
          test_item_ids: [body["test_item_id"]],
        });
      },
    });
    const user = userEvent.setup();
    renderTab({ currentTestItemId: "6.1.1" });

    const create = await screen.findByRole("button", { name: "建立" });
    await user.click(create);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveAttribute("data-field-path", "name");
    expect(alert).toHaveTextContent("請填寫工具名稱");

    await user.type(screen.getByPlaceholderText("例如 Wireshark"), "Aircrack-ng");
    await user.type(screen.getByPlaceholderText("例如 4.4.5"), "1.7");
    await user.click(create);

    await waitFor(() => expect(posts).toHaveLength(2));
    expect(posts[1]).toMatchObject({
      path: "C:\\projects\\測試專案",
      test_item_id: "6.1.1",
      name: "Aircrack-ng",
      version: "1.7",
    });
    expect(posts[1]).not.toHaveProperty("source_tool_id");
  });

  it("同工具不同版本被阻擋並引導修改既有工具", async () => {
    const posts: Record<string, unknown>[] = [];
    mockFetch({
      posts,
      onPost: () =>
        errorResponse(409, {
          code: "inspection_project_tool_version_conflict",
          message_key: "errors.inspectionTools.projectVersionConflict",
          field_path: null,
          params: {},
          issues: [
            {
              field_path: "tools.tool-1",
              message_key: "errors.inspectionTools.projectVersionReference",
              params: { name: "Wireshark", version: "4.4.5" },
            },
          ],
        }),
    });
    const user = userEvent.setup();
    renderTab({ currentTestItemId: "6.1.2" });

    const search = await screen.findByPlaceholderText("輸入工具名稱搜尋");
    await user.type(search, "wireshark");
    await user.click(await screen.findByRole("button", { name: "加入" }));

    expect(
      await screen.findByText("同一專案的同一工具只能保存一個版本，請修改既有工具的版本"),
    ).toBeInTheDocument();
    expect(await screen.findByText("既有工具：Wireshark／4.4.5")).toBeInTheDocument();
  });

  it("刪除仍被使用的工具會列出引用位置並保留工具", async () => {
    mockFetch({
      onDelete: () =>
        errorResponse(409, {
          code: "inspection_project_tool_in_use",
          message_key: "errors.inspectionTools.projectInUse",
          field_path: null,
          params: {},
          issues: [
            {
              field_path: "works.6.1.1.UAV",
              message_key: "errors.inspectionTools.usedReference",
              params: { testItem: "機體盤查", target: "UAV" },
            },
          ],
        }),
    });
    const user = userEvent.setup();
    renderTab();

    await screen.findByText("Wireshark");
    await user.click(screen.getAllByRole("button", { name: "刪除" })[0]!);
    await user.click(await screen.findByRole("button", { name: "確認刪除" }));

    expect(
      await screen.findByText("下列作業仍使用此工具，請先改選其他工具或選擇未使用工具（N/A）"),
    ).toBeInTheDocument();
    expect(await screen.findByText("機體盤查／UAV")).toBeInTheDocument();
    expect(screen.getByText("Wireshark")).toBeInTheDocument();
  });

  it("修改被已完成作業使用的工具時在 Modal 內列出需重新開啟的作業", async () => {
    const puts: Record<string, unknown>[] = [];
    mockFetch({
      puts,
      onPut: () =>
        errorResponse(409, {
          code: "inspection_project_tool_completed_works",
          message_key: "errors.inspectionTools.projectCompletedWorks",
          field_path: null,
          params: {},
          issues: [
            {
              field_path: "works.6.1.1.UAV",
              message_key: "errors.inspectionTools.completedReference",
              params: { testItem: "機體盤查", target: "UAV" },
            },
          ],
        }),
    });
    const user = userEvent.setup();
    renderTab();

    await screen.findByText("Wireshark");
    await user.click(screen.getAllByRole("button", { name: "編輯" })[0]!);

    const dialog = await screen.findByRole("dialog");
    await user.clear(within(dialog).getByLabelText("工具名稱"));
    await user.type(within(dialog).getByLabelText("工具名稱"), "Wireshark Pro");
    await user.click(within(dialog).getByRole("button", { name: "儲存變更" }));

    expect(
      await within(dialog).findByText("下列已完成作業仍使用此工具，請先重新開啟這些作業"),
    ).toBeInTheDocument();
    expect(await within(dialog).findByText("機體盤查／UAV")).toBeInTheDocument();
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]).toMatchObject({ path: "C:\\projects\\測試專案", name: "Wireshark Pro" });
  });
});
