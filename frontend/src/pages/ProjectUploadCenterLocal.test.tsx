import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect, useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import "../i18n";
import { FakeUploadServer } from "../test/fakeMaterialUploadServer";
import { MaterialUploadsProvider } from "./MaterialUploadsProvider";
import { ProjectUploadCenter } from "./ProjectUploadCenter";
import { useMaterialUploads } from "./MaterialUploadsContext";

const centerApi = vi.hoisted(() => ({
  fetchProjectUploadJobs: vi.fn(),
  pauseProjectUpload: vi.fn(),
  resumeProjectUpload: vi.fn(),
  cancelProjectUpload: vi.fn(),
  clearFinishedProjectUploads: vi.fn(),
  projectUploadJobsQueryKey: (path: string) => ["project-upload-jobs", path] as const,
}));

vi.mock("../api/uploadCenter", () => centerApi);
vi.mock("../api/uploadIngress", () => ({
  computeFileFingerprint: async () => "test-fingerprint",
}));

const PROJECT = "C:\\projects\\上傳中心本機專案";

function EnqueueOnce() {
  const uploads = useMaterialUploads(PROJECT);
  const enqueued = useRef(false);
  useEffect(() => {
    if (enqueued.current) return;
    enqueued.current = true;
    uploads.enqueue({ testItemId: "6.1.1", target: "UAV" }, [
      new File(["abcdef"], "本機進行.bin", { type: "application/octet-stream" }),
    ]);
  }, [uploads]);
  return null;
}

beforeEach(() => {
  centerApi.fetchProjectUploadJobs
    .mockReset()
    .mockResolvedValue({ jobs: [], paused_destinations: [] });
  centerApi.pauseProjectUpload.mockReset();
  centerApi.resumeProjectUpload.mockReset();
  centerApi.cancelProjectUpload.mockReset();
  centerApi.clearFinishedProjectUploads.mockReset().mockResolvedValue(0);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("全域上傳中心的專案狀態", () => {
  it("本機工作與素材列讀取同一份專案佇列，進度與暫停結果一致", async () => {
    const server = new FakeUploadServer();
    server.install();
    server.holdChunks();
    const user = userEvent.setup();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(
      <QueryClientProvider client={queryClient}>
        <MaterialUploadsProvider projectPath={PROJECT}>
          <EnqueueOnce />
          <ProjectUploadCenter projectPath={PROJECT} />
        </MaterialUploadsProvider>
      </QueryClientProvider>,
    );

    await user.click(screen.getByRole("button", { name: "上傳中心" }));
    const center = await screen.findByRole("region", { name: "全域上傳中心" });

    expect(await within(center).findByText("本機進行.bin")).toBeInTheDocument();
    expect(within(center).getByText("本機")).toBeInTheDocument();
    expect(within(center).getByText("6.1.1 · UAV")).toBeInTheDocument();
    expect(within(center).getAllByRole("listitem")).toHaveLength(1);

    await user.click(within(center).getByRole("button", { name: "暫停 本機進行.bin" }));
    expect(await within(center).findByText(/已暫停/)).toBeInTheDocument();
    // The row is still one: pausing never duplicates the backend work.
    expect(within(center).getAllByRole("listitem")).toHaveLength(1);
    expect(server.cancelled).toEqual([]);
  });
});
