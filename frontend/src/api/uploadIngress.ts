import { apiRequest } from "./client";
import type { components } from "./generated";

export type UploadDestinationsResponse = components["schemas"]["UploadDestinationsResponse"];
export type UploadDestination = components["schemas"]["UploadDestination"];
export type IngressMaterialRecord = components["schemas"]["InspectionMaterialRecord"];

export const UPLOAD_TOKEN_HEADER = "X-Upload-Token";

export function uploadTokenHeaders(token: string): Record<string, string> {
  return { [UPLOAD_TOKEN_HEADER]: token };
}

export function fetchUploadDestinations(token: string): Promise<UploadDestinationsResponse> {
  return apiRequest<UploadDestinationsResponse>("/upload/api/destinations", {
    headers: uploadTokenHeaders(token),
  });
}

export function uploadIngressMaterial(
  token: string,
  request: { test_item_id: string; target: string; file: File },
): Promise<IngressMaterialRecord> {
  const body = new FormData();
  body.append("test_item_id", request.test_item_id);
  body.append("target", request.target);
  body.append("file", request.file);
  return apiRequest<IngressMaterialRecord>("/upload/api/materials", {
    method: "POST",
    headers: uploadTokenHeaders(token),
    body,
  });
}
