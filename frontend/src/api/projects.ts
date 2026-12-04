import { apiRequest } from "./client";
import type { components } from "./generated";

export type ProjectCreateRequest = components["schemas"]["ProjectCreateRequest"];
export type ProjectCreateResponse = components["schemas"]["ProjectCreateResponse"];
export type ProjectOpenRequest = components["schemas"]["ProjectOpenRequest"];
export type ProjectOpenResponse = components["schemas"]["ProjectOpenResponse"];
export type ProjectSaveRequest = components["schemas"]["ProjectSaveRequest"];
export type PhotoChange = components["schemas"]["PhotoChange"];
export type PhotoStageRequest = components["schemas"]["PhotoStageRequest"];
export type PhotoStageResponse = components["schemas"]["PhotoStageResponse"];
export type PhotoEditRequest = components["schemas"]["PhotoEditRequest"];
export type PhotoEditResponse = components["schemas"]["PhotoEditResponse"];
export type PhotoDiscardRequest = components["schemas"]["PhotoDiscardRequest"];
export type PhotoDiscardResponse = components["schemas"]["PhotoDiscardResponse"];

export function createProject(request: ProjectCreateRequest): Promise<ProjectCreateResponse> {
  return apiRequest<ProjectCreateResponse>("/api/projects", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
}

export function openProject(request: ProjectOpenRequest): Promise<ProjectOpenResponse> {
  return apiRequest<ProjectOpenResponse>("/api/projects/open", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
}

export function saveProject(request: ProjectSaveRequest): Promise<ProjectOpenResponse> {
  return apiRequest<ProjectOpenResponse>("/api/projects/save", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
}

export function stagePhoto(request: PhotoStageRequest): Promise<PhotoStageResponse> {
  return apiRequest<PhotoStageResponse>("/api/projects/photos/stage", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
}

export function discardStagedPhotos(request: PhotoDiscardRequest): Promise<PhotoDiscardResponse> {
  return apiRequest<PhotoDiscardResponse>("/api/projects/photos/discard", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
}

/** Save or clear one slot's edit state without touching the rest of the project. */
export function savePhotoEdit(request: PhotoEditRequest): Promise<PhotoEditResponse> {
  return apiRequest<PhotoEditResponse>("/api/projects/photos/edit", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
}

/** Project photo previews read the thumbnail; the editor reads the original. */
export function photoContentUrl(
  path: string,
  slotId: string,
  contentVersion: string | null,
  variant: "original" | "display" | "thumb" = "original",
): string {
  const params = new URLSearchParams({ path, slot_id: slotId, variant });
  if (contentVersion !== null && contentVersion !== "") {
    params.set("v", contentVersion);
  }
  return `/api/projects/photos/content?${params.toString()}`;
}

export type ProjectUploadSessionResponse = components["schemas"]["ProjectUploadSessionResponse"];
export type ProjectCloseResponse = components["schemas"]["ProjectCloseResponse"];
export type ProjectUploadEvent = components["schemas"]["ProjectUploadEvent"];
export type ProjectUploadEventsResponse = components["schemas"]["ProjectUploadEventsResponse"];

export function fetchUploadSession(path: string): Promise<ProjectUploadSessionResponse> {
  const params = new URLSearchParams({ path });
  return apiRequest<ProjectUploadSessionResponse>(
    `/api/projects/upload-session?${params.toString()}`,
  );
}

/**
 * Cursor feed of external uploads; without `after` the backend only
 * returns the current cursor as a baseline.
 */
export function fetchProjectUploadEvents(
  path: string,
  after?: number,
): Promise<ProjectUploadEventsResponse> {
  const params = new URLSearchParams({ path });
  if (after !== undefined) {
    params.set("after", String(after));
  }
  return apiRequest<ProjectUploadEventsResponse>(
    `/api/projects/upload-events?${params.toString()}`,
  );
}

export function closeProject(path: string): Promise<ProjectCloseResponse> {
  return apiRequest<ProjectCloseResponse>("/api/projects/close", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path }),
  });
}
