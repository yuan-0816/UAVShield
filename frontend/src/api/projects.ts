import { apiRequest } from "./client";
import type { components } from "./generated";

export type ProjectCreateRequest = components["schemas"]["ProjectCreateRequest"];
export type ProjectCreateResponse = components["schemas"]["ProjectCreateResponse"];
export type ProjectOpenRequest = components["schemas"]["ProjectOpenRequest"];
export type ProjectOpenResponse = components["schemas"]["ProjectOpenResponse"];
export type ProjectSaveRequest = components["schemas"]["ProjectSaveRequest"];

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
