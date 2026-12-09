import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import "../i18n";
import { FakeUploadServer } from "../test/fakeMaterialUploadServer";
import { ProjectInspectionWorkMaterials } from "./ProjectInspectionWorkMaterials";
import { MaterialUploadsProvider } from "./MaterialUploadsProvider";

vi.mock("../api/uploadIngress", () => ({
  computeFileFingerprint: async () => "test-fingerprint",
}));

const PROJECT = "C:\\projects\\測試專案";

type Destination = { testItemId: string; target: "UAV" | "GCS" | "UAV_GCS" };

function renderUploads(initial: Destination = { testItemId: "6.1.1", target: "UAV" }) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

  function Harness() {
    const [destination, setDestination] = useState<Destination>(initial);
    return (
      <div>
        <button
          type="button"
          onClick={() => setDestination({ testItemId: "6.1.1", target: "UAV" })}
        >
          作業 A
        </button>
        <button
          type="button"
          onClick={() => setDestination({ testItemId: "6.1.2", target: "UAV" })}
        >
          作業 B
        </button>
        <ProjectInspectionWorkMaterials
          projectPath={PROJECT}
          testItemId={destination.testItemId}
          target={destination.target}
        />
      </div>
    );
  }

  return render(
    <QueryClientProvider client={queryClient}>
      <MaterialUploadsProvider projectPath={PROJECT}>
        <Harness />
      </MaterialUploadsProvider>
    </QueryClientProvider>,
  );
}

function nativeFileInput(container: HTMLElement): HTMLInputElement {
  const input = container.querySelector('input[type="file"]');
  if (input === null) throw new Error("missing file input");
  return input as HTMLInputElement;
}

function enqueue(container: HTMLElement, name: string, content = "abcdef"): void {
  fireEvent.change(nativeFileInput(container), {
    target: { files: [new File([content], name, { type: "application/octet-stream" })] },
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("專案層本機上傳工作", () => {
  it("切換作業不會中斷上傳，回到原作業仍以固定目的地完成且不重複建立", async () => {
    const server = new FakeUploadServer();
    server.install();
    server.holdChunks();
    const user = userEvent.setup();
    const { container } = renderUploads();

    enqueue(container, "跨作業.bin");
    await waitFor(() => expect(server.createBodies).toHaveLength(1));
    expect(server.createBodies[0]).toMatchObject({
      test_item_id: "6.1.1",
      target: "UAV",
      filename: "跨作業.bin",
      fingerprint: "test-fingerprint",
    });
    await waitFor(() => expect(server.chunkOffsets).toEqual([0]));

    // Leaving the work unmounts the material panel; the job must keep going.
    await user.click(screen.getByRole("button", { name: "作業 B" }));
    await waitFor(() => expect(screen.queryByText("跨作業.bin")).toBeNull());
    server.releaseChunks();

    await waitFor(() => expect(server.completed).toEqual(["upload-1"]));
    expect(server.jobs.get("upload-1")).toMatchObject({
      testItemId: "6.1.1",
      target: "UAV",
      status: "completed",
    });

    await user.click(screen.getByRole("button", { name: "作業 A" }));
    expect(await screen.findByText("跨作業.bin")).toBeInTheDocument();
    expect(await screen.findByText("已上傳")).toBeInTheDocument();
    expect(server.createBodies).toHaveLength(1);
    await waitFor(() => expect(server.materialsListCalls).toBeGreaterThanOrEqual(2));
  });

  it("失敗的工作回到原作業仍顯示失敗，重試後只建立一筆素材", async () => {
    const server = new FakeUploadServer();
    server.install();
    server.failNextChunk = true;
    const user = userEvent.setup();
    const { container } = renderUploads();

    enqueue(container, "會失敗.bin");
    expect(await screen.findByText("素材寫入失敗，請確認磁碟狀態後重試")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "作業 B" }));
    await user.click(screen.getByRole("button", { name: "作業 A" }));
    expect(await screen.findByText("會失敗.bin")).toBeInTheDocument();
    expect(screen.getByText("素材寫入失敗，請確認磁碟狀態後重試")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "重新上傳" }));
    await waitFor(() => expect(server.completed).toHaveLength(1));
    expect(await screen.findByText("已上傳")).toBeInTheDocument();
    expect(server.createBodies).toHaveLength(1);
  });

  it("可暫停、繼續與取消，已確認區塊不會因切換而丟失", async () => {
    const server = new FakeUploadServer();
    server.install();
    server.holdChunks();
    const user = userEvent.setup();
    const { container } = renderUploads();

    enqueue(container, "可暫停.bin");
    await waitFor(() => expect(server.chunkOffsets).toEqual([0]));
    await user.click(screen.getByRole("button", { name: "暫停上傳" }));
    expect(await screen.findByText("已暫停")).toBeInTheDocument();

    // The chunk already in flight lands; no new chunk starts while paused.
    server.releaseChunks();
    await waitFor(() => expect(server.paused).toHaveLength(1));
    await waitFor(() => expect(server.jobs.get("upload-1")?.confirmedOffset).toBe(2));
    expect(server.chunkOffsets).toEqual([0]);

    await user.click(screen.getByRole("button", { name: "繼續上傳" }));
    await waitFor(() => expect(server.completed).toEqual(["upload-1"]));
    expect(server.jobs.get("upload-1")?.confirmedOffset).toBe(6);
    expect(await screen.findByText("已上傳")).toBeInTheDocument();

    // A cancelled job discards its progress and never completes.
    server.holdChunks();
    enqueue(container, "要取消.bin");
    await waitFor(() => expect(server.jobs.size).toBe(2));
    await waitFor(() => expect(server.chunkOffsets.at(-1)).toBe(0));
    await user.click(screen.getByRole("button", { name: "取消上傳" }));
    expect(await screen.findByText("已取消")).toBeInTheDocument();
    server.releaseChunks();
    await waitFor(() => expect(server.cancelled).toEqual(["upload-2"]));
    expect(server.completed).toEqual(["upload-1"]);
  });

  it("兩批不同目的地可並行完成且各自保留正確目的地", async () => {
    const server = new FakeUploadServer();
    server.install();
    server.holdChunks();
    const user = userEvent.setup();
    const { container } = renderUploads();

    enqueue(container, "第一批.bin");
    await waitFor(() => expect(server.createBodies).toHaveLength(1));

    await user.click(screen.getByRole("button", { name: "作業 B" }));
    enqueue(container, "第二批.bin");
    await waitFor(() => expect(server.createBodies).toHaveLength(2));
    expect(server.createBodies[1]).toMatchObject({
      test_item_id: "6.1.2",
      target: "UAV",
      filename: "第二批.bin",
    });

    server.releaseChunks();
    await waitFor(() => expect(server.completed).toHaveLength(2));
    expect(server.completed).toEqual(expect.arrayContaining(["upload-1", "upload-2"]));
    expect(server.jobs.get("upload-1")).toMatchObject({
      testItemId: "6.1.1",
      target: "UAV",
      status: "completed",
    });
    expect(server.jobs.get("upload-2")).toMatchObject({
      testItemId: "6.1.2",
      target: "UAV",
      status: "completed",
    });

    expect(await screen.findByText("第二批.bin")).toBeInTheDocument();
    expect(screen.queryByText("第一批.bin")).toBeNull();
    await user.click(screen.getByRole("button", { name: "作業 A" }));
    expect(await screen.findByText("第一批.bin")).toBeInTheDocument();
    expect(screen.queryByText("第二批.bin")).toBeNull();
  });
});
