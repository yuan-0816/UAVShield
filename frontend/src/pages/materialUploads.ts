import {
  cancelInspectionMaterialUpload,
  completeInspectionMaterialUpload,
  createInspectionMaterialUpload,
  pauseInspectionMaterialUpload,
  resumeInspectionMaterialUpload,
  sendInspectionMaterialUploadChunk,
  type InspectionMaterialRecord,
  type InspectionWorkTarget,
} from "../api/inspectionWork";
import { computeFileFingerprint } from "../api/uploadIngress";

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
};

export type MaterialUploadDestination = {
  testItemId: string;
  target: InspectionWorkTarget;
};

export type MaterialUploadStore = {
  projectPath: string;
  subscribe: (listener: () => void) => () => void;
  getJobs: () => MaterialUploadJob[];
  enqueue: (destination: MaterialUploadDestination, files: File[]) => void;
  pause: (key: string) => void;
  resume: (key: string) => void;
  cancel: (key: string) => void;
  retry: (key: string) => void;
  dismiss: (key: string) => void;
};

/** A large selection never floods the loopback API. */
export const MATERIAL_UPLOAD_CONCURRENCY = 2;

const FALLBACK_CHUNK_SIZE = 1024 * 1024;

type StoreOptions = {
  projectPath: string;
  onCompleted: (
    testItemId: string,
    target: InspectionWorkTarget,
    record: InspectionMaterialRecord,
  ) => void;
};

function percentOf(confirmedOffset: number, sizeBytes: number): number {
  if (sizeBytes <= 0) return 0;
  return Math.min(100, Math.round((confirmedOffset / sizeBytes) * 100));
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

  async function run(key: string): Promise<void> {
    const initial = find(key);
    if (initial === undefined || initial.phase !== "waiting") return;
    const file = initial.file;
    replace(key, {
      phase: "uploading",
      error: null,
      percent: percentOf(initial.confirmedOffset, initial.sizeBytes),
    });

    try {
      let uploadId = initial.uploadId;
      let confirmed = initial.confirmedOffset;
      let chunkSize = FALLBACK_CHUNK_SIZE;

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
          percent: percentOf(confirmed, initial.sizeBytes),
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
      }

      while (confirmed < initial.sizeBytes) {
        const current = find(key);
        if (current === undefined || current.phase !== "uploading") return;
        const end = Math.min(initial.sizeBytes, confirmed + chunkSize);
        const response = await sendInspectionMaterialUploadChunk({
          path: options.projectPath,
          uploadId,
          offset: confirmed,
          chunk: file.slice(confirmed, end),
        });
        confirmed = response.confirmed_offset;
        const afterChunk = find(key);
        if (afterChunk === undefined) return;
        replace(key, {
          confirmedOffset: confirmed,
          percent: percentOf(confirmed, initial.sizeBytes),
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
      const current = find(key);
      if (current !== undefined && current.phase !== "paused" && current.phase !== "cancelled") {
        replace(key, { phase: "failed", error });
      }
    } finally {
      pump();
    }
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
      }));
      jobs = [...jobs, ...added];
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
      replace(key, { phase: "cancelled" });
      if (job.uploadId !== null) {
        void cancelInspectionMaterialUpload(options.projectPath, job.uploadId).catch(
          () => undefined,
        );
      }
      pump();
    },
    retry(key) {
      const job = find(key);
      if (job === undefined || job.phase !== "failed") return;
      replace(key, { phase: "waiting", error: null });
      pump();
    },
    dismiss(key) {
      jobs = jobs.filter((job) => job.key !== key);
      emit();
    },
  };
}
