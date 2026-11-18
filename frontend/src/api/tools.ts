import { apiRequest, apiRequestVoid } from "./client";
import type { components } from "./generated";

export type InspectionTool = components["schemas"]["InspectionTool"];
export type InspectionToolListResponse = components["schemas"]["InspectionToolListResponse"];

export function fetchInspectionTools(): Promise<InspectionToolListResponse> {
  return apiRequest<InspectionToolListResponse>("/api/tools");
}

export function createInspectionTool(input: {
  name: string;
  version: string;
}): Promise<InspectionTool> {
  return apiRequest<InspectionTool>("/api/tools", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export function updateInspectionTool(
  toolId: string,
  input: { name: string; version?: string },
): Promise<InspectionTool> {
  return apiRequest<InspectionTool>(`/api/tools/${toolId}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export function setInspectionToolActive(toolId: string, active: boolean): Promise<InspectionTool> {
  return apiRequest<InspectionTool>(`/api/tools/${toolId}/${active ? "activate" : "deactivate"}`, {
    method: "POST",
  });
}

export function deleteInspectionTool(toolId: string): Promise<void> {
  return apiRequestVoid(`/api/tools/${toolId}`, { method: "DELETE" });
}
