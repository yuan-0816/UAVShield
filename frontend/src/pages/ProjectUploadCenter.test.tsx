import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import "../i18n";
import { ApiRequestError } from "../api/client";
import type { ProjectUploadJob } from "../api/uploadCenter";
import { ProjectUploadCenter } from "./ProjectUploadCenter";
import { requestOpenUploadCenter } from "./uploadCenterBus";

const LONG_FILENAME =
  "2026-12-09_UAV_飛控系統機身序號與韌體版本確認照片_原始檔_不可壓縮_完整名稱.jpg";

const centerApi = vi.hoisted(() => ({
  fetchProjectUploadJobs: vi.fn(),
  pauseProjectUpload: vi.fn(),
  resumeProjectUpload: vi.fn(),
  cancelProjectUpload: vi.fn(),
  clearFinishedProjectUploads: vi.fn(),
  projectUploadJobsQueryKey: (path: string) => ["project-upload-jobs", path] as const,
}));

vi.mock("../api/uploadCenter", () => centerApi);

const PROJECT = "C:\\projects\\上傳中心專案";

function job(overrides: Partial<ProjectUploadJob> = {}): ProjectUploadJob {
  return {
    upload_id: "upload-1",
    test_item_id: "6.1.1",
    test_item_name: "機體盤查",
    target: "UAV",
    target_active: true,
    original_filename: "raw.bin",
    size_bytes: 100,
    chunk_size: 10,
    confirmed_offset: 0,
    status: "pending",
    source: "local",
    cancel_reason: null,
    material_id: null,
    derived_status: null,
    created_at: "2026-12-09T10:00:00",
    expires_at: "2026-12-10T10:00:00",
    ...overrides,
  };
}

function respond(jobs: ProjectUploadJob[]): void {
  centerApi.fetchProjectUploadJobs.mockResolvedValue({ jobs, paused_destinations: [] });
}

function renderCenter(
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
) {
  return render(
    <QueryClientProvider client={queryClient}>
      <ProjectUploadCenter projectPath={PROJECT} />
    </QueryClientProvider>,
  );
}

async function openCenter(): Promise<HTMLElement> {
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "上傳中心" }));
  return screen.findByRole("region", { name: "全域上傳中心" });
}

