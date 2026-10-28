import { apiRequest } from "./client";
import type { components } from "./generated";

export type FolderPickResult = components["schemas"]["FolderPickResult"];

export function pickFolder(): Promise<FolderPickResult> {
  return apiRequest<FolderPickResult>("/api/picker/folder", { method: "POST" });
}
