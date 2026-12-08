import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMemoryRouter, Link, Outlet, RouterProvider } from "react-router-dom";

import "../i18n";
import type { InspectionWorkTarget } from "../api/inspectionWork";
import { NavigationGuard } from "../components/NavigationGuard";
import { UnsavedChangesProvider } from "../unsavedChanges";
import { ProjectInspectionWorkTab } from "./ProjectInspectionWorkTab";

function jsonResponse(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body } as Response;
}

function errorResponse(status: number, body: unknown): Response {
  return { ok: false, status, json: async () => body } as Response;
}

const workspaceBody = {
  project_id: "project-1",
  standard_version_id: "standard-1",
  chapter_ids: ["6"],
  chapters: [
    {
      chapter_id: "6",
      name: "無人機系統",
      test_items: [
        {
          test_item_id: "6.1.1",
          name: "機體盤查",
          targets: ["UAV"],
          mode: null,
          works: [
            {
              target: "UAV",
              work_id: "work-1",
              status: "not_started",
              revision: 0,
              is_active: true,
            },
          ],
        },
        {
          test_item_id: "6.1.2",
          name: "地面站盤查",
          targets: ["UAV", "GCS"],
          mode: "separate",
          works: [
            {
              target: "UAV",
              work_id: "work-2",
              status: "completed",
              revision: 5,
              is_active: true,
            },
            {
              target: "GCS",
              work_id: "work-3",
              status: "in_progress",
              revision: 2,
              is_active: true,
            },
          ],
        },
      ],
    },
  ],
};

function workBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    project_id: "project-1",
    chapter_id: "6",
    test_item_id: "6.1.1",
    target: "UAV",
    work_id: "work-1",
    status: "not_started",
    revision: 0,
    note: "",
    tools_state: "unconfirmed",
    tool_ids: [],
    ...overrides,
  };
}

const projectToolsBody = {
  tools: [
    {
      tool_id: "tool-wireshark",
      source_tool_id: null,
      name: "Wireshark",
      version: "4.4.5",
      test_item_ids: ["6.1.1"],
    },
    {
      tool_id: "tool-burp",
      source_tool_id: null,
      name: "burp suite",
      version: "2026.1",
      test_item_ids: ["6.1.1"],
    },
  ],
};

function renderTab(
  props: {
    onSelectionChange?: (testItemId: string | null, target: InspectionWorkTarget | null) => void;
  } = {},
) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <ProjectInspectionWorkTab
        projectPath="C:\projects\測試專案"
        onSelectionChange={props.onSelectionChange}
      />
    </QueryClientProvider>,
  );
}

