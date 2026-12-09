import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { FakeUploadServer } from "../test/fakeMaterialUploadServer";
import { useMaterialUploadJobs, useMaterialUploads } from "./MaterialUploadsContext";

vi.mock("../api/uploadIngress", () => ({
  computeFileFingerprint: async () => "test-fingerprint",
}));

const PROJECT = "C:\\projects\\沒有 Provider 的專案";

function Probe({ label }: { label: string }) {
  const store = useMaterialUploads(PROJECT);
  const jobs = useMaterialUploadJobs(store);
  return (
    <div>
      <span>{`${label}:${jobs.length}`}</span>
      <button
        type="button"
        onClick={() =>
          store.enqueue({ testItemId: "6.1.1", target: "UAV" }, [
            new File(["abcdef"], "共用佇列.bin", { type: "application/octet-stream" }),
          ])
        }
      >
        {`加入 ${label}`}
      </button>
    </div>
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("沒有 Provider 時的本機上傳佇列", () => {
  it("同一專案的多個面板共用同一個 store，不會建立第二份佇列", async () => {
    const server = new FakeUploadServer();
    server.install();
    server.holdChunks();
    const user = userEvent.setup();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(
      <QueryClientProvider client={queryClient}>
        <Probe label="甲" />
        <Probe label="乙" />
      </QueryClientProvider>,
    );

    expect(screen.getByText("甲:0")).toBeInTheDocument();
    expect(screen.getByText("乙:0")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "加入 甲" }));

    await waitFor(() => expect(screen.getByText("甲:1")).toBeInTheDocument());
    expect(screen.getByText("乙:1")).toBeInTheDocument();
    expect(server.createBodies).toHaveLength(1);
  });
});
