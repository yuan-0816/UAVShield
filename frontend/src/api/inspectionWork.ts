import { apiRequest } from "./client";
import type { components } from "./generated";

export type InspectionWorkspaceResponse = components["schemas"]["InspectionWorkspaceResponse"];
export type InspectionChapterNav = components["schemas"]["InspectionChapterNav"];
export type InspectionTestItemNav = components["schemas"]["InspectionTestItemNav"];
export type InspectionWorkSummary = components["schemas"]["InspectionWorkSummary"];
export type InspectionWorkResponse = components["schemas"]["InspectionWorkResponse"];
export type InspectionWorkSaveRequest = components["schemas"]["InspectionWorkSaveRequest"];
export type InspectionModeSwitchRequest = components["schemas"]["InspectionModeSwitchRequest"];
export type InspectionCanvasNode = components["schemas"]["InspectionCanvasNode"];
export type InspectionScenario = components["schemas"]["InspectionScenario"];
export type InspectionCanvasCommandRequest =
  components["schemas"]["InspectionCanvasCommandRequest"];
export type InspectionMode = InspectionModeSwitchRequest["mode"];
export type InspectionWorkTarget = InspectionWorkResponse["target"];
export type InspectionWorkStatus = InspectionWorkResponse["status"];

export function fetchInspectionWorkspace(path: string): Promise<InspectionWorkspaceResponse> {
  const params = new URLSearchParams({ path });
  return apiRequest<InspectionWorkspaceResponse>(
    `/api/inspection-work/workspace?${params.toString()}`,
  );
}

export function fetchInspectionWork(
  path: string,
  testItemId: string,
  target: InspectionWorkTarget,
): Promise<InspectionWorkResponse> {
  const params = new URLSearchParams({ path, test_item_id: testItemId, target });
  return apiRequest<InspectionWorkResponse>(`/api/inspection-work/work?${params.toString()}`);
}

export function saveInspectionWork(
  request: InspectionWorkSaveRequest,
): Promise<InspectionWorkResponse> {
  return apiRequest<InspectionWorkResponse>("/api/inspection-work/work", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
}

export function switchInspectionMode(
  request: InspectionModeSwitchRequest,
): Promise<InspectionTestItemNav> {
  return apiRequest<InspectionTestItemNav>("/api/inspection-work/mode", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
}

function postCanvasCommand(
  path: string,
  request: InspectionCanvasCommandRequest,
): Promise<InspectionWorkResponse> {
  return apiRequest<InspectionWorkResponse>(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
}

export function createInspectionScenario(
  request: InspectionCanvasCommandRequest,
): Promise<InspectionWorkResponse> {
  return postCanvasCommand("/api/inspection-work/scenario", request);
}

export function createInspectionCommonStep(
  request: InspectionCanvasCommandRequest,
): Promise<InspectionWorkResponse> {
  return postCanvasCommand("/api/inspection-work/common-step", request);
}

export function createInspectionScenarioStep(
  request: InspectionCanvasCommandRequest,
): Promise<InspectionWorkResponse> {
  return postCanvasCommand("/api/inspection-work/scenario-step", request);
}