function renderTabWithGuard() {
  const router = createMemoryRouter(
    [
      {
        path: "/",
        element: (
          <UnsavedChangesProvider>
            <NavigationGuard />
            <Outlet />
          </UnsavedChangesProvider>
        ),
        children: [
          {
            index: true,
            element: (
              <div>
                <ProjectInspectionWorkTab projectPath="C:\projects\測試專案" />
                <Link to="/home">回首頁</Link>
              </div>
            ),
          },
          { path: "home", element: <h1>首頁</h1> },
        ],
      },
    ],
    { initialEntries: ["/"] },
  );
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

/** 右欄預設停在素材頁籤；工具、判定、備註與期間在其他頁籤。 */
async function showOtherPanel(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("tab", { name: "其他" }));
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("檢測作業頁籤", () => {
  it("依章節顯示測項與目前啟用作業狀態", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/api/inspection-work/workspace")) {
        return jsonResponse(workspaceBody);
      }
      throw new Error(`unexpected ${url}`);
    });
    const user = userEvent.setup();
    renderTab();

    expect(await screen.findByRole("button", { name: "6 無人機系統" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "6 無人機系統" }));
    expect(await screen.findByText("機體盤查")).toBeInTheDocument();
    expect(screen.getByText("UAV 未開始")).toBeInTheDocument();
    expect(screen.getByText("UAV 已完成")).toBeInTheDocument();
    expect(screen.getByText("GCS 進行中")).toBeInTheDocument();
    expect(screen.getByText("請選擇一個測項以載入檢測作業")).toBeInTheDocument();
  });

  it("頁首以單一標題呈現測項編號、名稱與對象，不再顯示眉列或獨立名稱", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/api/inspection-work/workspace")) {
        return jsonResponse(workspaceBody);
      }
      if (url.includes("/api/inspection-work/work")) {
        return jsonResponse(workBody({ note: "", revision: 3 }));
      }
      throw new Error(`unexpected ${url}`);
    });
    const user = userEvent.setup();
    renderTab();

    await user.click(await screen.findByRole("button", { name: "6 無人機系統" }));
    await user.click(await screen.findByRole("button", { name: /機體盤查/ }));
    await showOtherPanel(user);

    const header = document.querySelector(".inspection-work-header");
    expect(header).toBeInstanceOf(HTMLElement);
    if (!(header instanceof HTMLElement)) return;
    const heading = within(header).getByRole("heading", { level: 2 });
    expect(heading).toHaveTextContent("測項 6.1.1 機體盤查・UAV");
    expect(heading).toHaveAttribute("title", "測項 6.1.1 機體盤查・UAV");
    expect(header.querySelector(".inspection-work-header__eyebrow")).toBeNull();
    expect(within(header).queryByText("檢測作業")).toBeNull();
    expect(within(header).getAllByText(/機體盤查/)).toHaveLength(1);
    expect(within(header).queryByText("機體盤查", { selector: "p" })).toBeNull();
    expect(within(header).getByText("已儲存")).toBeInTheDocument();
    // 欄位管理已移到右欄第三顆頁籤；單一對象作業沒有複製來源時，
    // 頁首不再留下一個空無一物的「更多」選單。
    expect(within(header).queryByRole("button", { name: "作業更多操作" })).toBeNull();
    expect(screen.queryByText("管理欄位")).toBeNull();
  });

  it("選擇測項後載入作業並修改備註送出保存", async () => {
    const putBodies: Record<string, unknown>[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes("/api/inspection-work/workspace")) {
        return jsonResponse(workspaceBody);
      }
      if (url.includes("/api/inspection-work/work") && init?.method === "PUT") {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        putBodies.push(body);
        return jsonResponse(workBody({ note: String(body["note"]), revision: 4 }));
      }
      if (url.includes("/api/inspection-work/work")) {
        return jsonResponse(workBody({ note: "既有備註", revision: 3 }));
      }
      throw new Error(`unexpected ${url}`);
    });
    const user = userEvent.setup();
    renderTab();

    await user.click(await screen.findByRole("button", { name: "6 無人機系統" }));
    await user.click(await screen.findByRole("button", { name: /機體盤查/ }));
    await showOtherPanel(user);
    const input = await screen.findByPlaceholderText("輸入本作業的備註");
    expect(input).toHaveValue("既有備註");
    // revision 收斂為儲存狀態標籤的輔助說明，不在作業區頂端顯示技術文字。
    expect(screen.queryByText(/作業版本/)).not.toBeInTheDocument();
    expect(screen.getByTitle("作業版本 3，每次成功保存後自動更新")).toBeInTheDocument();

    await user.clear(input);
    await user.type(input, "新的紀錄");
    // 備註是本地草稿：打字只更新輸入框本身，狀態與保存都等失焦（spec.md:346）。
    expect(input).toHaveValue("新的紀錄");
    expect(screen.getByText("已儲存")).toBeInTheDocument();
    expect(putBodies).toHaveLength(0);
    await user.tab();

    expect(await screen.findByText("已儲存")).toBeInTheDocument();
    expect(putBodies).toHaveLength(1);
    expect(putBodies[0]).toMatchObject({
      path: "C:\\projects\\測試專案",
      test_item_id: "6.1.1",
      target: "UAV",
      expected_revision: 3,
      note: "新的紀錄",
    });
    expect(await screen.findByTitle("作業版本 4，每次成功保存後自動更新")).toBeInTheDocument();
    expect(input).toHaveValue("新的紀錄");
  });

  it("保存請求序列化且慢回應不把較新內容標示為已儲存", async () => {
    const putBodies: Record<string, unknown>[] = [];
    const resolvers: Array<(response: Response) => void> = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes("/api/inspection-work/workspace")) {
        return jsonResponse(workspaceBody);
      }
      if (url.includes("/api/inspection-work/work") && init?.method === "PUT") {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        putBodies.push(body);
        if (putBodies.length <= 2) {
          return await new Promise<Response>((resolve) => {
            resolvers.push(resolve);
          });
        }
        return jsonResponse(
          workBody({ note: String(body["note"]), revision: Number(body["expected_revision"]) + 1 }),
        );
      }
      if (url.includes("/api/inspection-work/work")) {
        return jsonResponse(workBody({ note: "", revision: 3 }));
      }
      throw new Error(`unexpected ${url}`);
    });
    const user = userEvent.setup();
    renderTab();

    await user.click(await screen.findByRole("button", { name: "6 無人機系統" }));
    await user.click(await screen.findByRole("button", { name: /機體盤查/ }));
    await showOtherPanel(user);
    const input = await screen.findByPlaceholderText("輸入本作業的備註");

    await user.type(input, "甲");
    await user.tab();
    expect(await screen.findByText("儲存中")).toBeInTheDocument();
    expect(putBodies).toHaveLength(1);
    expect(putBodies[0]).toMatchObject({ expected_revision: 3, note: "甲" });

    await user.clear(input);
    await user.type(input, "甲乙");
    await user.tab();
    expect(await screen.findByText("未儲存")).toBeInTheDocument();
    expect(putBodies).toHaveLength(1);

    resolvers[0]?.(jsonResponse(workBody({ note: "甲", revision: 4 })));
    await waitFor(() => expect(putBodies).toHaveLength(2));
    expect(putBodies[1]).toMatchObject({ expected_revision: 4, note: "甲乙" });
    expect(screen.getByText("儲存中")).toBeInTheDocument();
    expect(screen.queryByText("已儲存")).not.toBeInTheDocument();

    resolvers[1]?.(jsonResponse(workBody({ note: "甲乙", revision: 5 })));
    expect(await screen.findByText("已儲存")).toBeInTheDocument();
    expect(await screen.findByTitle("作業版本 5，每次成功保存後自動更新")).toBeInTheDocument();
    expect(input).toHaveValue("甲乙");
  });

  it("保存失敗後保留內容並可重新儲存成功", async () => {
    const putBodies: Record<string, unknown>[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes("/api/inspection-work/workspace")) {
        return jsonResponse(workspaceBody);
      }
      if (url.includes("/api/inspection-work/work") && init?.method === "PUT") {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        putBodies.push(body);
        if (putBodies.length === 1) {
          return errorResponse(500, {
            code: "inspection_work_write_failed",
            message_key: "errors.inspectionWork.writeFailed",
            field_path: null,
            params: {},
            issues: [],
          });
        }
        return jsonResponse(
          workBody({ note: String(body["note"]), revision: Number(body["expected_revision"]) + 1 }),
        );
      }
      if (url.includes("/api/inspection-work/work")) {
        return jsonResponse(workBody({ note: "", revision: 3 }));
      }
      throw new Error(`unexpected ${url}`);
    });
    const user = userEvent.setup();
    renderTab();

    await user.click(await screen.findByRole("button", { name: "6 無人機系統" }));
    await user.click(await screen.findByRole("button", { name: /機體盤查/ }));
    await showOtherPanel(user);
    const input = await screen.findByPlaceholderText("輸入本作業的備註");
    await user.type(input, "失敗內容");
    await user.tab();

    expect(await screen.findByText("儲存失敗")).toBeInTheDocument();
    expect(await screen.findByText("檢測作業儲存失敗，請確認磁碟狀態後重試")).toBeInTheDocument();
    expect(input).toHaveValue("失敗內容");

    await user.click(screen.getByRole("button", { name: "重新儲存" }));

    expect(await screen.findByText("已儲存")).toBeInTheDocument();
    expect(putBodies).toHaveLength(2);
    expect(putBodies[1]).toMatchObject({ expected_revision: 3, note: "失敗內容" });
    expect(screen.queryByText("儲存失敗")).not.toBeInTheDocument();
  });

  it("保存失敗後的後續編輯累積並在失焦後重新排程保存", async () => {
    const putBodies: Record<string, unknown>[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes("/api/inspection-work/workspace")) {
        return jsonResponse(workspaceBody);
      }
      if (url.includes("/api/inspection-work/work") && init?.method === "PUT") {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        putBodies.push(body);
        if (putBodies.length === 1) {
          return errorResponse(500, {
            code: "inspection_work_write_failed",
            message_key: "errors.inspectionWork.writeFailed",
            field_path: null,
            params: {},
            issues: [],
          });
        }
        return jsonResponse(
          workBody({ note: String(body["note"]), revision: Number(body["expected_revision"]) + 1 }),
        );
      }
      if (url.includes("/api/inspection-work/work")) {
        return jsonResponse(workBody({ note: "", revision: 3 }));
      }
      throw new Error(`unexpected ${url}`);
    });
    const user = userEvent.setup();
    renderTab();

    await user.click(await screen.findByRole("button", { name: "6 無人機系統" }));
    await user.click(await screen.findByRole("button", { name: /機體盤查/ }));
    await showOtherPanel(user);
    const input = await screen.findByPlaceholderText("輸入本作業的備註");
    await user.type(input, "第一次");
    await user.tab();
    expect(await screen.findByText("儲存失敗")).toBeInTheDocument();

    await user.click(input);
    await user.type(input, "累積");
    await user.tab();

    expect(await screen.findByText("已儲存")).toBeInTheDocument();
    expect(putBodies).toHaveLength(2);
    expect(putBodies[1]).toMatchObject({ expected_revision: 3, note: "第一次累積" });
    expect(input).toHaveValue("第一次累積");
  });

  it("有未儲存內容時切換測項會警告", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/api/inspection-work/workspace")) {
        return jsonResponse(workspaceBody);
      }
      if (url.includes("/api/inspection-work/work")) {
        if (url.includes("test_item_id=6.1.2")) {
          return jsonResponse(workBody({ test_item_id: "6.1.2", note: "已完成備註", revision: 5 }));
        }
        return jsonResponse(workBody({ note: "", revision: 3 }));
      }
      throw new Error(`unexpected ${url}`);
    });
    const user = userEvent.setup();
    renderTab();

    await user.click(await screen.findByRole("button", { name: "6 無人機系統" }));
    await user.click(await screen.findByRole("button", { name: /機體盤查/ }));
    await showOtherPanel(user);
    const input = await screen.findByPlaceholderText("輸入本作業的備註");
    await user.type(input, "尚未儲存的內容");

    await user.click(screen.getByRole("button", { name: /地面站盤查/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("尚有未儲存的變更")).toBeInTheDocument();
    expect(screen.getByText("測項 6.1.1 機體盤查・UAV")).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "繼續編輯" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByText("測項 6.1.1 機體盤查・UAV")).toBeInTheDocument();
    expect(input).toHaveValue("尚未儲存的內容");

    await user.click(screen.getByRole("button", { name: /地面站盤查/ }));
    const secondDialog = await screen.findByRole("dialog");
    await user.click(within(secondDialog).getByRole("button", { name: "放棄變更並離開" }));

    expect(await screen.findByText("測項 6.1.2 地面站盤查・UAV")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("保存成功後重新查詢工作區並更新測項狀態", async () => {
    let workspaceCalls = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes("/api/inspection-work/workspace")) {
        workspaceCalls += 1;
        if (workspaceCalls === 1) {
          return jsonResponse(workspaceBody);
        }
        return jsonResponse({
          ...workspaceBody,
          chapters: [
            {
              chapter_id: "6",
              name: "無人機系統",
              test_items: [
                {
                  test_item_id: "6.1.1",
                  name: "機體盤查",
                  targets: ["UAV"],
                  mode: null,
                  works: [
                    {
                      target: "UAV",
                      work_id: "work-1",
                      status: "in_progress",
                      revision: 4,
                      is_active: true,
                    },
                  ],
                },
                {
                  test_item_id: "6.1.2",
                  name: "地面站盤查",
                  targets: ["UAV", "GCS"],
                  mode: "separate",
                  works: [
                    {
                      target: "UAV",
                      work_id: "work-2",
                      status: "completed",
                      revision: 5,
                      is_active: true,
                    },
                    {
                      target: "GCS",
                      work_id: "work-3",
                      status: "in_progress",
                      revision: 2,
                      is_active: true,
                    },
                  ],
                },
              ],
            },
          ],
        });
      }
      if (url.includes("/api/inspection-work/work") && init?.method === "PUT") {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        return jsonResponse(
          workBody({
            note: String(body["note"]),
            revision: Number(body["expected_revision"]) + 1,
            status: "in_progress",
          }),
        );
      }
      if (url.includes("/api/inspection-work/work")) {
        return jsonResponse(workBody({ note: "", revision: 3 }));
      }
      throw new Error(`unexpected ${url}`);
    });
    const user = userEvent.setup();
    renderTab();

    await user.click(await screen.findByRole("button", { name: "6 無人機系統" }));
    await user.click(await screen.findByRole("button", { name: /機體盤查/ }));
    await showOtherPanel(user);
    expect(screen.getByText("UAV 未開始")).toBeInTheDocument();
    const input = await screen.findByPlaceholderText("輸入本作業的備註");
    await user.type(input, "第一筆內容");
    await user.tab();

    expect(await screen.findByText("已儲存")).toBeInTheDocument();
    expect(await screen.findByText("UAV 進行中")).toBeInTheDocument();
    expect(workspaceCalls).toBeGreaterThanOrEqual(2);
  });

  it("未儲存、儲存中或保存失敗時離開專案與重新載入都會警告", async () => {
    const resolvers: Array<(response: Response) => void> = [];
    let putCount = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes("/api/inspection-work/workspace")) {
        return jsonResponse(workspaceBody);
      }
      if (url.includes("/api/inspection-work/work") && init?.method === "PUT") {
        putCount += 1;
        if (putCount === 1) {
          return await new Promise<Response>((resolve) => {
            resolvers.push(resolve);
          });
        }
        return errorResponse(500, {
          code: "inspection_work_write_failed",
          message_key: "errors.inspectionWork.writeFailed",
          field_path: null,
          params: {},
          issues: [],
        });
      }
      if (url.includes("/api/inspection-work/work")) {
        return jsonResponse(workBody({ note: "", revision: 3 }));
      }
      throw new Error(`unexpected ${url}`);
    });
    const user = userEvent.setup();
    renderTabWithGuard();

    await user.click(await screen.findByRole("button", { name: "6 無人機系統" }));
    await user.click(await screen.findByRole("button", { name: /機體盤查/ }));
    await showOtherPanel(user);
    const input = await screen.findByPlaceholderText("輸入本作業的備註");
    await user.type(input, "進行中的內容");
    // 備註在失焦時才提交並排程保存，此後才進入未儲存／儲存中狀態。
    await user.tab();

    const unsavedWarning = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(unsavedWarning);
    expect(unsavedWarning.defaultPrevented).toBe(true);

    await user.click(screen.getByRole("link", { name: "回首頁" }));
    const guard = await screen.findByRole("dialog");
    expect(within(guard).getByText("尚有未儲存的變更")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "首頁" })).not.toBeInTheDocument();
    await user.click(within(guard).getByRole("button", { name: "繼續編輯" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    // 失焦後保存進行中，仍未離開。
    expect(await screen.findByText("儲存中")).toBeInTheDocument();
    const savingWarning = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(savingWarning);
    expect(savingWarning.defaultPrevented).toBe(true);

    resolvers[0]?.(
      errorResponse(500, {
        code: "inspection_work_write_failed",
        message_key: "errors.inspectionWork.writeFailed",
        field_path: null,
        params: {},
        issues: [],
      }),
    );
    expect(await screen.findByText("儲存失敗")).toBeInTheDocument();
    const failedWarning = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(failedWarning);
    expect(failedWarning.defaultPrevented).toBe(true);

    await user.click(screen.getByRole("link", { name: "回首頁" }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "首頁" })).not.toBeInTheDocument();
  });

  it("保存成功後不再阻擋離開專案", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes("/api/inspection-work/workspace")) {
        return jsonResponse(workspaceBody);
      }
      if (url.includes("/api/inspection-work/work") && init?.method === "PUT") {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        return jsonResponse(
          workBody({ note: String(body["note"]), revision: Number(body["expected_revision"]) + 1 }),
        );
      }
      if (url.includes("/api/inspection-work/work")) {
        return jsonResponse(workBody({ note: "", revision: 3 }));
      }
      throw new Error(`unexpected ${url}`);
    });
    const user = userEvent.setup();
    renderTabWithGuard();

    await user.click(await screen.findByRole("button", { name: "6 無人機系統" }));
    await user.click(await screen.findByRole("button", { name: /機體盤查/ }));
    await showOtherPanel(user);
    const input = await screen.findByPlaceholderText("輸入本作業的備註");
    await user.type(input, "已保存的內容");
    await user.tab();

    expect(await screen.findByText("已儲存")).toBeInTheDocument();
    const cleanWarning = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(cleanWarning);
    expect(cleanWarning.defaultPrevented).toBe(false);

    await user.click(screen.getByRole("link", { name: "回首頁" }));
    expect(await screen.findByRole("heading", { name: "首頁" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("保存失敗時保留輸入並顯示可理解原因", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes("/api/inspection-work/workspace")) {
        return jsonResponse(workspaceBody);
      }
      if (url.includes("/api/inspection-work/work") && init?.method === "PUT") {
        return errorResponse(409, {
          code: "inspection_work_revision_conflict",
          message_key: "errors.inspectionWork.revisionConflict",
          field_path: null,
          params: { expected: "3", actual: "4" },
          issues: [],
        });
      }
      if (url.includes("/api/inspection-work/work")) {
        return jsonResponse(workBody({ note: "既有備註", revision: 3 }));
      }
      throw new Error(`unexpected ${url}`);
    });
    const user = userEvent.setup();
    renderTab();

    await user.click(await screen.findByRole("button", { name: "6 無人機系統" }));
    await user.click(await screen.findByRole("button", { name: /機體盤查/ }));
    await showOtherPanel(user);
    const input = await screen.findByPlaceholderText("輸入本作業的備註");
    await user.clear(input);
    await user.type(input, "衝突內容");
    await user.tab();

    expect(
      await screen.findByText(
        "作業資料已被其他更新修改（預期版本 3，實際版本 4），請重新載入後再試",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("儲存失敗")).toBeInTheDocument();
    expect(input).toHaveValue("衝突內容");
  });

  it("保存衝突時重新取得作業並以新版本重送，本機編輯保留、未動欄位採伺服器值", async () => {
    const putBodies: Record<string, unknown>[] = [];
    let workGets = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes("/api/inspection-work/workspace")) {
        return jsonResponse(workspaceBody);
      }
      if (url.includes("/api/inspection-work/work") && init?.method === "PUT") {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        putBodies.push(body);
        if (putBodies.length === 1) {
          return errorResponse(409, {
            code: "inspection_work_revision_conflict",
            message_key: "errors.inspectionWork.revisionConflict",
            field_path: null,
            params: { expected: "3", actual: "4" },
            issues: [],
          });
        }
        return jsonResponse(
          workBody({
            note: String(body["note"]),
            tools_state: body["tools_state"],
            tool_ids: body["tool_ids"],
            revision: 5,
          }),
        );
      }
      if (url.includes("/api/inspection-work/work")) {
        workGets += 1;
        // 第二次讀取是衝突後的重新載入：他人已推進版本並改了工具狀態。
        return workGets === 1
          ? jsonResponse(workBody({ note: "既有備註", revision: 3 }))
          : jsonResponse(
              workBody({
                note: "他人備註",
                revision: 4,
                tools_state: "using",
                tool_ids: ["tool-wireshark"],
              }),
            );
      }
      throw new Error(`unexpected ${url}`);
    });
    const user = userEvent.setup();
    renderTab();

    await user.click(await screen.findByRole("button", { name: "6 無人機系統" }));
    await user.click(await screen.findByRole("button", { name: /機體盤查/ }));
    await showOtherPanel(user);
    const input = await screen.findByPlaceholderText("輸入本作業的備註");
    expect(input).toHaveValue("既有備註");
    await user.clear(input);
    await user.type(input, "本機變更");
    await user.tab();

    expect(await screen.findByText("已儲存")).toBeInTheDocument();
    expect(putBodies).toHaveLength(2);
    expect(putBodies[0]).toMatchObject({ expected_revision: 3, note: "本機變更" });
    expect(putBodies[1]).toMatchObject({ expected_revision: 4, note: "本機變更" });
    expect(await screen.findByTitle("作業版本 5，每次成功保存後自動更新")).toBeInTheDocument();
    expect(input).toHaveValue("本機變更");
    // 本機沒動過的工具狀態採用重新載入的伺服器值。
    const stateGroup = await screen.findByRole("group", { name: "工具狀態" });
    expect(within(stateGroup).getByRole("radio", { name: "使用工具" })).toBeChecked();
  });
});

