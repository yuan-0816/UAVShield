import { apiRequest, apiRequestVoid } from "./client";
import type { components } from "./generated";

export type ProjectTool = components["schemas"]["ProjectTool"];
export type ProjectToolsResponse = components["schemas"]["ProjectToolsResponse"];
export type ProjectToolAddRequest = components["schemas"]["ProjectToolAddRequest"];
export type ProjectToolUpdateRequest = components["schemas"]["ProjectToolUpdateRequest"];

export function fetchProjectTools(path: string): Promise<ProjectToolsResponse> {
  const params = new URLSearchParams({ path });
  return apiRequest<ProjectToolsResponse>(`/api/inspection-tools/project?${params.toString()}`);
}

export function addProjectTool(request: ProjectToolAddRequest): Promise<ProjectTool> {
  return apiRequest<ProjectTool>("/api/inspection-tools/project", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
}

export function updateProjectTool(
  toolId: string,
  request: ProjectToolUpdateRequest,
): Promise<ProjectTool> {
  return apiRequest<ProjectTool>(`/api/inspection-tools/project/${toolId}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
}

export function deleteProjectTool(toolId: string, path: string): Promise<void> {
  const params = new URLSearchParams({ path });
  return apiRequestVoid(`/api/inspection-tools/project/${toolId}?${params.toString()}`, {
    method: "DELETE",
  });
}
