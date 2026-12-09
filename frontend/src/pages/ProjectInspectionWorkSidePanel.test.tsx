import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import "../i18n";
import { ProjectInspectionWorkTab } from "./ProjectInspectionWorkTab";

// React Flow rendering makes these interaction tests heavier than average, and
// the shared machine load pushes the default 5s limit into flake territory.
vi.setConfig({ testTimeout: 15000 });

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
          targets: ["UAV", "GCS"],
          mode: "separate",
          works: [
            {
              target: "UAV",
              work_id: "work-uav",
              status: "not_started",
              revision: 0,
              is_active: true,
            },
            {
              target: "GCS",
              work_id: "work-gcs",
              status: "not_started",
              revision: 0,
              is_active: true,
            },
          ],
        },
      ],
    },
  ],
};

function workBody(
  target: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    project_id: "project-1",
    chapter_id: "6",
    test_item_id: "6.1.1",
    target,
    work_id: target === "UAV" ? "work-uav" : "work-gcs",
    status: "not_started",
    revision: 0,
    note: "",
    common_steps: [],
    scenarios: [],
    tools_state: "unconfirmed",
    tool_ids: [],
    criteria: ["條件一", "條件二"],
    criteria_logic: "AND",
    condition_values: {},
    not_applicable: false,
    working_result: "fail",
    ...overrides,
  };
}

function photoRecord(displayName: string, materialId: string): Record<string, unknown> {
  return {
    material_id: materialId,
    kind: "photo",
    serial: 1,
    display_name: displayName,
    description: "",
    original_filename: "截圖.png",
    size_bytes: 500,
    content_type: "image/png",
    presence: "normal",
    used: false,
  };
}

function requestTarget(url: string, init?: RequestInit): string {
  const method = init?.method ?? "GET";
  if (method !== "GET") {
    try {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      if (typeof body["target"] === "string") {
        return body["target"];
      }
    } catch {
      // Fall through to the query string.
    }
  }
  return new URL(url, "http://localhost").searchParams.get("target") ?? "UAV";
}

type MockOptions = {
  /** Keep the work GET in flight so the loading placeholder stays observable. */
  holdWork?: boolean;
  /** Fail the work GET so the right column shows the load error. */
  workError?: { status: number; body: unknown };
};

function mockSidePanelApi(options: MockOptions = {}) {
  const servers: Record<string, Record<string, unknown>> = {
    UAV: workBody("UAV"),
    // The GCS work carries its own tool state, judgment and field value so the
    // switch can prove the whole right column follows the selected target.
    GCS: workBody("GCS", {
      tools_state: "na",
      not_applicable: true,
      condition_values: { "0": true },
      common_field_values: { "field-shared": "GCS 值" },
    }),
  };
  let resolveWork: (() => void) | null = null;
  const workGate =
    options.holdWork === true
      ? new Promise<void>((resolve) => {
          resolveWork = () => resolve();
        })
      : null;

  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    if (url.includes("/api/inspection-work/workspace")) {
      return jsonResponse(workspaceBody);
    }
    if (url.includes("/api/inspection-work/materials")) {
      const target = requestTarget(url, init);
      return jsonResponse({
        project_id: "project-1",
        test_item_id: "6.1.1",
        target,
        photos: [photoRecord(`照片_${target}`, `m-${target}`)],
        files: [],
      });
    }
    if (url.includes("/api/inspection-work/fields")) {
      const target = requestTarget(url, init);
      return jsonResponse({
        project_id: "project-1",
        test_item_id: "6.1.1",
        target,
        revision: 0,
        common_fields: [
          {
            field_id: "field-shared",
            name: "共用欄位",
            value: "",
            references: [],
          },
        ],
        scenario_fields: [],
      });
    }
    if (method === "PUT") {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      const server = servers[String(body["target"])];
      if (server === undefined) {
        throw new Error(`unknown target ${String(body["target"])}`);
      }
      server["revision"] = Number(server["revision"]) + 1;
      if (typeof body["note"] === "string") {
        server["note"] = body["note"];
      }
      if (body["tools_state"] !== undefined) {
        server["tools_state"] = body["tools_state"];
      }
      if (body["not_applicable"] !== undefined) {
        server["not_applicable"] = body["not_applicable"];
      }
      if (body["condition_values"] !== undefined) {
        server["condition_values"] = body["condition_values"];
      }
      return jsonResponse({ ...server });
    }
    if (url.includes("/api/inspection-work/work")) {
      if (workGate !== null) {
        await workGate;
      }
      if (options.workError !== undefined) {
        return errorResponse(options.workError.status, options.workError.body);
      }
      const server = servers[requestTarget(url, init)];
      if (server === undefined) {
        throw new Error(`unknown target ${requestTarget(url, init)}`);
      }
      return jsonResponse({ ...server });
    }
    throw new Error(`unexpected ${url}`);
  });

  return { servers, releaseWork: () => resolveWork?.() };
}