describe("作業工具選擇", () => {
  function mockFetchWithTools(
    putBodies: Record<string, unknown>[],
    workOverrides: Record<string, unknown> = {},
  ): void {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes("/api/inspection-work/workspace")) {
        return jsonResponse(workspaceBody);
      }
      if (url.includes("/api/inspection-tools/project")) {
        return jsonResponse(projectToolsBody);
      }
      if (url.includes("/api/inspection-work/work") && init?.method === "PUT") {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        putBodies.push(body);
        return jsonResponse(
          workBody({
            ...workOverrides,
            note: String(body["note"]),
            tools_state: body["tools_state"],
            tool_ids: body["tool_ids"],
            revision: Number(body["expected_revision"]) + 1,
          }),
        );
      }
      if (url.includes("/api/inspection-work/work")) {
        return jsonResponse(workBody(workOverrides));
      }
      throw new Error(`unexpected ${url}`);
    });
  }

  it("右側本作業使用工具固定展開並依名稱排序顯示候選", async () => {
    const putBodies: Record<string, unknown>[] = [];
    mockFetchWithTools(putBodies, { revision: 3 });
    const user = userEvent.setup();
    renderTab();

    await user.click(await screen.findByRole("button", { name: "6 無人機系統" }));
    await user.click(await screen.findByRole("button", { name: /機體盤查/ }));
    await showOtherPanel(user);

    // 進入作業時工具區已展開, 不需要再點任何展開控制。
    const stateGroup = await screen.findByRole("group", { name: "工具狀態" });
    expect(within(stateGroup).getByRole("radio", { name: "尚未確認" })).toBeInTheDocument();
    expect(within(stateGroup).getByRole("radio", { name: "使用工具" })).toBeInTheDocument();
    expect(
      within(stateGroup).getByRole("radio", { name: "未使用工具（N/A）" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /展開/ })).not.toBeInTheDocument();

    await user.click(within(stateGroup).getByRole("radio", { name: "使用工具" }));

    const firstTool = await screen.findByRole("checkbox", { name: /burp suite／2026.1/ });
    const secondTool = screen.getByRole("checkbox", { name: /Wireshark／4.4.5/ });
    expect(
      (firstTool.compareDocumentPosition(secondTool) & Node.DOCUMENT_POSITION_FOLLOWING) > 0,
    ).toBe(true);

    await user.click(secondTool);
    expect(await screen.findByText("已儲存")).toBeInTheDocument();
    expect(putBodies).toHaveLength(1);
    expect(putBodies[0]).toMatchObject({
      expected_revision: 3,
      tools_state: "using",
      tool_ids: ["tool-wireshark"],
    });
  });

  it("三態互斥: 使用工具至少一項, N/A 與未確認清空工具選擇", async () => {
    const putBodies: Record<string, unknown>[] = [];
    mockFetchWithTools(putBodies);
    const user = userEvent.setup();
    renderTab();

    await user.click(await screen.findByRole("button", { name: "6 無人機系統" }));
    await user.click(await screen.findByRole("button", { name: /機體盤查/ }));
    await showOtherPanel(user);
    const stateGroup = await screen.findByRole("group", { name: "工具狀態" });

    // 使用工具但尚未勾選: 顯示缺漏且不送出保存。
    await user.click(within(stateGroup).getByRole("radio", { name: "使用工具" }));
    expect(await screen.findByText("使用工具時至少須勾選一項。")).toBeInTheDocument();
    expect(putBodies).toHaveLength(0);

    await user.click(await screen.findByRole("checkbox", { name: /burp suite／2026.1/ }));
    expect(await screen.findByText("已儲存")).toBeInTheDocument();
    expect(putBodies).toHaveLength(1);
    expect(putBodies[0]).toMatchObject({
      tools_state: "using",
      tool_ids: ["tool-burp"],
    });

    // N/A 清空工具選擇並禁止勾選。
    await user.click(within(stateGroup).getByRole("radio", { name: "未使用工具（N/A）" }));
    expect(await screen.findByText("已儲存")).toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: /burp suite／2026.1/ })).not.toBeInTheDocument();
    expect(putBodies).toHaveLength(2);
    expect(putBodies[1]).toMatchObject({ tools_state: "na", tool_ids: [] });

    // 未確認保存時同樣清空工具選擇。
    await user.click(within(stateGroup).getByRole("radio", { name: "尚未確認" }));
    expect(await screen.findByText("已儲存")).toBeInTheDocument();
    expect(putBodies).toHaveLength(3);
    expect(putBodies[2]).toMatchObject({ tools_state: "unconfirmed", tool_ids: [] });
    expect(screen.getByRole("radio", { name: "尚未確認" })).toBeChecked();
  });

  it("尚未確認狀態可保存備註且形成未確認的進行中資料", async () => {
    const putBodies: Record<string, unknown>[] = [];
    mockFetchWithTools(putBodies, { note: "", tools_state: "unconfirmed", tool_ids: [] });
    const user = userEvent.setup();
    renderTab();

    await user.click(await screen.findByRole("button", { name: "6 無人機系統" }));
    await user.click(await screen.findByRole("button", { name: /機體盤查/ }));
    await showOtherPanel(user);
    const input = await screen.findByPlaceholderText("輸入本作業的備註");
    await user.type(input, "進行中備註");
    await user.tab();

    expect(await screen.findByText("已儲存")).toBeInTheDocument();
    expect(putBodies).toHaveLength(1);
    expect(putBodies[0]).toMatchObject({
      note: "進行中備註",
      tools_state: "unconfirmed",
      tool_ids: [],
    });
    expect(screen.getByRole("radio", { name: "尚未確認" })).toBeChecked();
  });

  it("選擇測項後通知目前測項供專案工具頁籤作為預設加入測項", async () => {
    const onSelectionChange = vi.fn();
    mockFetchWithTools([]);
    const user = userEvent.setup();
    renderTab({ onSelectionChange });

    expect(onSelectionChange).toHaveBeenCalledWith(null, null);
    await user.click(await screen.findByRole("button", { name: "6 無人機系統" }));
    await user.click(await screen.findByRole("button", { name: /機體盤查/ }));
    await showOtherPanel(user);
    expect(
      await screen.findByRole("heading", { name: "測項 6.1.1 機體盤查・UAV" }),
    ).toBeInTheDocument();
    expect(onSelectionChange).toHaveBeenLastCalledWith("6.1.1", "UAV");
  });
});
