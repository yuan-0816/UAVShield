import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import "../i18n";
import { ProjectInspectionWorkTab } from "./ProjectInspectionWorkTab";

function jsonResponse(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body } as Response;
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
      ],
    },
  ],
};

const defaultPeriod = {
  start: "2026-03-05T14:00:00+08:00",
  end: "2026-03-05T18:00:00+08:00",
};

const overridePeriod = {
  start: "2026-03-07T09:00:00+08:00",
  end: "2026-03-07T11:00:00+08:00",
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
    period: null,
    effective_period: null,
    ...overrides,
  };
}

function mockTab(initialWork: Record<string, unknown>, putBodies: Record<string, unknown>[]): void {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.includes("/api/inspection-work/workspace")) return jsonResponse(workspaceBody);
    if (url.includes("/api/inspection-work/work") && init?.method === "PUT") {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      putBodies.push(body);
      const period = "period" in body ? body["period"] : (initialWork["period"] ?? null);
      return jsonResponse(
        workBody({
          note: String(body["note"]),
          period,
          effective_period: period,
          revision: Number(body["expected_revision"]) + 1,
        }),
      );
    }
    if (url.includes("/api/inspection-work/work")) return jsonResponse(initialWork);
    throw new Error(`unexpected ${url}`);
  });
}

function renderTab() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <ProjectInspectionWorkTab projectPath="C:\projects\測試專案" />
    </QueryClientProvider>,
  );
}

async function openWork(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await user.click(await screen.findByRole("button", { name: "6 無人機系統" }));
  await user.click(await screen.findByRole("button", { name: /機體盤查/ }));
  // 備註、判定與期間收在右欄的其他頁籤。
  await user.click(await screen.findByRole("tab", { name: "其他" }));
  await screen.findByRole("heading", { name: "測項 6.1.1 機體盤查・UAV" });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("作業期間", () => {
  it("沿用專案預設期間時顯示生效期間且不出現選擇器", async () => {
    mockTab(workBody({ effective_period: defaultPeriod }), []);
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    expect(
      await screen.findByText("沿用專案預設期間（生效期間 2026-03-05 14:00 ～ 2026-03-05 18:00）"),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText("開始時間")).not.toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "自訂期間" })).not.toBeChecked();
  });

  it("勾選自訂期間後以整點按鈕完成兩端並保存覆寫", async () => {
    const putBodies: Record<string, unknown>[] = [];
    mockTab(workBody({ effective_period: defaultPeriod }), putBodies);
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    await user.click(await screen.findByRole("checkbox", { name: "自訂期間" }));

    expect(await screen.findByText("開始與結束必須同時填寫")).toBeInTheDocument();
    expect(putBodies).toHaveLength(0);

    // 期間草稿無效時，備註的失焦保存也先擋下。
    await user.type(screen.getByPlaceholderText("輸入本作業的備註"), "期間草稿");
    await user.tab();
    expect(putBodies).toHaveLength(0);

    const nowButtons = screen.getAllByRole("button", { name: "取得台北目前整點" });
    await user.click(nowButtons[0] as HTMLElement);
    expect(putBodies).toHaveLength(0);
    await user.click(nowButtons[1] as HTMLElement);

    await waitFor(() => expect(putBodies).toHaveLength(1));
    const period = putBodies[0]?.["period"] as { start?: string; end?: string };
    expect(period.start).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:00:00\+08:00$/);
    expect(period.end).toBe(period.start);
    expect(putBodies[0]?.["note"]).toBe("期間草稿");
    expect(await screen.findByText("已儲存")).toBeInTheDocument();
  });

  it("恢復使用專案預設期間送出清除覆寫", async () => {
    const putBodies: Record<string, unknown>[] = [];
    mockTab(
      workBody({ period: overridePeriod, effective_period: overridePeriod, revision: 3 }),
      putBodies,
    );
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const startInput = screen.getByLabelText("開始時間") as HTMLInputElement;
    expect(startInput).toHaveValue("2026-03-07 09:00");

    await user.click(screen.getByRole("button", { name: "恢復使用專案預設期間" }));

    await waitFor(() => expect(putBodies).toHaveLength(1));
    expect(putBodies[0]?.["period"]).toBeNull();
    expect(await screen.findByText("沿用專案預設期間（尚未設定檢測期間）")).toBeInTheDocument();
  });

  it("已完成作業的期間鎖定且備註保存不送出期間", async () => {
    const putBodies: Record<string, unknown>[] = [];
    mockTab(
      workBody({
        status: "completed",
        period: overridePeriod,
        effective_period: overridePeriod,
        revision: 5,
      }),
      putBodies,
    );
    const user = userEvent.setup();
    renderTab();
    await openWork(user);

    const toggle = screen.getByRole("checkbox", { name: "自訂期間" });
    expect(toggle).toBeChecked();
    expect(toggle).toBeDisabled();
    expect(screen.getByLabelText("開始時間")).toBeDisabled();
    for (const button of screen.getAllByRole("button", { name: "取得台北目前整點" })) {
      expect(button).toBeDisabled();
    }
    expect(screen.getByRole("button", { name: "恢復使用專案預設期間" })).toBeDisabled();
    expect(
      screen.getByText("已完成作業的期間已鎖定，須先重新開啟作業後才能修改期間。"),
    ).toBeInTheDocument();

    await user.type(screen.getByPlaceholderText("輸入本作業的備註"), "完成後備註");
    await user.tab();

    await waitFor(() => expect(putBodies).toHaveLength(1));
    expect(putBodies[0]).not.toHaveProperty("period");
    expect(putBodies[0]?.["note"]).toBe("完成後備註");
  });
});