function renderTab() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <ProjectInspectionWorkTab projectPath="C:\projects\測試專案" />
    </QueryClientProvider>,
  );
}

const originalInnerWidth = window.innerWidth;

/** 讓 useMediaQuery 依指定的視窗寬度回報，幾何測試才不會永遠落在一般版。 */
function useViewportWidth(width: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  vi.spyOn(window, "matchMedia").mockImplementation((query: string) => {
    const min = /\(min-width:\s*(\d+)px\)/.exec(query);
    const max = /\(max-width:\s*(\d+)px\)/.exec(query);
    const matches =
      min !== null ? width >= Number(min[1]) : max !== null ? width <= Number(max[1]) : false;
    return {
      matches,
      media: query,
      onchange: null,
      addListener: () => undefined,
      removeListener: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false,
    } as MediaQueryList;
  });
}

async function openWork(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: "6 無人機系統" }));
  await user.click(await screen.findByRole("button", { name: /機體盤查/ }));
}

function follows(later: Node, earlier: Node): boolean {
  return (earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
}

afterEach(() => {
  vi.restoreAllMocks();
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    value: originalInnerWidth,
  });
});

describe("右側素材與作業面板", () => {
  it("右欄預設顯示素材頁籤，其他頁籤保留工具、判定、備註與期間", async () => {
    mockSidePanelApi();
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const aside = await screen.findByRole("complementary", { name: "素材與作業面板" });
    const tabs = within(within(aside).getByRole("tablist", { name: "面板頁籤" })).getAllByRole(
      "tab",
    );
    expect(tabs.map((tab) => tab.textContent)).toEqual(["素材", "其他", "欄位"]);
    const materialsTab = within(aside).getByRole("tab", { name: "素材" });
    const otherTab = within(aside).getByRole("tab", { name: "其他" });
    const fieldsTab = within(aside).getByRole("tab", { name: "欄位" });
    expect(materialsTab).toHaveAttribute("aria-selected", "true");
    expect(otherTab).toHaveAttribute("aria-selected", "false");
    expect(fieldsTab).toHaveAttribute("aria-selected", "false");

    expect(await within(aside).findByRole("region", { name: "素材區" })).toBeInTheDocument();
    // 其他頁籤的內容在素材頁籤開啟時不在無障礙樹上，兩頁不會同時擠在面板裡。
    expect(within(aside).queryByRole("tabpanel", { name: "其他" })).toBeNull();
    expect(within(aside).queryByRole("tabpanel", { name: "欄位" })).toBeNull();
    expect(within(aside).queryByRole("region", { name: "本作業使用工具" })).toBeNull();

    // 畫布主欄不再容納工具、判定、備註與期間區塊，素材區也不在畫布下方。
    const work = screen.getByRole("region", { name: "檢測對象作業" });
    expect(within(work).queryByRole("region", { name: "本作業使用工具" })).toBeNull();
    expect(within(work).queryByRole("region", { name: "本作業判定" })).toBeNull();
    expect(within(work).queryByRole("region", { name: "素材區" })).toBeNull();
    expect(within(work).queryByLabelText("作業備註")).toBeNull();
    expect(within(work).queryByRole("heading", { name: "作業期間" })).toBeNull();

    // 工具、判定、備註與期間收在其他頁籤，內容與順序維持不變。
    await user.click(otherTab);
    expect(materialsTab).toHaveAttribute("aria-selected", "false");
    expect(within(aside).queryByRole("region", { name: "素材區" })).toBeNull();
    const tools = within(aside).getByRole("region", { name: "本作業使用工具" });
    const judgment = within(aside).getByRole("region", { name: "本作業判定" });
    expect(within(aside).getByLabelText("作業備註")).toBeInTheDocument();
    expect(within(aside).getByRole("heading", { name: "作業期間" })).toBeInTheDocument();
    expect(within(tools).getByRole("group", { name: "工具狀態" })).toBeInTheDocument();
    expect(within(tools).getByRole("radio", { name: "尚未確認" })).toBeChecked();
    expect(within(judgment).getByRole("checkbox", { name: "條件一" })).toBeInTheDocument();
    expect(follows(judgment, tools)).toBe(true);

    // 作業問題已移到工具列浮層：右欄不再有這個區塊，兩顆頁籤都看不到它。
    expect(within(aside).queryByRole("region", { name: "檢測作業問題" })).toBeNull();
    expect(within(aside).queryByRole("heading", { name: "檢測作業問題" })).toBeNull();
    const countButton = screen.getByRole("button", { name: "作業問題 0" });
    await user.click(countButton);
    const flow = await screen.findByRole("dialog", { name: "檢測作業問題" });
    expect(aside.contains(flow)).toBe(false);
    expect(within(flow).getByText("目前沒有檢測作業問題")).toBeInTheDocument();
  });

  it("一般版不出現面板寬度把手，寬版才出現並可拖曳記憶寬度", async () => {
    useViewportWidth(1000);
    mockSidePanelApi();
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const aside = await screen.findByRole("complementary", { name: "素材與作業面板" });
    expect(within(aside).queryByRole("separator", { name: "調整素材面板寬度" })).toBeNull();
  });

  it("精簡版沒有把手，覆蓋面板仍可切換分類使用素材", async () => {
    useViewportWidth(800);
    mockSidePanelApi();
    const user = userEvent.setup();
    renderTab();
    // 精簡版測項導覽預設收起，先以畫布左上角切換鈕展開。
    await user.click(await screen.findByRole("button", { name: "測項導覽" }));
    await openWork(user);

    const aside = await screen.findByRole("complementary", { name: "素材與作業面板" });
    expect(within(aside).queryByRole("separator", { name: "調整素材面板寬度" })).toBeNull();
    expect(await within(aside).findByRole("region", { name: "素材區" })).toBeInTheDocument();

    await user.click(within(aside).getByRole("button", { name: /^檔案室/ }));
    expect(await within(aside).findByText("尚無檔案")).toBeInTheDocument();
    await user.click(within(aside).getByRole("button", { name: /^照片/ }));
    expect(await within(aside).findByText("照片_UAV")).toBeInTheDocument();
  });

  it("寬版可拖曳面板寬度並記住，雙擊把手回復預設", async () => {
    useViewportWidth(1440);
    window.localStorage.clear();
    mockSidePanelApi();
    const user = userEvent.setup();
    const first = renderTab();
    await openWork(user);

    const aside = await screen.findByRole("complementary", { name: "素材與作業面板" });
    const handle = within(aside).getByRole("separator", { name: "調整素材面板寬度" });
    const layout = aside.parentElement as HTMLElement;
    // The resize uses the layout's right edge instead of window.innerWidth.
    vi.spyOn(layout, "getBoundingClientRect").mockReturnValue({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 1440,
      bottom: 900,
      width: 1440,
      height: 900,
      toJSON: () => ({}),
    } as DOMRect);
    expect(layout.style.getPropertyValue("--material-panel-width").trim()).toBe("360px");

    fireEvent.pointerDown(handle, { clientX: 1200 });
    fireEvent.pointerMove(window, { clientX: 1100 });
    fireEvent.pointerUp(window, { clientX: 1100 });
    expect(layout.style.getPropertyValue("--material-panel-width").trim()).toBe("340px");
    expect(window.localStorage.getItem("uavshield.material-panel-width")).toBe("340");

    // 三顆頁籤共用同一個面板寬度：切換頁籤不會套用其他寬度或重置。
    for (const name of ["其他", "欄位", "素材"]) {
      await user.click(within(aside).getByRole("tab", { name }));
      expect(layout.style.getPropertyValue("--material-panel-width").trim()).toBe("340px");
    }

    fireEvent.pointerDown(handle, { clientX: 1200 });
    fireEvent.pointerMove(window, { clientX: 2000 });
    fireEvent.pointerUp(window, { clientX: 2000 });
    expect(layout.style.getPropertyValue("--material-panel-width").trim()).toBe("240px");

    fireEvent.doubleClick(handle);
    expect(layout.style.getPropertyValue("--material-panel-width").trim()).toBe("360px");
    expect(window.localStorage.getItem("uavshield.material-panel-width")).toBe("360");

    // 重新載入（重新掛載）後沿用記住的寬度，而不是回到預設。
    window.localStorage.setItem("uavshield.material-panel-width", "320");
    first.unmount();
    renderTab();
    await openWork(user);
    const nextAside = await screen.findByRole("complementary", { name: "素材與作業面板" });
    expect(
      (nextAside.parentElement as HTMLElement).style.getPropertyValue("--material-panel-width"),
    ).toBe("320px");
  });

  it("切換檢測對象時右欄整體切換", async () => {
    mockSidePanelApi();
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const aside = await screen.findByRole("complementary", { name: "素材與作業面板" });
    const otherTab = within(aside).getByRole("tab", { name: "其他" });
    const materialsTab = within(aside).getByRole("tab", { name: "素材" });

    await user.click(otherTab);
    const uavTools = await within(aside).findByRole("region", { name: "本作業使用工具" });
    expect(within(uavTools).getByRole("radio", { name: "尚未確認" })).toBeChecked();
    const uavJudgment = within(aside).getByRole("region", { name: "本作業判定" });
    expect(within(uavJudgment).getByRole("checkbox", { name: "本作業不適用" })).not.toBeChecked();
    await user.click(materialsTab);
    expect(await within(aside).findByText("照片_UAV")).toBeInTheDocument();

    // antd radio-button inputs are pointer-events: none; the wrapper handles the click.
    const gcsRadio = screen.getByRole("radio", { name: "GCS" });
    await user.click(gcsRadio.closest("label") ?? gcsRadio);

    await screen.findByRole("heading", { name: "測項 6.1.1 機體盤查・GCS" });
    expect(await within(aside).findByText("照片_GCS")).toBeInTheDocument();
    await waitFor(() => expect(within(aside).queryByText("照片_UAV")).not.toBeInTheDocument());

    await user.click(within(aside).getByRole("tab", { name: "其他" }));
    const gcsTools = await within(aside).findByRole("region", { name: "本作業使用工具" });
    expect(await within(gcsTools).findByRole("radio", { name: "未使用工具（N/A）" })).toBeChecked();
    const gcsJudgment = await within(aside).findByRole("region", { name: "本作業判定" });
    expect(within(gcsJudgment).getByRole("checkbox", { name: "本作業不適用" })).toBeChecked();
    expect(within(gcsJudgment).getByRole("checkbox", { name: "條件一" })).toBeChecked();
  });

  it("切換檢測對象後保留欄位頁籤並換成新作業的欄位資料", async () => {
    mockSidePanelApi();
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const aside = await screen.findByRole("complementary", { name: "素材與作業面板" });
    const fieldsTab = within(aside).getByRole("tab", { name: "欄位" });
    await user.click(fieldsTab);
    expect(within(aside).getByRole("tabpanel", { name: "欄位" })).toBeInTheDocument();
    const shared = await within(aside).findByLabelText("欄位值：共用欄位");
    // UAV has no stored value; the GCS work stores its own.
    expect(shared).toHaveValue("");

    const gcsRadio = screen.getByRole("radio", { name: "GCS" });
    await user.click(gcsRadio.closest("label") ?? gcsRadio);

    await screen.findByRole("heading", { name: "測項 6.1.1 機體盤查・GCS" });
    expect(within(aside).getByRole("tab", { name: "欄位" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(await within(aside).findByLabelText("欄位值：共用欄位")).toHaveValue("GCS 值");
  });

  it("選定測項後右欄在作業載入期間顯示載入狀態，載入完成換成面板", async () => {
    const { releaseWork } = mockSidePanelApi({ holdWork: true });
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    // 作業查詢完成前右欄不能是空白窗口（code review 2 第 3 項）。
    const aside = await screen.findByRole("complementary", { name: "素材與作業面板" });
    expect(await within(aside).findByText("載入檢測作業中")).toBeInTheDocument();
    expect(within(aside).queryByRole("region", { name: "本作業使用工具" })).toBeNull();

    releaseWork();

    // 載入完成後預設停在素材頁籤；工具與判定在其他頁籤。
    expect(await within(aside).findByRole("region", { name: "素材區" })).toBeInTheDocument();
    expect(within(aside).queryByText("載入檢測作業中")).toBeNull();
    const otherTab = within(aside).getByRole("tab", { name: "其他" });
    await user.click(otherTab);
    expect(within(aside).getByRole("region", { name: "本作業使用工具" })).toBeInTheDocument();
  });

  it("作業載入失敗時右欄顯示可理解的失敗原因", async () => {
    mockSidePanelApi({
      workError: {
        status: 500,
        body: {
          code: "inspection_work_read_failed",
          message_key: "errors.unexpected",
          field_path: null,
          params: {},
          issues: [],
        },
      },
    });
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const aside = await screen.findByRole("complementary", { name: "素材與作業面板" });
    expect(await within(aside).findByText("無法載入檢測作業")).toBeInTheDocument();
    expect(within(aside).getByText("發生未預期的錯誤")).toBeInTheDocument();
    // 主欄保留測項標題與對象切換，失敗原因在右欄脈絡中可理解。
    expect(screen.getByRole("region", { name: "檢測對象作業" })).toBeInTheDocument();
  });
});
