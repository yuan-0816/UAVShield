import { apiRequest } from "./client";
import type { components } from "./generated";

export type ProjectInfoCatalog = components["schemas"]["ProjectInfoCatalog"];
export type ProjectInfoGroup = components["schemas"]["ProjectInfoGroup"];
export type ProjectInfoField = components["schemas"]["ProjectInfoField"];

export type ProjectInfoCatalogUpdate = components["schemas"]["ProjectInfoCatalogUpdate"];

export function fetchProjectInfoCatalog(): Promise<ProjectInfoCatalog> {
  return apiRequest<ProjectInfoCatalog>("/api/project-information/catalog");
}

export function saveProjectInfoCatalog(
  catalog: ProjectInfoCatalogUpdate,
): Promise<ProjectInfoCatalog> {
  return apiRequest<ProjectInfoCatalog>("/api/project-information/catalog", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(catalog),
  });
}
