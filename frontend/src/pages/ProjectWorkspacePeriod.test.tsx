import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import "../i18n";
import { ProjectWorkspacePage } from "./ProjectWorkspacePage";

function jsonResponse(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body } as Response;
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
  values: {},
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
  chapters: [{ chapter_id: "6", name: "無人機系統", test_items: [] }],
};

type SaveCall = { url: string; body: Record<string, unknown> };

function mockWorkspace(saves: SaveCall[]): void {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    if (url === "/api/projects/open") return jsonResponse(project);
    if (url === "/api/project-information/catalog") return jsonResponse(catalog);
    if (url === "/api/standards/11111111-1111-1111-1111-111111111111")
      return jsonResponse(standard);
    if (url === "/api/projects/save" && init?.method === "PUT") {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      saves.push({ url, body });
      return jsonResponse({ ...project, inspection_period: body["inspection_period"] ?? null });
    }
    throw new Error(`unexpected fetch ${url}`);
  });
}

function renderWorkspace() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter
        initialEntries={[`/projects/workspace?path=${encodeURIComponent(projectPath)}`]}
      >
        <Routes>
          <Route path="/projects/workspace" element={<ProjectWorkspacePage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

async function openInfoTab(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await screen.findByText("33333333-3333-3333-3333-333333333333");
  await user.click(await screen.findByRole("button", { name: "專案資訊" }));
  await screen.findByText("專案預設檢測期間");
}

function nowButtons(): HTMLElement[] {
  return screen.getAllByRole("button", { name: "取得台北目前整點" });
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("專案預設檢測期間", () => {
  it("以日期時間選擇器保存整點的預設期間", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-03-05T14:37:52+08:00"));
    const saves: SaveCall[] = [];
    mockWorkspace(saves);
    const user = userEvent.setup();
    renderWorkspace();
    await openInfoTab(user);

    const [startNow, endNow] = nowButtons();
    await user.click(startNow as HTMLElement);
    vi.setSystemTime(new Date("2026-03-05T16:20:00+08:00"));
    await user.click(endNow as HTMLElement);
    expect(screen.getByLabelText("開始時間")).toHaveValue("2026-03-05 14:00");
    expect(screen.getByLabelText("結束時間")).toHaveValue("2026-03-05 16:00");

    await user.click(screen.getByRole("button", { name: "儲存專案" }));

    await waitFor(() => expect(saves).toHaveLength(1));
    expect(await screen.findByText("已儲存")).toBeInTheDocument();
    expect(saves[0]?.body["inspection_period"]).toEqual({
      start: "2026-03-05T14:00:00+08:00",
      end: "2026-03-05T16:00:00+08:00",
    });
  });

  it("只填一邊時阻擋儲存並顯示必須同時填寫", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-03-05T14:37:52+08:00"));
    const saves: SaveCall[] = [];
    mockWorkspace(saves);
    const user = userEvent.setup();
    renderWorkspace();
    await openInfoTab(user);

    await user.click(nowButtons()[0] as HTMLElement);

    expect(await screen.findByText("開始與結束必須同時填寫")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "儲存專案" }));

    expect(saves).toHaveLength(0);
    expect((await screen.findAllByText("儲存失敗")).length).toBeGreaterThan(0);
  });

  it("結束早於開始時顯示錯誤且不送出儲存", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-03-05T16:20:00+08:00"));
    const saves: SaveCall[] = [];
    mockWorkspace(saves);
    const user = userEvent.setup();
    renderWorkspace();
    await openInfoTab(user);

    const [startNow, endNow] = nowButtons();
    await user.click(startNow as HTMLElement);
    vi.setSystemTime(new Date("2026-03-05T14:37:52+08:00"));
    await user.click(endNow as HTMLElement);

    expect(await screen.findByText("結束時間不得早於開始時間")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "儲存專案" }));
    expect(saves).toHaveLength(0);
  });

  it("放棄變更把期間欄位還原成已儲存的值", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-03-05T14:37:52+08:00"));
    const saves: SaveCall[] = [];
    mockWorkspace(saves);
    const user = userEvent.setup();
    renderWorkspace();
    await openInfoTab(user);

    await user.click(nowButtons()[0] as HTMLElement);
    expect(await screen.findByText("未儲存")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "放棄變更" }));

    expect(screen.getByLabelText("開始時間")).toHaveValue("");
    expect(screen.getByLabelText("結束時間")).toHaveValue("");
    expect(saves).toHaveLength(0);
  });
});
