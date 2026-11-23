import { ApiRequestError, apiRequest, type ApiError } from "./client";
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

function uploadError(request: XMLHttpRequest): ApiRequestError {
  const body = request.response as ApiError | null;
  if (body !== null && typeof body === "object" && "code" in body) {
    return new ApiRequestError(body);
  }
  return new ApiRequestError({
    code: "upload_failed",
    message_key: "errors.unexpected",
    field_path: null,
    params: {},
  });
}

/** Single file upload with progress: XHR is used because fetch cannot report
 * upload progress for large files. The session token travels in the ingress
 * header, never in a query string. */
export function uploadIngressMaterial(options: {
  token: string;
  testItemId: string;
  target: string;
  file: File;
  onProgress?: (percent: number) => void;
}): Promise<IngressMaterialRecord> {
  const { token, testItemId, target, file, onProgress } = options;
  return new Promise<IngressMaterialRecord>((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", "/upload/api/materials");
    request.responseType = "json";
    request.setRequestHeader(UPLOAD_TOKEN_HEADER, token);
    request.upload.addEventListener("progress", (event) => {
      if (onProgress !== undefined && event.lengthComputable && event.total > 0) {
        onProgress(Math.min(100, Math.round((event.loaded / event.total) * 100)));
      }
    });
    request.addEventListener("load", () => {
      if (request.status >= 200 && request.status < 300) {
        resolve(request.response as IngressMaterialRecord);
      } else {
        reject(uploadError(request));
      }
    });
    request.addEventListener("error", () => reject(uploadError(request)));
    const form = new FormData();
    form.append("test_item_id", testItemId);
    form.append("target", target);
    form.append("file", file, file.name);
    request.send(form);
  });
}
