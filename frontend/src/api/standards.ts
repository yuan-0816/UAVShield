import { apiRequest } from "./client";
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
