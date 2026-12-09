import { waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ApiRequestError } from "../api/client";
import { FakeUploadServer } from "../test/fakeMaterialUploadServer";
import {
  MATERIAL_UPLOAD_RETRY_LIMIT,
  cancelUploadJobs,
  createMaterialUploadStore,
  type MaterialUploadStore,
} from "./materialUploads";

vi.mock("../api/uploadIngress", () => ({
  computeFileFingerprint: async () => "test-fingerprint",
}));

const PROJECT = "C:\\projects\\上傳佇列專案";
const DESTINATION = { testItemId: "6.1.1", target: "UAV" as const };

function makeStore(): MaterialUploadStore {
  return createMaterialUploadStore({
    projectPath: PROJECT,
    onCompleted: () => undefined,
  });
}

function fileOf(content: string): File {
  return new File([content], "測試.bin", { type: "application/octet-stream" });
}

function setOnline(online: boolean): void {
  Object.defineProperty(navigator, "onLine", { configurable: true, value: online });
}

let originalOnLine: boolean;

beforeEach(() => {
  originalOnLine = navigator.onLine;
});

afterEach(() => {
  setOnline(originalOnLine);
  vi.restoreAllMocks();
});

describe("本機上傳佇列的暫時性錯誤", () => {
  it("暫時性錯誤最多重試五次，之後只讓該檔失敗", async () => {
    const server = new FakeUploadServer();
    server.install();
    server.failChunkTimes = 99;
    const store = makeStore();

    store.enqueue(DESTINATION, [fileOf("abcdef")]);

    await waitFor(
      () => {
        expect(store.getJobs()[0]?.phase).toBe("failed");
      },
      { timeout: 12000, interval: 50 },
    );
    // The first attempt plus exactly five retries at the same confirmed offset.
    expect(server.chunkOffsets).toEqual(Array(MATERIAL_UPLOAD_RETRY_LIMIT + 1).fill(0));
    expect(server.completed).toEqual([]);
    expect(store.getJobs()[0]?.error).toBeInstanceOf(ApiRequestError);
  }, 15000);

  it("離線時暫停傳送，恢復連線後才開始且不消耗重試次數", async () => {
    const server = new FakeUploadServer();
    server.install();
    setOnline(false);
    const store = makeStore();

    store.enqueue(DESTINATION, [fileOf("abcdef")]);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(server.createBodies).toEqual([]);
    expect(store.getJobs()[0]?.phase).toBe("uploading");

    setOnline(true);
    window.dispatchEvent(new Event("online"));

    await waitFor(
      () => {
        expect(server.completed).toEqual(["upload-1"]);
      },
      { timeout: 5000, interval: 50 },
    );
    expect(server.chunkOffsets).toEqual([0, 2, 4]);
    expect(store.getJobs()[0]?.phase).toBe("completed");
  });

  it("重新選取原檔後從已確認 offset 續傳，不重新建立工作", async () => {
    const server = new FakeUploadServer();
    server.install();
    server.jobs.set("upload-restored", {
      uploadId: "upload-restored",
      testItemId: "6.1.1",
      target: "UAV",
      filename: "原始.bin",
      sizeBytes: 6,
      confirmedOffset: 2,
      status: "uploading",
      fingerprint: "test-fingerprint",
    });
    const store = makeStore();

    store.reselect("upload-restored", fileOf("abcdef"), {
      testItemId: "6.1.1",
      target: "UAV",
      sizeBytes: 6,
      confirmedOffset: 2,
    });

    await waitFor(
      () => {
        expect(server.completed).toEqual(["upload-restored"]);
      },
      { timeout: 5000, interval: 50 },
    );
    expect(server.reselectBodies).toEqual([{ size_bytes: 6, fingerprint: "test-fingerprint" }]);
    expect(server.chunkOffsets).toEqual([2, 4]);
    expect(server.createBodies).toEqual([]);
    expect(store.getJobs()[0]?.phase).toBe("completed");
  });

  it("批次取消會同步本機佇列，進行中的區塊不再完成", async () => {
    const server = new FakeUploadServer();
    server.install();
    server.holdChunks();
    const store = makeStore();

    store.enqueue(DESTINATION, [fileOf("abcdef")]);
    await waitFor(() => expect(server.chunkOffsets).toEqual([0]), { interval: 20 });

    await cancelUploadJobs(
      [{ upload_id: "upload-1" }],
      store.getJobs(),
      store,
      async () => undefined,
    );

    expect(store.getJobs()[0]?.phase).toBe("cancelled");
    server.releaseChunks();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(server.completed).toEqual([]);
  });
});
