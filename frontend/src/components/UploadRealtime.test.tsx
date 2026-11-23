import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import "../i18n";
import { UploadRealtime, type UploadRealtimeView } from "./UploadRealtime";

const PROJECT_PATH = "C:/projects/demo";

function jsonResponse(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body } as Response;
}

function uploadEvent(
  seq: number,
  testItemId: string,
  testItemName: string,
  target: string,
): Record<string, unknown> {
  return {
    seq,
    test_item_id: testItemId,
    test_item_name: testItemName,
    target,
    material_id: `material-${seq}`,
    kind: "photo",
  };
}

function renderRealtime(view: UploadRealtimeView) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const utils = render(
    <QueryClientProvider client={queryClient}>
      <UploadRealtime projectPath={PROJECT_PATH} view={view} />
    </QueryClientProvider>,
  );
  return { queryClient, ...utils };
}

/** Baseline first, then the queued events once the cursor is presented. */
function mockFeed(events: Array<Record<string, unknown>>, startCursor = 3) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input);
    const matched = /[?&]after=(\d+)/.exec(url);
    expect(url).toContain(`/api/projects/upload-events?path=${encodeURIComponent(PROJECT_PATH)}`);
    if (matched === null) {
      return jsonResponse({ cursor: startCursor, events: [] });
    }
    if (Number(matched[1]) === startCursor) {
      return jsonResponse({ cursor: startCursor + events.length, events });
    }
    return jsonResponse({ cursor: startCursor + events.length, events: [] });
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

/** Waits until the baseline feed call of the mounted component finished. */
async function waitForBaseline(queryClient: QueryClient) {
  await waitFor(() => {
    expect(queryClient.getQueryState(["upload-events", PROJECT_PATH])?.status).toBe("success");
  });
}

describe("電腦端外部上傳即時更新", () => {
  it("不在目的素材區時只顯示一次含測項、對象與數量的提示並使正確素材查詢失效", async () => {
    mockFeed([
      uploadEvent(4, "6.1.1", "機體盤查", "UAV"),
      uploadEvent(5, "6.1.1", "機體盤查", "UAV"),
    ]);
    const { queryClient } = renderRealtime({ testItemId: "6.1.2", target: "GCS" });
    await waitForBaseline(queryClient);
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");

    await queryClient.refetchQueries({ queryKey: ["upload-events", PROJECT_PATH] });

    const notice = await screen.findByRole("status", { name: "外部上傳即時提示" });
    expect(notice).toBeInTheDocument();
    expect(screen.getByText("收到外部上傳素材 2 個：6.1.1 機體盤查・UAV")).toBeInTheDocument();
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: ["inspection-materials", PROJECT_PATH, "6.1.1", "UAV"],
    });

    // 再次輪詢不重複提示，也不累積未讀數量。
    await queryClient.refetchQueries({ queryKey: ["upload-events", PROJECT_PATH] });
    expect(screen.getAllByRole("status")).toHaveLength(1);
  });

  it("停留在目的素材區時不顯示提示，只使該素材查詢失效", async () => {
    mockFeed([uploadEvent(4, "6.1.1", "機體盤查", "UAV")]);
    const { queryClient } = renderRealtime({ testItemId: "6.1.1", target: "UAV" });
    await waitForBaseline(queryClient);
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");

    await queryClient.refetchQueries({ queryKey: ["upload-events", PROJECT_PATH] });

    expect(invalidate).toHaveBeenCalledWith({
      queryKey: ["inspection-materials", PROJECT_PATH, "6.1.1", "UAV"],
    });
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("提示可由使用者關閉且不同目的地各自成列", async () => {
    const user = userEvent.setup();
    mockFeed([
      uploadEvent(4, "6.1.1", "機體盤查", "UAV"),
      uploadEvent(5, "8.1.1", "通行防護", "GCS"),
    ]);
    const { queryClient } = renderRealtime(null);
    await waitForBaseline(queryClient);

    await queryClient.refetchQueries({ queryKey: ["upload-events", PROJECT_PATH] });

    const notice = await screen.findByRole("status", { name: "外部上傳即時提示" });
    expect(notice).toBeInTheDocument();
    expect(screen.getAllByRole("status")).toHaveLength(1);
    expect(screen.getByText("收到外部上傳素材 1 個：6.1.1 機體盤查・UAV")).toBeInTheDocument();
    expect(screen.getByText("收到外部上傳素材 1 個：8.1.1 通行防護・GCS")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "關閉提示" }));
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });
});
