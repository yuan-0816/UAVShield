import { vi } from "vitest";

export type FakeUploadJob = {
  uploadId: string;
  testItemId: string;
  target: string;
  filename: string;
  sizeBytes: number;
  confirmedOffset: number;
  status: string;
  fingerprint: string;
};

function jsonResponse(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as Response;
}

type Deferred = { promise: Promise<void>; resolve: () => void };

function deferred(): Deferred {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

/**
 * A controllable stand-in for the loopback upload job API.
 *
 * Jobs report an unusually small chunk size, so even a tiny test file moves
 * through several observable chunks. `holdChunks` keeps every chunk request
 * pending until `releaseChunks`, which is what lets a test switch work in the
 * middle of a transfer.
 */
export class FakeUploadServer {
  jobs = new Map<string, FakeUploadJob>();
  createBodies: Record<string, unknown>[] = [];
  chunkOffsets: number[] = [];
  completed: string[] = [];
  paused: string[] = [];
  resumed: string[] = [];
  cancelled: string[] = [];
  reselectBodies: Record<string, unknown>[] = [];
  failNextChunk = false;
  /** Consecutive transient chunk failures that do not move the job state. */
  failChunkTimes = 0;
  gate: Deferred | null = null;
  materialsListCalls = 0;
  /** What the material list returns after each completion (1-based calls). */
  materialsResponse: (callIndex: number) => {
    photos: unknown[];
    files: unknown[];
  } = () => ({ photos: [], files: [] });
  private counter = 0;

  holdChunks(): void {
    this.gate = deferred();
  }

  releaseChunks(): void {
    const gate = this.gate;
    this.gate = null;
    gate?.resolve();
  }

  install(): void {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = new URL(String(input), "http://localhost");
      const method = init?.method ?? "GET";
      const path = url.pathname;

      if (path === "/api/inspection-work/material-uploads" && method === "POST") {
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        this.createBodies.push(body);
        return jsonResponse(this.create(body));
      }
      const chunk = /\/material-uploads\/([^/]+)\/chunks$/.exec(path);
      if (chunk !== null && method === "PUT") {
        const job = this.requireJob(chunk[1] ?? "");
        if (job.status === "failed") {
          return jsonResponse({ code: "upload_job_state" }, 409);
        }
        const offset = Number(url.searchParams.get("offset"));
        this.chunkOffsets.push(offset);
        await this.gate?.promise;
        if (this.failNextChunk) {
          this.failNextChunk = false;
          job.status = "failed";
          return jsonResponse(
            {
              code: "material_write_failed",
              message_key: "errors.inspectionWork.materialWriteFailed",
              field_path: null,
              params: {},
              issues: [],
            },
            500,
          );
        }
        if (this.failChunkTimes > 0) {
          this.failChunkTimes -= 1;
          return jsonResponse(
            {
              code: "upload_failed",
              message_key: "errors.unexpected",
              field_path: null,
              params: {},
              issues: [],
            },
            503,
          );
        }
        const size = (init?.body as Blob).size;
        if (offset !== job.confirmedOffset) {
          return jsonResponse({ code: "upload_offset_conflict" }, 409);
        }
        job.confirmedOffset += size;
        job.status = job.confirmedOffset === job.sizeBytes ? "ready" : "uploading";
        return jsonResponse(this.jobBody(job));
      }
      const reselect = /\/material-uploads\/([^/]+)\/reselect$/.exec(path);
      if (reselect !== null && method === "POST") {
        const job = this.requireJob(reselect[1] ?? "");
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        this.reselectBodies.push(body);
        if (
          Number(body["size_bytes"]) !== job.sizeBytes ||
          String(body["fingerprint"]) !== job.fingerprint
        ) {
          return jsonResponse({ code: "upload_file_mismatch" }, 409);
        }
        job.status = job.confirmedOffset === job.sizeBytes ? "ready" : "uploading";
        return jsonResponse(this.jobBody(job));
      }
      const command = /\/material-uploads\/([^/]+)\/(complete|pause|resume|cancel)$/.exec(path);
      if (command !== null && method === "POST") {
        const job = this.requireJob(command[1] ?? "");
        const action = command[2];
        if (action === "complete") {
          this.completed.push(job.uploadId);
          job.status = "completed";
          return jsonResponse({
            material_id: `material-${this.completed.length}`,
            kind: "file",
          });
        }
        if (action === "pause") {
          this.paused.push(job.uploadId);
          job.status = "paused";
        } else if (action === "resume") {
          this.resumed.push(job.uploadId);
          job.status = job.confirmedOffset === 0 ? "pending" : "uploading";
        } else {
          this.cancelled.push(job.uploadId);
          job.status = "cancelled";
        }
        return jsonResponse(this.jobBody(job));
      }

      if (path === "/api/inspection-work/materials/scan") {
        return jsonResponse({ photos: [], files: [] });
      }
      if (path === "/api/inspection-work/materials/trash") {
        return jsonResponse({ items: [] });
      }
      if (path === "/api/inspection-work/materials") {
        this.materialsListCalls += 1;
        return jsonResponse(this.materialsResponse(this.materialsListCalls));
      }
      throw new Error(`unexpected ${method} ${path}`);
    });
  }

  private create(body: Record<string, unknown>): unknown {
    this.counter += 1;
    const job: FakeUploadJob = {
      uploadId: `upload-${this.counter}`,
      testItemId: String(body["test_item_id"]),
      target: String(body["target"]),
      filename: String(body["filename"]),
      sizeBytes: Number(body["size_bytes"]),
      confirmedOffset: 0,
      status: "pending",
      fingerprint: String(body["fingerprint"] ?? ""),
    };
    this.jobs.set(job.uploadId, job);
    return this.jobBody(job);
  }

  private requireJob(uploadId: string): FakeUploadJob {
    const job = this.jobs.get(uploadId);
    if (job === undefined) throw new Error(`unknown job ${uploadId}`);
    return job;
  }

  private jobBody(job: FakeUploadJob): unknown {
    return {
      upload_id: job.uploadId,
      test_item_id: job.testItemId,
      target: job.target,
      original_filename: job.filename,
      size_bytes: job.sizeBytes,
      chunk_size: 2,
      confirmed_offset: job.confirmedOffset,
      status: job.status,
      expires_at: "2099-01-01T00:00:00",
    };
  }
}
