import { apiRequest } from "./client";
import type { components } from "./generated";

export type TemplateSelection = components["schemas"]["TemplateSelection"];
export type TemplateScanResponse = components["schemas"]["TemplateScanResponse"];
export type TemplateScanRow = components["schemas"]["TemplateScanRow"];
export type TemplateScanIssue = components["schemas"]["TemplateScanIssue"];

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
