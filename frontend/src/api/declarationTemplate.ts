import { apiRequest } from "./client";
import type { components } from "./generated";

export type TemplateSelection = components["schemas"]["TemplateSelection"];
export type TemplateScanResponse = components["schemas"]["TemplateScanResponse"];
export type TemplateScanRow = components["schemas"]["TemplateScanRow"];
export type TemplateScanIssue = components["schemas"]["TemplateScanIssue"];
export type TemplateSyncPlanResponse = components["schemas"]["TemplateSyncPlanResponse"];
export type TemplateSyncApplyResponse = components["schemas"]["TemplateSyncApplyResponse"];
export type TemplateSyncDisconnectResponse =
  components["schemas"]["TemplateSyncDisconnectResponse"];
export type TemplateUnlockResponse = components["schemas"]["TemplateUnlockResponse"];
export type TemplateApprovalStatus = components["schemas"]["TemplateApprovalStatus"];

export function fetchTemplateSelection(): Promise<TemplateSelection> {
  return apiRequest<TemplateSelection>("/api/declaration-template/selection");
}

export function saveTemplateSelection(path: string): Promise<TemplateSelection> {
  return apiRequest<TemplateSelection>("/api/declaration-template/selection", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path }),
  });
}

export function scanDeclarationTemplate(): Promise<TemplateScanResponse> {
  return apiRequest<TemplateScanResponse>("/api/declaration-template/scan", {
    method: "POST",
  });
}

export function fetchSyncPlan(): Promise<TemplateSyncPlanResponse> {
  return apiRequest<TemplateSyncPlanResponse>("/api/declaration-template/sync-plan", {
    method: "POST",
  });
}

export function applySyncPlan(): Promise<TemplateSyncApplyResponse> {
  return apiRequest<TemplateSyncApplyResponse>("/api/declaration-template/sync-apply", {
    method: "POST",
  });
}

export function disconnectSyncTag(tag: string): Promise<TemplateSyncDisconnectResponse> {
  return apiRequest<TemplateSyncDisconnectResponse>("/api/declaration-template/sync-disconnect", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tag }),
  });
}

export function unlockTemplateForEdit(): Promise<TemplateUnlockResponse> {
  return apiRequest<TemplateUnlockResponse>("/api/declaration-template/unlock", {
    method: "POST",
  });
}

export function fetchTemplateApproval(): Promise<TemplateApprovalStatus> {
  return apiRequest<TemplateApprovalStatus>("/api/declaration-template/approval");
}

export function approveTemplate(): Promise<TemplateApprovalStatus> {
  return apiRequest<TemplateApprovalStatus>("/api/declaration-template/approve", {
    method: "POST",
  });
}
