import { apiRequest } from "./client";
import type { components } from "./generated";

export type ProjectUploadJob = components["schemas"]["ProjectUploadJobResponse"];
export type ProjectUploadJobsResponse = components["schemas"]["ProjectUploadJobsResponse"];
export type ProjectUploadDestination = components["schemas"]["ProjectUploadDestination"];
export type ProjectUploadReceivingResponse =
  components["schemas"]["ProjectUploadReceivingResponse"];

const BASE = "/api/projects/upload-jobs";

/** One shared cache key: the centre polls it and the toolbar reads it. */
export function projectUploadJobsQueryKey(path: string): readonly [string, string] {
  return ["project-upload-jobs", path] as const;
}

/**
 * Protocol statuses that still need the destination work to stay open.
 * `completed`, `cancelled` and `failed` are finished records; a committed
 * photo may still be making derivatives, which must not block completion.
 */
const BLOCKING_STATUSES = new Set(["pending", "uploading", "ready", "verifying", "paused"]);

export function isBlockingUploadStatus(status: string): boolean {
  return BLOCKING_STATUSES.has(status);
}

export function blockingUploadsForWork(
  jobs: ProjectUploadJob[],
  testItemId: string,
  target: string,
): ProjectUploadJob[] {
  return jobs.filter(
    (job) =>
      job.test_item_id === testItemId &&
      job.target === target &&
      isBlockingUploadStatus(job.status),
  );
}

function pathQuery(path: string): string {
  return new URLSearchParams({ path }).toString();
}

export function fetchProjectUploadJobs(path: string): Promise<ProjectUploadJobsResponse> {
  return apiRequest<ProjectUploadJobsResponse>(`${BASE}?${pathQuery(path)}`);
}

async function command(
  path: string,
  uploadId: string,
  action: "pause" | "resume" | "cancel",
  reason?: string,
): Promise<ProjectUploadJob> {
  return apiRequest<ProjectUploadJob>(`${BASE}/${uploadId}/${action}?${pathQuery(path)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(reason === undefined ? {} : { reason }),
  });
}

export function pauseProjectUpload(path: string, uploadId: string): Promise<ProjectUploadJob> {
  return command(path, uploadId, "pause");
}

export function resumeProjectUpload(path: string, uploadId: string): Promise<ProjectUploadJob> {
  return command(path, uploadId, "resume");
}

export function cancelProjectUpload(
  path: string,
  uploadId: string,
  reason?: string,
): Promise<ProjectUploadJob> {
  return command(path, uploadId, "cancel", reason);
}

async function setReceiving(
  path: string,
  testItemId: string,
  target: string,
  paused: boolean,
): Promise<ProjectUploadReceivingResponse> {
  const query = new URLSearchParams({ path, test_item_id: testItemId, target }).toString();
  return apiRequest<ProjectUploadReceivingResponse>(
    `${BASE}/receiving/${paused ? "pause" : "resume"}?${query}`,
    { method: "POST" },
  );
}

export function pauseUploadReceiving(
  path: string,
  testItemId: string,
  target: string,
): Promise<ProjectUploadReceivingResponse> {
  return setReceiving(path, testItemId, target, true);
}

export function resumeUploadReceiving(
  path: string,
  testItemId: string,
  target: string,
): Promise<ProjectUploadReceivingResponse> {
  return setReceiving(path, testItemId, target, false);
}

export function clearFinishedProjectUploads(path: string): Promise<number> {
  return apiRequest<{ cleared: number }>(`${BASE}/clear-finished?${pathQuery(path)}`, {
    method: "POST",
  }).then((response) => response.cleared);
}
