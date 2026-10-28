import { apiRequest } from "./client";
import type { components } from "./generated";

export type DeclarationPreviewRequest = components["schemas"]["DeclarationPreviewRequest"];
export type DeclarationPreviewResponse = components["schemas"]["DeclarationPreviewResponse"];
export type DeclarationPreviewChange = components["schemas"]["DeclarationPreviewChange"];
export type DeclarationPreviewIssue = components["schemas"]["DeclarationPreviewIssue"];
export type DeclarationStageRequest = components["schemas"]["DeclarationStageRequest"];
export type DeclarationStageResponse = components["schemas"]["DeclarationStageResponse"];
export type DeclarationDiscardRequest = components["schemas"]["DeclarationDiscardRequest"];
export type DeclarationDiscardResponse = components["schemas"]["DeclarationDiscardResponse"];

export function previewDeclaration(
  request: DeclarationPreviewRequest,
): Promise<DeclarationPreviewResponse> {
  return apiRequest<DeclarationPreviewResponse>("/api/projects/declaration/preview", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
}

export function stageDeclaration(
  request: DeclarationStageRequest,
): Promise<DeclarationStageResponse> {
  return apiRequest<DeclarationStageResponse>("/api/projects/declaration/stage", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
}

export function discardStagedDeclaration(
  request: DeclarationDiscardRequest,
): Promise<DeclarationDiscardResponse> {
  return apiRequest<DeclarationDiscardResponse>("/api/projects/declaration/discard", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
}
