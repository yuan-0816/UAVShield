import { ApiRequestError } from "../api/client";
import {
  cancelInspectionMaterialUpload,
  completeInspectionMaterialUpload,
  createInspectionMaterialUpload,
  pauseInspectionMaterialUpload,
  reselectInspectionMaterialUpload,
  resumeInspectionMaterialUpload,
  sendInspectionMaterialUploadChunk,
  type InspectionMaterialRecord,
  type InspectionWorkTarget,
} from "../api/inspectionWork";
import { computeFileFingerprint } from "../api/uploadIngress";
import { uploadPercent } from "./uploadProgress";

/** Statuses shared with the external ingress job contract. */
export type MaterialUploadPhase =
  "waiting" | "uploading" | "paused" | "verifying" | "completed" | "failed" | "cancelled";

export type MaterialUploadJob = {
  key: string;
  uploadId: string | null;
  file: File;
  testItemId: string;
  target: InspectionWorkTarget;
  phase: MaterialUploadPhase;
  percent: number;
  confirmedOffset: number;
  sizeBytes: number;
  error: unknown;
  /** A restored server job must be verified against its file before writing. */
  restore: "reselect" | "resume" | null;
};

export type MaterialUploadDestination = {
  testItemId: string;
  target: InspectionWorkTarget;
};

export type MaterialUploadRestore = MaterialUploadDestination & {
  sizeBytes: number;
  confirmedOffset: number;
};

export type MaterialUploadStore = {
  projectPath: string;
  subscribe: (listener: () => void) => () => void;
  getJobs: () => MaterialUploadJob[];
  enqueue: (destination: MaterialUploadDestination, files: File[]) => void;
  /** Continue a server job after the inspector selected the original file. */
  reselect: (uploadId: string, file: File, restore: MaterialUploadRestore) => void;
  pause: (key: string) => void;
  resume: (key: string) => void;
  cancel: (key: string) => void;
  /** Mark a job cancelled locally after the caller already cancelled it. */
  markCancelled: (key: string) => void;
  retry: (key: string) => void;
  dismiss: (key: string) => void;
};

/** A large selection never floods the loopback API. */
export const MATERIAL_UPLOAD_CONCURRENCY = 2;
/** Transient chunk failures retry within one file, then the file needs help. */
export const MATERIAL_UPLOAD_RETRY_LIMIT = 5;

const FALLBACK_CHUNK_SIZE = 1024 * 1024;

type StoreOptions = {
  projectPath: string;
  onCompleted: (
    testItemId: string,
    target: InspectionWorkTarget,
    record: InspectionMaterialRecord,
  ) => void;
};

function isTransient(error: unknown): boolean {
  if (!(error instanceof ApiRequestError)) {
    return true;
  }
  return [
    "upload_offset_conflict",
    "upload_job_state",
    "upload_file_mismatch",
    "material_write_failed",
  ].every((code) => error.code !== code);
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function browserReady(): boolean {
  return navigator.onLine !== false && document.visibilityState !== "hidden";
}

/** Standby and offline waits are free: they never consume a retry attempt. */
function waitForBrowserReady(): Promise<void> {
  if (browserReady()) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const check = () => {
      if (!browserReady()) return;
      window.removeEventListener("online", check);
      window.removeEventListener("offline", check);
      document.removeEventListener("visibilitychange", check);
      resolve();
    };
    window.addEventListener("online", check);
    window.addEventListener("offline", check);
    document.addEventListener("visibilitychange", check);
  });
}

/**
 * The queue is project state, not panel state: it keeps the fixed destination
 * of every file and keeps transferring while the material panel or the whole
 * work editor is unmounted.
 */
