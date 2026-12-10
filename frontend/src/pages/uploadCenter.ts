import type { ProjectUploadJob } from "../api/uploadCenter";
import type { InspectionWorkTarget } from "../api/inspectionWork";
import type { MaterialUploadJob, MaterialUploadPhase } from "./materialUploads";
import { uploadPercent } from "./uploadProgress";

/**
 * Display phases of the upload centre.
 *
 * The backend keeps protocol states (pending, ready, expired, ...). The centre
 * translates them into the words an inspector uses, so both local and external
 * work read the same way in one list.
 */
export const INSPECTOR_CANCELLED_REASON = "inspector_cancelled";

export type UploadCenterPhase =
  | "waiting"
  | "uploading"
  | "paused"
  | "needs_reselect"
  | "verifying"
  | "uploaded"
  | "processing"
  | "success"
  | "failed"
  | "cancelled";

export type UploadCenterRow = {
  key: string;
  /** Backend upload id, null while a local selection has not started yet. */
  uploadId: string | null;
  /** Key of the local store job that owns the live transfer, if any. */
  localKey: string | null;
  filename: string;
  testItemId: string;
  testItemName: string;
  target: InspectionWorkTarget;
  targetActive: boolean;
  source: string;
  phase: UploadCenterPhase;
  percent: number;
  sizeBytes: number;
  confirmedOffset: number;
  cancelReason: string | null;
};

export const LOCAL_SOURCE = "local";

function phaseFromLocal(phase: MaterialUploadPhase): UploadCenterPhase {
  return phase === "completed" ? "success" : phase;
}

/**
 * A local job that no longer has a live store entry can only continue after
 * the inspector selects the original file again; its confirmed chunks are
 * still on the server. Deriving this keeps the row honest after a reload.
 */
function phaseFromBackend(job: ProjectUploadJob): UploadCenterPhase {
  switch (job.status) {
    case "pending":
      return job.source === LOCAL_SOURCE ? "needs_reselect" : "waiting";
    case "uploading":
      return job.source === LOCAL_SOURCE ? "needs_reselect" : "uploading";
    case "paused":
      return job.source === LOCAL_SOURCE ? "needs_reselect" : "paused";
    case "ready":
      return "uploaded";
    case "verifying":
      return "verifying";
    case "completed":
      // A committed photo whose previews are still being made is not done yet.
      return job.derived_status === "processing" ? "processing" : "success";
    case "cancelled":
      return "cancelled";
    case "failed":
    case "expired":
    default:
      return "failed";
  }
}

/**
 * One project queue: backend rows carry destinations and external devices,
 * the local store carries the live transfer of this computer's own queue.
 * A job that exists in both is one row, driven by the local store.
 */
export function composeUploadCenterRows(
  backendJobs: ProjectUploadJob[],
  localJobs: MaterialUploadJob[],
): UploadCenterRow[] {
  const localByUploadId = new Map<string, MaterialUploadJob>();
  for (const job of localJobs) {
    if (job.uploadId !== null) localByUploadId.set(job.uploadId, job);
  }

  const rows: UploadCenterRow[] = [];
  const merged = new Set<string>();
  for (const job of backendJobs) {
    const local = localByUploadId.get(job.upload_id);
    if (local !== undefined) {
      merged.add(local.key);
    }
    rows.push({
      key: job.upload_id,
      uploadId: job.upload_id,
      localKey: local === undefined ? null : local.key,
      filename: job.original_filename,
      testItemId: job.test_item_id,
      testItemName: job.test_item_name,
      target: job.target,
      targetActive: job.target_active,
      source: job.source,
      phase:
        local === undefined
          ? phaseFromBackend(job)
          : local.phase === "completed"
            ? job.derived_status === "processing"
              ? "processing"
              : "success"
            : phaseFromLocal(local.phase),
      percent:
        local === undefined ? uploadPercent(job.confirmed_offset, job.size_bytes) : local.percent,
      sizeBytes: job.size_bytes,
      confirmedOffset: job.confirmed_offset,
      cancelReason: job.cancel_reason ?? null,
    });
  }

  for (const job of localJobs) {
    if (merged.has(job.key)) continue;
    rows.push({
      key: job.key,
      uploadId: job.uploadId,
      localKey: job.key,
      filename: job.file.name,
      testItemId: job.testItemId,
      // A waiting selection has no backend row yet, so its display name is
      // not known here; the destination still shows the stable identifier.
      testItemName: "",
      target: job.target,
      targetActive: true,
      source: LOCAL_SOURCE,
      phase: phaseFromLocal(job.phase),
      percent: job.percent,
      sizeBytes: job.sizeBytes,
      confirmedOffset: job.confirmedOffset,
      cancelReason: null,
    });
  }
  return rows;
}

/** Sessions number devices by first appearance and never persist an identity. */
export function deviceNumbers(rows: UploadCenterRow[]): Map<string, number> {
  const numbers = new Map<string, number>();
  for (const row of rows) {
    if (row.source === LOCAL_SOURCE || numbers.has(row.source)) continue;
    numbers.set(row.source, numbers.size + 1);
  }
  return numbers;
}

/** Finished records stay until the inspector clears them. */
export function isFinishedPhase(phase: UploadCenterPhase): boolean {
  return phase === "success" || phase === "cancelled" || phase === "failed";
}

/** Only work that has not been committed can be cancelled. */
export function isCancellablePhase(phase: UploadCenterPhase): boolean {
  return !isFinishedPhase(phase) && phase !== "processing";
}

export function countUnfinished(rows: UploadCenterRow[]): number {
  return rows.filter((row) => !isFinishedPhase(row.phase)).length;
}

export function destinationText(row: UploadCenterRow): string {
  const item = row.testItemName === "" ? row.testItemId : `${row.testItemId} ${row.testItemName}`;
  return `${item} · ${row.target}`;
}