beforeEach(() => {
  centerApi.fetchProjectUploadJobs.mockReset();
  centerApi.pauseProjectUpload.mockReset().mockResolvedValue(job());
  centerApi.resumeProjectUpload.mockReset().mockResolvedValue(job());
  centerApi.cancelProjectUpload.mockReset().mockResolvedValue(job());
  centerApi.clearFinishedProjectUploads.mockReset().mockResolvedValue(0);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("全域上傳中心", () => {
  it("工具列的要求會直接開啟同一個上傳中心", async () => {
    respond([job({ original_filename: "外部.bin", source: "device-one" })]);
    renderCenter();
    await waitFor(() => expect(centerApi.fetchProjectUploadJobs).toHaveBeenCalled());

    requestOpenUploadCenter();

    const center = await screen.findByRole("region", { name: "全域上傳中心" });
    expect(within(center).getByText("外部.bin")).toBeInTheDocument();
  });

  it("彙整本機與各外部裝置，標示來源、停用目的地與可查看的長檔名", async () => {
    respond([
      job({
        upload_id: "local-done",
        source: "local",
        original_filename: "本機完成.bin",
        status: "completed",
        confirmed_offset: 100,
      }),
      job({
        upload_id: "device-one",
        source: "device-one",
        original_filename: LONG_FILENAME,
        status: "uploading",
        confirmed_offset: 40,
        size_bytes: 100,
      }),
      job({
        upload_id: "device-two",
        source: "device-two",
        original_filename: "舊作業.bin",
        test_item_id: "6.1.2",
        test_item_name: "地面站盤查",
        target_active: false,
      }),
    ]);
    renderCenter();
    const center = await openCenter();

    const rows = within(center).getAllByRole("listitem");
    expect(rows).toHaveLength(3);
    expect(within(center).getByText("本機")).toBeInTheDocument();
    expect(within(center).getByText("裝置 1")).toBeInTheDocument();
    expect(within(center).getByText("裝置 2")).toBeInTheDocument();

    const longName = within(center).getByTitle(LONG_FILENAME);
    expect(longName).toHaveTextContent(LONG_FILENAME);
    expect(longName).toHaveAttribute("aria-label", LONG_FILENAME);

    expect(within(center).getAllByText("6.1.1 機體盤查 · UAV")).toHaveLength(2);
    expect(within(center).getByText("6.1.2 地面站盤查 · UAV")).toBeInTheDocument();
    expect(within(center).getByText("（已停用）")).toBeInTheDocument();

    expect(within(center).getByText("成功")).toBeInTheDocument();
    expect(within(center).getByText("傳輸中 40%")).toBeInTheDocument();
    expect(within(center).getByText("等待中")).toBeInTheDocument();
    expect(within(center).getByRole("progressbar", { name: "上傳進度 40%" })).toBeInTheDocument();
    // The badge carries the unfinished count while the centre is closed.
    expect(screen.getByText("2")).toBeInTheDocument();
  });

  it("以列右上角圖示暫停、繼續與取消，取消前需要確認", async () => {
    const user = userEvent.setup();
    respond([
      job({
        upload_id: "active",
        source: "device-one",
        original_filename: "進行中.bin",
        status: "uploading",
      }),
      job({
        upload_id: "held",
        source: "device-two",
        original_filename: "暫停中.bin",
        status: "paused",
        confirmed_offset: 50,
      }),
      job({
        upload_id: "done",
        original_filename: "已完成.bin",
        status: "completed",
        confirmed_offset: 100,
      }),
    ]);
    renderCenter();
    const center = await openCenter();

    await user.click(within(center).getByRole("button", { name: "暫停 進行中.bin" }));
    expect(centerApi.pauseProjectUpload).toHaveBeenCalledWith(PROJECT, "active");

    await user.click(within(center).getByRole("button", { name: "繼續 暫停中.bin" }));
    expect(centerApi.resumeProjectUpload).toHaveBeenCalledWith(PROJECT, "held");

    expect(within(center).queryByRole("button", { name: /已完成\.bin/ })).toBeNull();

    await user.click(within(center).getByRole("button", { name: "取消 進行中.bin" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/尚未提交的內容/)).toHaveTextContent("進行中.bin");
    expect(centerApi.cancelProjectUpload).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "確認取消" }));
    await waitFor(() =>
      expect(centerApi.cancelProjectUpload).toHaveBeenCalledWith(
        PROJECT,
        "active",
        "inspector_cancelled",
      ),
    );
  });

  it("由檢測人員取消的外部工作顯示原因且不再提供取消", async () => {
    respond([
      job({
        upload_id: "remote",
        source: "device-one",
        original_filename: "被取消.bin",
        status: "cancelled",
        cancel_reason: "inspector_cancelled",
      }),
    ]);
    renderCenter();
    const center = await openCenter();

    expect(within(center).getByText("由檢測人員取消")).toBeInTheDocument();
    expect(within(center).queryByRole("button", { name: "取消 被取消.bin" })).toBeNull();
    expect(within(center).queryByRole("button", { name: "暫停 被取消.bin" })).toBeNull();
  });

  it("可選取多個未完成工作一次取消，完成與處理中的工作不可選取", async () => {
    const user = userEvent.setup();
    respond([
      job({
        upload_id: "a",
        source: "device-one",
        original_filename: "甲.bin",
        status: "uploading",
      }),
      job({ upload_id: "b", source: "device-two", original_filename: "乙.bin", status: "paused" }),
      job({
        upload_id: "c",
        original_filename: "丙.png",
        status: "completed",
        derived_status: "processing",
      }),
    ]);
    renderCenter();
    const center = await openCenter();

    expect(within(center).getByRole("checkbox", { name: "選取 丙.png" })).toBeDisabled();
    await user.click(within(center).getByRole("checkbox", { name: "選取 甲.bin" }));
    await user.click(within(center).getByRole("checkbox", { name: "選取 乙.bin" }));
    await user.click(within(center).getByRole("button", { name: "取消選取（2）" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/2 個工作/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "確認取消" }));

    await waitFor(() => expect(centerApi.cancelProjectUpload).toHaveBeenCalledTimes(2));
    expect(centerApi.cancelProjectUpload).toHaveBeenCalledWith(PROJECT, "a", "inspector_cancelled");
    expect(centerApi.cancelProjectUpload).toHaveBeenCalledWith(PROJECT, "b", "inspector_cancelled");
    expect(centerApi.cancelProjectUpload).not.toHaveBeenCalledWith(PROJECT, "c", expect.anything());
  });

  it("取消失敗的訊息顯示在確認 Modal 內，而不是中心的浮層", async () => {
    const user = userEvent.setup();
    centerApi.cancelProjectUpload.mockRejectedValue(
      new ApiRequestError({
        code: "upload_job_state",
        message_key: "errors.uploadIngress.jobState",
        field_path: null,
        params: {},
      }),
    );
    respond([
      job({
        upload_id: "active",
        source: "device-one",
        original_filename: "取消失敗.bin",
        status: "uploading",
      }),
    ]);
    renderCenter();
    const center = await openCenter();

    await user.click(within(center).getByRole("button", { name: "取消 取消失敗.bin" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "確認取消" }));

    expect(
      await within(dialog).findByText("這筆上傳工作目前的狀態不允許這個操作"),
    ).toBeInTheDocument();
    expect(within(center).queryByText("這筆上傳工作目前的狀態不允許這個操作")).toBeNull();
  });

  it("清除已完成紀錄只移除成功、失敗與取消，不動未完成工作", async () => {
    const user = userEvent.setup();
    respond([
      job({
        upload_id: "done",
        source: "device-one",
        original_filename: "成功.bin",
        status: "completed",
      }),
      job({
        upload_id: "failed",
        source: "device-one",
        original_filename: "失敗.bin",
        status: "failed",
      }),
      job({
        upload_id: "cancelled",
        source: "device-two",
        original_filename: "取消.bin",
        status: "cancelled",
      }),
      job({
        upload_id: "running",
        source: "device-one",
        original_filename: "進行.bin",
        status: "uploading",
      }),
    ]);
    renderCenter();
    const center = await openCenter();
    expect(within(center).getAllByRole("listitem")).toHaveLength(4);

    respond([job({ upload_id: "running", original_filename: "進行.bin", status: "uploading" })]);
    await user.click(within(center).getByRole("button", { name: "清除已完成紀錄" }));

    await waitFor(() =>
      expect(centerApi.clearFinishedProjectUploads).toHaveBeenCalledWith(PROJECT),
    );
    await waitFor(() => expect(within(center).getAllByRole("listitem")).toHaveLength(1));
    expect(within(center).getByText("進行.bin")).toBeInTheDocument();
  });

  it("切換測項與檢測對象時中心仍存在並持續更新", async () => {
    const user = userEvent.setup();

    function Harness() {
      const [current, setCurrent] = useState("6.1.1");
      return (
        <div>
          <button type="button" onClick={() => setCurrent("6.1.2")}>
            切換測項
          </button>
          <span data-testid="current">{current}</span>
          <ProjectUploadCenter projectPath={PROJECT} />
        </div>
      );
    }

    respond([job({ upload_id: "keep", source: "device-one", status: "uploading" })]);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <Harness />
      </QueryClientProvider>,
    );
    const center = await openCenter();
    expect(within(center).getByText("裝置 1")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "切換測項" }));
    expect(screen.getByTestId("current")).toHaveTextContent("6.1.2");
    // The entry belongs to the project page, not the work pane: after the
    // switch it is still there and opens the same registry.
    const reopened = await openCenter();
    expect(within(reopened).getByText("裝置 1")).toBeInTheDocument();

    // The open centre keeps polling the same project registry after the
    // selection moved, so the row's progress catches up without a remount.
    respond([
      job({
        upload_id: "keep",
        source: "device-one",
        status: "uploading",
        confirmed_offset: 70,
        size_bytes: 100,
      }),
    ]);
    await waitFor(() => expect(within(reopened).getByText("傳輸中 70%")).toBeInTheDocument(), {
      timeout: 5000,
    });
  });

  it("看到完成工作時主動失效素材查詢", async () => {
    respond([
      job({
        upload_id: "done",
        status: "completed",
        confirmed_offset: 100,
        material_id: "material-1",
      }),
    ]);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    renderCenter(queryClient);

    await waitFor(() =>
      expect(invalidate).toHaveBeenCalledWith({
        queryKey: ["inspection-materials", PROJECT, "6.1.1", "UAV"],
      }),
    );
  });
});
