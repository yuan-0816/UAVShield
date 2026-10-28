import { apiRequest } from "./client";
import type { components } from "./generated";

export type ProjectCreateRequest = components["schemas"]["ProjectCreateRequest"];
export type ProjectCreateResponse = components["schemas"]["ProjectCreateResponse"];

export function createProject(request: ProjectCreateRequest): Promise<ProjectCreateResponse> {
  return apiRequest<ProjectCreateResponse>("/api/projects", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
}
