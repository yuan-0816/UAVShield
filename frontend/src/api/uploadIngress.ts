import { ApiRequestError, apiRequest, type ApiError } from "./client";
import type { components } from "./generated";

export type UploadDestinationsResponse = components["schemas"]["UploadDestinationsResponse"];
export type UploadDestination = components["schemas"]["UploadDestination"];
export type IngressMaterialRecord = components["schemas"]["InspectionMaterialRecord"];
export type UploadJobResponse = components["schemas"]["UploadJobResponse"];
export type UploadJobsResponse = components["schemas"]["UploadJobsResponse"];

export const UPLOAD_TOKEN_HEADER = "X-Upload-Token";

export function uploadTokenHeaders(token: string): Record<string, string> {
  return { [UPLOAD_TOKEN_HEADER]: token };
}

export function fetchUploadDestinations(token: string): Promise<UploadDestinationsResponse> {
  return apiRequest<UploadDestinationsResponse>("/upload/api/destinations", {
    headers: uploadTokenHeaders(token),
  });
}

export function createUploadJob(options: {
  token: string;
  testItemId: string;
  target: string;
  file: File;
  fingerprint: string;
  deviceId?: string;
}): Promise<UploadJobResponse> {
  const form = new FormData();
  form.append("test_item_id", options.testItemId);
  form.append("target", options.target);
  form.append("filename", options.file.name);
  form.append("content_type", options.file.type);
  form.append("size_bytes", String(options.file.size));
  form.append("fingerprint", options.fingerprint);
  // A per-page temporary id: the computer side can name this device without
  // creating an account, a name, or anything permanent.
  if (options.deviceId !== undefined) form.append("device_id", options.deviceId);
  return apiRequest<UploadJobResponse>("/upload/api/uploads", {
    method: "POST",
    headers: uploadTokenHeaders(options.token),
    body: form,
  });
}

export function fetchUploadJobs(token: string): Promise<UploadJobsResponse> {
  return apiRequest<UploadJobsResponse>("/upload/api/uploads", {
    headers: uploadTokenHeaders(token),
  });
}

export function fetchUploadJob(token: string, uploadId: string): Promise<UploadJobResponse> {
  return apiRequest<UploadJobResponse>(`/upload/api/uploads/${uploadId}`, {
    headers: uploadTokenHeaders(token),
  });
}

export function reselectUploadJob(options: {
  token: string;
  uploadId: string;
  file: File;
  fingerprint: string;
}): Promise<UploadJobResponse> {
  return apiRequest<UploadJobResponse>(`/upload/api/uploads/${options.uploadId}/reselect`, {
    method: "POST",
    headers: { ...uploadTokenHeaders(options.token), "Content-Type": "application/json" },
    body: JSON.stringify({ size_bytes: options.file.size, fingerprint: options.fingerprint }),
  });
}

export function completeUploadJob(token: string, uploadId: string): Promise<IngressMaterialRecord> {
  return apiRequest<IngressMaterialRecord>(`/upload/api/uploads/${uploadId}/complete`, {
    method: "POST",
    headers: uploadTokenHeaders(token),
  });
}

export function cancelUploadJob(token: string, uploadId: string): Promise<UploadJobResponse> {
  return apiRequest<UploadJobResponse>(`/upload/api/uploads/${uploadId}/cancel`, {
    method: "POST",
    headers: uploadTokenHeaders(token),
  });
}

/** One chunk is sent as raw bytes; progress is derived from confirmed offsets. */
export async function sendUploadChunk(options: {
  token: string;
  uploadId: string;
  offset: number;
  chunk: Blob;
}): Promise<UploadJobResponse> {
  const response = await fetch(
    `/upload/api/uploads/${options.uploadId}/chunks?offset=${options.offset}`,
    {
      method: "PUT",
      headers: {
        ...uploadTokenHeaders(options.token),
        "Content-Type": "application/octet-stream",
      },
      body: options.chunk,
    },
  );
  if (!response.ok) {
    let body: ApiError;
    try {
      body = (await response.json()) as ApiError;
    } catch {
      body = {
        code: "upload_failed",
        message_key: "errors.unexpected",
        field_path: null,
        params: {},
      };
    }
    throw new ApiRequestError(body);
  }
  return (await response.json()) as UploadJobResponse;
}

/**
 * A cheap content fingerprint: the first 256 KiB hashed with SHA-256. The
 * size is checked separately, so a different file with the same name cannot
 * silently resume another job.
 */
export async function computeFileFingerprint(file: File): Promise<string> {
  const sample = await file.slice(0, 256 * 1024).arrayBuffer();
  if (globalThis.crypto?.subtle === undefined) {
    return `${file.size}-${file.name}`;
  }
  const digest = await globalThis.crypto.subtle.digest("SHA-256", sample);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}
