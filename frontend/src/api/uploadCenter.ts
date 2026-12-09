import { apiRequest } from "./client";
import type { components } from "./generated";

export type ProjectUploadJob = components["schemas"]["ProjectUploadJobResponse"];
export type ProjectUploadJobsResponse = components["schemas"]["ProjectUploadJobsResponse"];

const BASE = "/api/projects/upload-jobs";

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

export function clearFinishedProjectUploads(path: string): Promise<number> {
  return apiRequest<{ cleared: number }>(`${BASE}/clear-finished?${pathQuery(path)}`, {
    method: "POST",
  }).then((response) => response.cleared);
}
