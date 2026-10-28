import { apiRequest, apiRequestVoid } from "./client";
import type { components } from "./generated";

export type StandardDocument = components["schemas"]["StandardDocument"];
export type StandardCatalog = components["schemas"]["StandardCatalog"];
export type StandardVersionSummary = components["schemas"]["StandardVersionSummary"];
export type StandardDraftUpdate = components["schemas"]["StandardDraftUpdate"];
export type StandardChapter = components["schemas"]["Chapter"];
export type StandardTestItem = components["schemas"]["TestItem"];

export function fetchStandards(): Promise<StandardCatalog> {
  return apiRequest<StandardCatalog>("/api/standards");
}

export function createStandardDraft(): Promise<StandardDocument> {
  return apiRequest<StandardDocument>("/api/standards", { method: "POST" });
}

export function fetchStandard(standardVersionId: string): Promise<StandardDocument> {
  return apiRequest<StandardDocument>(`/api/standards/${standardVersionId}`);
}

export function updateStandardDraft(
  standardVersionId: string,
  update: StandardDraftUpdate,
): Promise<StandardDocument> {
  return apiRequest<StandardDocument>(`/api/standards/${standardVersionId}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(update),
  });
}

export function activateStandard(standardVersionId: string): Promise<StandardDocument> {
  return apiRequest<StandardDocument>(`/api/standards/${standardVersionId}/activate`, {
    method: "POST",
  });
}

export function deactivateStandard(standardVersionId: string): Promise<StandardDocument> {
  return apiRequest<StandardDocument>(`/api/standards/${standardVersionId}/deactivate`, {
    method: "POST",
  });
}

export function returnStandardToDraft(standardVersionId: string): Promise<StandardDocument> {
  return apiRequest<StandardDocument>(`/api/standards/${standardVersionId}/return-to-draft`, {
    method: "POST",
  });
}

export function copyStandardVersion(
  standardVersionId: string,
  version: string,
): Promise<StandardDocument> {
  return apiRequest<StandardDocument>(`/api/standards/${standardVersionId}/copy`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ version }),
  });
}

export function deleteStandardVersion(standardVersionId: string): Promise<void> {
  return apiRequestVoid(`/api/standards/${standardVersionId}`, { method: "DELETE" });
}
