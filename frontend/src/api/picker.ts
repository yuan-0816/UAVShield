import { apiRequest } from "./client";
import type { components } from "./generated";

export type FolderPickResult = components["schemas"]["FolderPickResult"];
export type DocxPickResult = components["schemas"]["DocxPickResult"];

export function pickFolder(): Promise<FolderPickResult> {
  return apiRequest<FolderPickResult>("/api/picker/folder", { method: "POST" });
}

export function pickDocx(): Promise<DocxPickResult> {
  return apiRequest<DocxPickResult>("/api/picker/docx", { method: "POST" });
}
