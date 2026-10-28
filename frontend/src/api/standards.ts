import { apiRequest } from "./client";
import type { components } from "./generated";

export type StandardDocument = components["schemas"]["StandardDocument"];
export type StandardCatalog = components["schemas"]["StandardCatalog"];
export type StandardVersionSummary = components["schemas"]["StandardVersionSummary"];
export type StandardIdentityUpdate = components["schemas"]["StandardIdentityUpdate"];

export function fetchStandards(): Promise<StandardCatalog> {
  return apiRequest<StandardCatalog>("/api/standards");
}

export function createStandardDraft(): Promise<StandardDocument> {
  return apiRequest<StandardDocument>("/api/standards", { method: "POST" });
}

export function fetchStandard(standardVersionId: string): Promise<StandardDocument> {
  return apiRequest<StandardDocument>(`/api/standards/${standardVersionId}`);
}

export function updateStandardIdentity(
  standardVersionId: string,
  update: StandardIdentityUpdate,
): Promise<StandardDocument> {
  return apiRequest<StandardDocument>(`/api/standards/${standardVersionId}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(update),
  });
}