export function createMaterialUploadStore(options: StoreOptions): MaterialUploadStore {
  let jobs: MaterialUploadJob[] = [];
  let counter = 0;
  const listeners = new Set<() => void>();

  function emit(): void {
    for (const listener of listeners) listener();
  }

  function find(key: string): MaterialUploadJob | undefined {
    return jobs.find((job) => job.key === key);
  }

  function replace(key: string, patch: Partial<MaterialUploadJob>): void {
    jobs = jobs.map((job) => (job.key === key ? { ...job, ...patch } : job));
    emit();
  }

  function pump(): void {
    const active = jobs.filter((job) => job.phase === "uploading").length;
    const slots = Math.max(0, MATERIAL_UPLOAD_CONCURRENCY - active);
    const waiting = jobs.filter((job) => job.phase === "waiting").slice(0, slots);
    for (const job of waiting) {
      void run(job.key);
    }
  }

  async function sendChunkWithRetry(key: string, uploadId: string, offset: number, chunk: Blob) {
    let attempt = 0;
    for (;;) {
      const current = find(key);
      if (current === undefined || current.phase !== "uploading") {
        throw new UploadStoppedError();
      }
      if (!browserReady()) {
        await waitForBrowserReady();
        continue;
      }
      try {
        return await sendInspectionMaterialUploadChunk({
          path: options.projectPath,
          uploadId,
          offset,
          chunk,
        });
      } catch (error) {
        const after = find(key);
        if (after === undefined || after.phase !== "uploading") {
          throw new UploadStoppedError();
        }
        if (!browserReady()) {
          // Standby or a dropped connection is not a failed attempt.
          await waitForBrowserReady();
          continue;
        }
        if (!isTransient(error) || attempt >= MATERIAL_UPLOAD_RETRY_LIMIT) {
          throw error;
        }
        attempt += 1;
        await delay(250 * attempt);
      }
    }
  }

  async function run(key: string): Promise<void> {
    const initial = find(key);
    if (initial === undefined || initial.phase !== "waiting") return;
    const file = initial.file;
    replace(key, {
      phase: "uploading",
      error: null,
      percent: uploadPercent(initial.confirmedOffset, initial.sizeBytes),
    });

    try {
      let uploadId = initial.uploadId;
      let confirmed = initial.confirmedOffset;
      let chunkSize = FALLBACK_CHUNK_SIZE;

      if (!browserReady()) {
        await waitForBrowserReady();
      }

      if (uploadId === null) {
        const fingerprint = await computeFileFingerprint(file);
        const created = await createInspectionMaterialUpload({
          path: options.projectPath,
          testItemId: initial.testItemId,
          target: initial.target,
          file,
          fingerprint,
        });
        uploadId = created.upload_id;
        confirmed = created.confirmed_offset;
        chunkSize = created.chunk_size > 0 ? created.chunk_size : FALLBACK_CHUNK_SIZE;
        replace(key, {
          uploadId,
          confirmedOffset: confirmed,
          percent: uploadPercent(confirmed, initial.sizeBytes),
        });
        const afterCreate = find(key);
        if (afterCreate === undefined || afterCreate.phase === "cancelled") {
          void cancelInspectionMaterialUpload(options.projectPath, uploadId).catch(() => undefined);
          return;
        }
        if (afterCreate.phase === "paused") {
          void pauseInspectionMaterialUpload(options.projectPath, uploadId).catch(() => undefined);
          return;
        }
      } else if (initial.restore === "reselect") {
        // The original file is checked against the job's fixed identity before
        // any byte moves; a different file is refused by the server.
        const fingerprint = await computeFileFingerprint(file);
        const verified = await reselectInspectionMaterialUpload({
          path: options.projectPath,
          uploadId,
          file,
          fingerprint,
        });
        confirmed = verified.confirmed_offset;
        chunkSize = verified.chunk_size > 0 ? verified.chunk_size : FALLBACK_CHUNK_SIZE;
        replace(key, {
          restore: null,
          confirmedOffset: confirmed,
          percent: uploadPercent(confirmed, initial.sizeBytes),
        });
      } else if (initial.restore === "resume") {
        try {
          const resumed = await resumeInspectionMaterialUpload(options.projectPath, uploadId);
          confirmed = resumed.confirmed_offset;
          chunkSize = resumed.chunk_size > 0 ? resumed.chunk_size : FALLBACK_CHUNK_SIZE;
        } catch (error) {
          // The job was not paused or failed after all (for example a network
          // failure): keep the known offset and let the next chunk decide.
          if (!(error instanceof ApiRequestError)) throw error;
        }
        replace(key, {
          restore: null,
          confirmedOffset: confirmed,
          percent: uploadPercent(confirmed, initial.sizeBytes),
        });
      }

      while (confirmed < initial.sizeBytes) {
        const current = find(key);
        if (current === undefined || current.phase !== "uploading") return;
        const end = Math.min(initial.sizeBytes, confirmed + chunkSize);
        const response = await sendChunkWithRetry(
          key,
          uploadId,
          confirmed,
          file.slice(confirmed, end),
        );
        confirmed = response.confirmed_offset;
        const afterChunk = find(key);
        if (afterChunk === undefined) return;
        replace(key, {
          confirmedOffset: confirmed,
          percent: uploadPercent(confirmed, initial.sizeBytes),
        });
        if (afterChunk.phase !== "uploading") return;
      }

      const beforeComplete = find(key);
      if (beforeComplete === undefined || beforeComplete.phase !== "uploading") return;
      replace(key, { phase: "verifying", percent: 100 });
      const record = await completeInspectionMaterialUpload(options.projectPath, uploadId);
      replace(key, { phase: "completed", confirmedOffset: initial.sizeBytes, percent: 100 });
      options.onCompleted(initial.testItemId, initial.target, record);
    } catch (error) {
      if (error instanceof UploadStoppedError) return;
      const current = find(key);
      if (current !== undefined && current.phase !== "paused" && current.phase !== "cancelled") {
        replace(key, { phase: "failed", error });
      }
    } finally {
      pump();
    }
  }

  function markCancelled(key: string): void {
    const job = find(key);
    if (job === undefined || job.phase === "completed" || job.phase === "cancelled") {
      return;
    }
    replace(key, { phase: "cancelled", error: null, restore: null });
    pump();
  }

  return {
    projectPath: options.projectPath,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getJobs() {
      return jobs;
    },
    enqueue(destination, files) {
      if (files.length === 0) return;
      const added: MaterialUploadJob[] = files.map((file) => ({
        key: `local-upload-${counter++}`,
        uploadId: null,
        file,
        testItemId: destination.testItemId,
        target: destination.target,
        phase: "waiting",
        percent: 0,
        confirmedOffset: 0,
        sizeBytes: file.size,
        error: null,
        restore: null,
      }));
      jobs = [...jobs, ...added];
      emit();
      pump();
    },
    reselect(uploadId, file, restore) {
      const existing = jobs.find((job) => job.uploadId === uploadId);
      const percent = uploadPercent(restore.confirmedOffset, restore.sizeBytes);
      if (existing !== undefined) {
        replace(existing.key, {
          file,
          phase: "waiting",
          error: null,
          restore: "reselect",
          confirmedOffset: restore.confirmedOffset,
          sizeBytes: restore.sizeBytes,
          percent,
        });
        pump();
        return;
      }
      jobs = [
        ...jobs,
        {
          key: `local-upload-${counter++}`,
          uploadId,
          file,
          testItemId: restore.testItemId,
          target: restore.target,
          phase: "waiting",
          percent,
          confirmedOffset: restore.confirmedOffset,
          sizeBytes: restore.sizeBytes,
          error: null,
          restore: "reselect",
        },
      ];
      emit();
      pump();
    },
    pause(key) {
      const job = find(key);
      if (job === undefined || (job.phase !== "waiting" && job.phase !== "uploading")) return;
      replace(key, { phase: "paused" });
      if (job.uploadId !== null) {
        void pauseInspectionMaterialUpload(options.projectPath, job.uploadId).catch(
          () => undefined,
        );
      }
    },
    resume(key) {
      const job = find(key);
      if (job === undefined || job.phase !== "paused") return;
      replace(key, { phase: "waiting", error: null });
      if (job.uploadId !== null && job.confirmedOffset < job.sizeBytes) {
        void resumeInspectionMaterialUpload(options.projectPath, job.uploadId).catch(
          () => undefined,
        );
      }
      pump();
    },
    cancel(key) {
      const job = find(key);
      if (job === undefined || job.phase === "completed" || job.phase === "cancelled") {
        return;
      }
      markCancelled(key);
      if (job.uploadId !== null) {
        void cancelInspectionMaterialUpload(options.projectPath, job.uploadId).catch(
          () => undefined,
        );
      }
    },
    markCancelled,
    retry(key) {
      const job = find(key);
      if (job === undefined || job.phase !== "failed") return;
      replace(key, {
        phase: "waiting",
        error: null,
        // A failed identity check still needs the original file, not a plain
        // resume of the old job.
        restore: job.restore === "reselect" ? "reselect" : job.uploadId === null ? null : "resume",
      });
      pump();
    },
    dismiss(key) {
      jobs = jobs.filter((job) => job.key !== key);
      emit();
    },
  };
}

/** Internal signal: the user paused, cancelled, or removed this job. */
class UploadStoppedError extends Error {
  constructor() {
    super("upload stopped");
    this.name = "UploadStoppedError";
  }
}

/**
 * Cancel a batch of server jobs and keep the local queue in step.
 *
 * The list action works on server rows, so a local row also exists in the
 * shared store. Marking it cancelled there is what stops its chunk loop and
 * makes the upload centre show 已取消 instead of a later network failure.
 */
export async function cancelUploadJobs(
  jobs: { upload_id: string }[],
  localJobs: MaterialUploadJob[],
  store: MaterialUploadStore,
  cancelRemote: (uploadId: string) => Promise<unknown>,
): Promise<void> {
  const localByUploadId = new Map<string, string>();
  for (const job of localJobs) {
    if (job.uploadId !== null) localByUploadId.set(job.uploadId, job.key);
  }
  for (const job of jobs) {
    await cancelRemote(job.upload_id);
    const localKey = localByUploadId.get(job.upload_id);
    if (localKey !== undefined) store.markCancelled(localKey);
  }
}
