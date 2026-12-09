import { ApiRequestError, apiRequest } from "./client";
import type { ApiError } from "./client";
import type { components } from "./generated";

export type InspectionWorkspaceResponse = components["schemas"]["InspectionWorkspaceResponse"];
export type InspectionChapterNav = components["schemas"]["InspectionChapterNav"];
export type InspectionTestItemNav = components["schemas"]["InspectionTestItemNav"];
export type InspectionWorkSummary = components["schemas"]["InspectionWorkSummary"];
export type InspectionWorkResponse = components["schemas"]["InspectionWorkResponse"];
export type InspectionWorkSaveRequest = components["schemas"]["InspectionWorkSaveRequest"];
export type InspectionModeSwitchRequest = components["schemas"]["InspectionModeSwitchRequest"];
export type InspectionStructureCopyRequest =
  components["schemas"]["InspectionStructureCopyRequest"];
export type InspectionStructureCopyImpact = components["schemas"]["InspectionStructureCopyImpact"];
export type InspectionPeriod = components["schemas"]["InspectionPeriod"];
export type InspectionCanvasNode = components["schemas"]["InspectionCanvasNode"];
export type InspectionScenario = components["schemas"]["InspectionScenario"];
export type InspectionFieldDefinition = components["schemas"]["InspectionFieldDefinition"];
export type InspectionFieldView = components["schemas"]["InspectionFieldView"];
export type InspectionFieldReference = components["schemas"]["InspectionFieldReference"];
export type InspectionFieldsResponse = components["schemas"]["InspectionFieldsResponse"];
export type InspectionScenarioFieldView = components["schemas"]["InspectionScenarioFieldView"];
export type InspectionFieldCreateRequest = components["schemas"]["InspectionFieldCreateRequest"];
export type InspectionFieldUpdateRequest = components["schemas"]["InspectionFieldUpdateRequest"];
export type InspectionFieldDeleteRequest = components["schemas"]["InspectionFieldDeleteRequest"];
export type InspectionScenarioFieldCreateRequest =
  components["schemas"]["InspectionScenarioFieldCreateRequest"];
export type InspectionScenarioFieldUpdateRequest =
  components["schemas"]["InspectionScenarioFieldUpdateRequest"];
export type InspectionScenarioFieldDeleteRequest =
  components["schemas"]["InspectionScenarioFieldDeleteRequest"];
export type InspectionFigureGroupCreateRequest =
  components["schemas"]["InspectionFigureGroupCreateRequest"];
export type InspectionFigureGroupDeleteRequest =
  components["schemas"]["InspectionFigureGroupDeleteRequest"];
export type InspectionFigureUsageCreateRequest =
  components["schemas"]["InspectionFigureUsageCreateRequest"];
export type InspectionFigureUsageDeleteRequest =
  components["schemas"]["InspectionFigureUsageDeleteRequest"];
export type InspectionFigureGroup = components["schemas"]["InspectionFigureGroup"];
export type InspectionFigureUsage = components["schemas"]["InspectionFigureUsage"];
export type ImageEditState = components["schemas"]["ImageEditState"];
export type ImageEditAnnotation = components["schemas"]["ImageEditAnnotation"];
export type InspectionCanvasCommandRequest =
  components["schemas"]["InspectionCanvasCommandRequest"];
export type InspectionScenarioNodeRequest = components["schemas"]["InspectionScenarioNodeRequest"];
export type InspectionScenarioNodeDeleteRequest =
  components["schemas"]["InspectionScenarioNodeDeleteRequest"];
export type InspectionScenarioConnectionRequest =
  components["schemas"]["InspectionScenarioConnectionRequest"];
export type InspectionScenarioConnectionDeleteRequest =
  components["schemas"]["InspectionScenarioConnectionDeleteRequest"];
export type InspectionScenarioCommandRequest =
  components["schemas"]["InspectionScenarioCommandRequest"];
export type InspectionScenarioOrderRequest =
  components["schemas"]["InspectionScenarioOrderRequest"];
export type InspectionScenarioDeleteRequest =
  components["schemas"]["InspectionScenarioDeleteRequest"];
export type ScenarioDeleteImpact = components["schemas"]["ScenarioDeleteImpact"];
export type InspectionConnection = components["schemas"]["InspectionConnection"];
export type InspectionDecisionOption = components["schemas"]["InspectionDecisionOption"];
export type InspectionAnswerRequest = components["schemas"]["InspectionAnswerRequest"];
export type InspectionScenarioOptionRequest =
  components["schemas"]["InspectionScenarioOptionRequest"];
export type InspectionScenarioOptionDeleteRequest =
  components["schemas"]["InspectionScenarioOptionDeleteRequest"];
export type InspectionResultType = NonNullable<
  components["schemas"]["InspectionCanvasNode"]["result_type"]
>;
export type InspectionHandleSide = InspectionConnection["source_handle"];
export type InspectionMode = InspectionModeSwitchRequest["mode"];
export type InspectionWorkTarget = InspectionWorkResponse["target"];
export type InspectionWorkStatus = InspectionWorkResponse["status"];
export type InspectionWorkToolState = InspectionWorkSaveRequest["tools_state"];
export type InspectionMaterialRecord = components["schemas"]["InspectionMaterialRecord"];
export type InspectionMaterialListResponse =
  components["schemas"]["InspectionMaterialListResponse"];
export type InspectionMaterialDescriptionRequest =
  components["schemas"]["InspectionMaterialDescriptionRequest"];
export type MaterialTrashRecord = components["schemas"]["MaterialTrashRecord"];
export type InspectionMaterialTrashListResponse =
  components["schemas"]["InspectionMaterialTrashListResponse"];
export type InspectionMaterialCopyRequest = components["schemas"]["InspectionMaterialCopyRequest"];
export type MaterialUploadJob = components["schemas"]["UploadJobResponse"];
export type MaterialUploadJobsResponse = components["schemas"]["UploadJobsResponse"];
export type CompletionProblem = components["schemas"]["CompletionProblem"];
export type BlockingUpload = components["schemas"]["BlockingUpload"];
export type InspectionStatusCommandRequest =
  components["schemas"]["InspectionStatusCommandRequest"];

export function fetchInspectionWorkspace(path: string): Promise<InspectionWorkspaceResponse> {
  const params = new URLSearchParams({ path });
  return apiRequest<InspectionWorkspaceResponse>(
    `/api/inspection-work/workspace?${params.toString()}`,
  );
}

export function fetchInspectionWork(
  path: string,
  testItemId: string,
  target: InspectionWorkTarget,
): Promise<InspectionWorkResponse> {
  const params = new URLSearchParams({ path, test_item_id: testItemId, target });
  return apiRequest<InspectionWorkResponse>(`/api/inspection-work/work?${params.toString()}`);
}

export function saveInspectionWork(
  request: InspectionWorkSaveRequest,
): Promise<InspectionWorkResponse> {
  return apiRequest<InspectionWorkResponse>("/api/inspection-work/work", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
}

/** The completion command rejected the work: every gap found in one list. */
export class CompletionBlockedError extends Error {
  readonly problems: CompletionProblem[];

  constructor(problems: CompletionProblem[]) {
    super("inspection_work_incomplete");
    this.name = "CompletionBlockedError";
    this.problems = problems;
  }
}

/** Completion found unfinished uploads fixed to this work (ticket 08). */
export class UploadsPendingError extends Error {
  readonly jobs: BlockingUpload[];

  constructor(jobs: BlockingUpload[]) {
    super("inspection_work_uploads_pending");
    this.name = "UploadsPendingError";
    this.jobs = jobs;
  }
}

/** Explicit completion command (ticket 22); the backend re-validates saved data. */
export async function completeInspectionWork(
  request: InspectionStatusCommandRequest,
): Promise<InspectionWorkResponse> {
  const response = await fetch("/api/inspection-work/complete", {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
  const payload = (await response.json()) as ApiError & {
    problems?: CompletionProblem[];
    jobs?: BlockingUpload[];
  };
  if (!response.ok) {
    if (payload.code === "inspection_work_incomplete") {
      throw new CompletionBlockedError(payload.problems ?? []);
    }
    if (payload.code === "inspection_work_uploads_pending") {
      throw new UploadsPendingError(payload.jobs ?? []);
    }
    throw new ApiRequestError(payload);
  }
  return payload as unknown as InspectionWorkResponse;
}

/** Explicit reopen command (ticket 22): keeps the data, clears the lock. */
export function reopenInspectionWork(
  request: InspectionStatusCommandRequest,
): Promise<InspectionWorkResponse> {
  return apiRequest<InspectionWorkResponse>("/api/inspection-work/reopen", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
}

export function switchInspectionMode(
  request: InspectionModeSwitchRequest,
): Promise<InspectionTestItemNav> {
  return apiRequest<InspectionTestItemNav>("/api/inspection-work/mode", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
}

/** Explicit structure copy between two works; an occupied destination needs
  the confirmed complete overwrite flag (ticket 21). */
export function copyInspectionStructure(
  request: InspectionStructureCopyRequest,
): Promise<InspectionWorkResponse> {
  return apiRequest<InspectionWorkResponse>("/api/inspection-work/structure-copy", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
}

/** What a complete overwrite would clear, so the dialog can list it first. */
export function fetchInspectionStructureCopyImpact(
  path: string,
  testItemId: string,
  sourceTarget: InspectionWorkTarget,
  destinationTarget: InspectionWorkTarget,
): Promise<InspectionStructureCopyImpact> {
  const params = new URLSearchParams({
    path,
    test_item_id: testItemId,
    source_target: sourceTarget,
    destination_target: destinationTarget,
  });
  return apiRequest<InspectionStructureCopyImpact>(
    `/api/inspection-work/structure-copy-impact?${params.toString()}`,
  );
}

export function fetchInspectionFields(
  path: string,
  testItemId: string,
  target: InspectionWorkTarget,
): Promise<InspectionFieldsResponse> {
  const params = new URLSearchParams({ path, test_item_id: testItemId, target });
  return apiRequest<InspectionFieldsResponse>(`/api/inspection-work/fields?${params.toString()}`);
}

export function createInspectionCommonField(
  request: InspectionFieldCreateRequest,
): Promise<InspectionFieldsResponse> {
  return apiRequest<InspectionFieldsResponse>("/api/inspection-work/field", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
}

export function updateInspectionCommonField(
  request: InspectionFieldUpdateRequest,
): Promise<InspectionFieldsResponse> {
  return apiRequest<InspectionFieldsResponse>("/api/inspection-work/field", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
}

export function deleteInspectionCommonField(
  request: InspectionFieldDeleteRequest,
): Promise<InspectionFieldsResponse> {
  return apiRequest<InspectionFieldsResponse>("/api/inspection-work/field", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
}

function fieldCommand<T>(path: string, method: string, body: unknown): Promise<T> {
  return apiRequest<T>(path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export function createInspectionScenarioField(
  request: InspectionScenarioFieldCreateRequest,
): Promise<InspectionWorkResponse> {
  return fieldCommand("/api/inspection-work/scenario-field", "POST", request);
}

export function updateInspectionScenarioField(
  request: InspectionScenarioFieldUpdateRequest,
): Promise<InspectionWorkResponse> {
  return fieldCommand("/api/inspection-work/scenario-field", "PATCH", request);
}

export function deleteInspectionScenarioField(
  request: InspectionScenarioFieldDeleteRequest,
): Promise<InspectionWorkResponse> {
  return fieldCommand("/api/inspection-work/scenario-field", "DELETE", request);
}

/** Shared body shape of every canvas command endpoint (ticket 10 added the
  scenario lifecycle commands, which reuse the same posting style). */
function postCanvasCommand(
  path: string,
  request: { path: string; test_item_id: string; target: InspectionWorkTarget },
): Promise<InspectionWorkResponse> {
  return apiRequest<InspectionWorkResponse>(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
}

export function createInspectionScenario(
  request: InspectionCanvasCommandRequest,
): Promise<InspectionWorkResponse> {
  return postCanvasCommand("/api/inspection-work/scenario", request);
}

export function createInspectionCommonStep(
  request: InspectionCanvasCommandRequest,
): Promise<InspectionWorkResponse> {
  return postCanvasCommand("/api/inspection-work/common-step", request);
}

export function createInspectionScenarioStep(
  request: InspectionCanvasCommandRequest,
): Promise<InspectionWorkResponse> {
  return postCanvasCommand("/api/inspection-work/scenario-step", request);
}

export function createInspectionScenarioNode(
  request: InspectionScenarioNodeRequest,
): Promise<InspectionWorkResponse> {
  return postCanvasCommand("/api/inspection-work/scenario-node", request);
}

export function deleteInspectionScenarioNode(
  request: InspectionScenarioNodeDeleteRequest,
): Promise<InspectionWorkResponse> {
  return apiRequest<InspectionWorkResponse>("/api/inspection-work/scenario-node", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
}

export function saveInspectionScenarioConnection(
  request: InspectionScenarioConnectionRequest,
): Promise<InspectionWorkResponse> {
  return postCanvasCommand("/api/inspection-work/scenario-connection", request);
}

export function deleteInspectionScenarioConnection(
  request: InspectionScenarioConnectionDeleteRequest,
): Promise<InspectionWorkResponse> {
  return apiRequest<InspectionWorkResponse>("/api/inspection-work/scenario-connection", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
}

export function excludeInspectionScenario(
  request: InspectionScenarioCommandRequest,
): Promise<InspectionWorkResponse> {
  return postCanvasCommand("/api/inspection-work/scenario-exclude", request);
}

export function restoreInspectionScenario(
  request: InspectionScenarioCommandRequest,
): Promise<InspectionWorkResponse> {
  return postCanvasCommand("/api/inspection-work/scenario-restore", request);
}

export function orderInspectionScenarios(
  request: InspectionScenarioOrderRequest,
): Promise<InspectionWorkResponse> {
  return postCanvasCommand("/api/inspection-work/scenario-order", request);
}

export function fetchScenarioDeleteImpact(
  path: string,
  testItemId: string,
  target: InspectionWorkTarget,
  scenarioId: string,
): Promise<ScenarioDeleteImpact> {
  const params = new URLSearchParams({
    path,
    test_item_id: testItemId,
    target,
    scenario_id: scenarioId,
  });
  return apiRequest<ScenarioDeleteImpact>(
    `/api/inspection-work/scenario-delete-impact?${params.toString()}`,
  );
}

export function deleteInspectionScenario(
  request: InspectionScenarioDeleteRequest,
): Promise<InspectionWorkResponse> {
  return postCanvasCommand("/api/inspection-work/scenario-delete", request);
}

export function addInspectionDecisionOption(
  request: InspectionScenarioOptionRequest,
): Promise<InspectionWorkResponse> {
  return postCanvasCommand("/api/inspection-work/decision-option", request);
}

export function deleteInspectionDecisionOption(
  request: InspectionScenarioOptionDeleteRequest,
): Promise<InspectionWorkResponse> {
  return apiRequest<InspectionWorkResponse>("/api/inspection-work/decision-option", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
}

/** Persist one decision answer; the caller redraws the path only on success. */
export function answerInspectionDecision(
  request: InspectionAnswerRequest,
): Promise<InspectionWorkResponse> {
  return apiRequest<InspectionWorkResponse>("/api/inspection-work/answer", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
}

export function fetchInspectionMaterials(
  path: string,
  testItemId: string,
  target: InspectionWorkTarget,
  includeInactive = false,
): Promise<InspectionMaterialListResponse> {
  const params = new URLSearchParams({ path, test_item_id: testItemId, target });
  if (includeInactive) {
    params.set("include_inactive", "true");
  }
  return apiRequest<InspectionMaterialListResponse>(
    `/api/inspection-work/materials?${params.toString()}`,
  );
}

export function scanInspectionMaterials(
  request: {
    path: string;
    test_item_id: string;
    target: InspectionWorkTarget;
  },
  options?: { signal?: AbortSignal },
): Promise<InspectionMaterialListResponse> {
  return apiRequest<InspectionMaterialListResponse>("/api/inspection-work/materials/scan", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
    signal: options?.signal,
  });
}

export function confirmInspectionMaterialMissing(request: {
  path: string;
  test_item_id: string;
  target: InspectionWorkTarget;
  material_id: string;
}): Promise<InspectionMaterialRecord> {
  return apiRequest<InspectionMaterialRecord>("/api/inspection-work/materials/confirm-missing", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
}

type MaterialAddressRequest = {
  path: string;
  test_item_id: string;
  target: InspectionWorkTarget;
  material_id: string;
};

export function fetchInspectionMaterialTrash(
  path: string,
  testItemId: string,
  target: InspectionWorkTarget,
): Promise<InspectionMaterialTrashListResponse> {
  const params = new URLSearchParams({ path, test_item_id: testItemId, target });
  return apiRequest<InspectionMaterialTrashListResponse>(
    `/api/inspection-work/materials/trash?${params.toString()}`,
  );
}

export function deleteInspectionMaterial(
  request: MaterialAddressRequest,
): Promise<MaterialTrashRecord> {
  return apiRequest<MaterialTrashRecord>("/api/inspection-work/materials/delete", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
}

export function restoreInspectionMaterial(
  request: MaterialAddressRequest,
): Promise<InspectionMaterialRecord> {
  return apiRequest<InspectionMaterialRecord>("/api/inspection-work/materials/restore", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
}

export function purgeInspectionMaterial(
  request: MaterialAddressRequest & { confirm: boolean },
): Promise<MaterialTrashRecord> {
  return apiRequest<MaterialTrashRecord>("/api/inspection-work/materials/purge", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
}

export function copyInspectionMaterial(
  request: InspectionMaterialCopyRequest,
): Promise<InspectionMaterialRecord> {
  return apiRequest<InspectionMaterialRecord>("/api/inspection-work/materials/copy", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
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
 * upload progress for large material. An aborted signal cancels the transfer
 * so the backend can clear its unfinished staging file. */
export function uploadInspectionMaterial(options: {
  path: string;
  testItemId: string;
  target: InspectionWorkTarget;
  file: File;
  onProgress?: (percent: number) => void;
  signal?: AbortSignal;
}): Promise<InspectionMaterialRecord> {
  const { path, testItemId, target, file, onProgress, signal } = options;
  return new Promise<InspectionMaterialRecord>((resolve, reject) => {
    const request = new XMLHttpRequest();
    // 後端以 multipart form 接收目的地欄位與檔案，查詢字串不是契約的一部分。
    request.open("POST", "/api/inspection-work/materials/upload");
    request.responseType = "json";
    request.upload.addEventListener("progress", (event) => {
      if (onProgress !== undefined && event.lengthComputable && event.total > 0) {
        onProgress(Math.min(100, Math.round((event.loaded / event.total) * 100)));
      }
    });
    const settle = (action: () => void) => {
      signal?.removeEventListener("abort", onAbort);
      action();
    };
    function onAbort(): void {
      request.abort();
    }
    request.addEventListener("load", () => {
      settle(() => {
        if (request.status >= 200 && request.status < 300) {
          resolve(request.response as InspectionMaterialRecord);
        } else {
          reject(uploadError(request));
        }
      });
    });
    request.addEventListener("error", () => settle(() => reject(uploadError(request))));
    request.addEventListener("abort", () => settle(() => reject(uploadError(request))));
    if (signal !== undefined) {
      if (signal.aborted) {
        reject(uploadError(request));
        return;
      }
      signal.addEventListener("abort", onAbort);
    }
    const form = new FormData();
    form.append("path", path);
    form.append("test_item_id", testItemId);
    form.append("target", target);
    form.append("file", file, file.name);
    request.send(form);
  });
}

export function updateInspectionMaterialDescription(
  request: InspectionMaterialDescriptionRequest,
): Promise<InspectionMaterialRecord> {
  return apiRequest<InspectionMaterialRecord>("/api/inspection-work/materials/description", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
}

const MATERIAL_UPLOAD_URL = "/api/inspection-work/material-uploads";

/** Create one project-scoped resumable job with its destination fixed now. */
export function createInspectionMaterialUpload(options: {
  path: string;
  testItemId: string;
  target: InspectionWorkTarget;
  file: File;
  fingerprint: string;
}): Promise<MaterialUploadJob> {
  const params = new URLSearchParams({ path: options.path });
  return apiRequest<MaterialUploadJob>(`${MATERIAL_UPLOAD_URL}?${params.toString()}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      test_item_id: options.testItemId,
      target: options.target,
      filename: options.file.name,
      content_type: options.file.type,
      size_bytes: options.file.size,
      fingerprint: options.fingerprint,
    }),
  });
}

export function fetchInspectionMaterialUploads(path: string): Promise<MaterialUploadJobsResponse> {
  const params = new URLSearchParams({ path });
  return apiRequest<MaterialUploadJobsResponse>(`${MATERIAL_UPLOAD_URL}?${params.toString()}`);
}

async function uploadJobCommand(
  path: string,
  uploadId: string,
  action: "pause" | "resume" | "cancel",
): Promise<MaterialUploadJob> {
  const params = new URLSearchParams({ path });
  return apiRequest<MaterialUploadJob>(
    `${MATERIAL_UPLOAD_URL}/${uploadId}/${action}?${params.toString()}`,
    { method: "POST" },
  );
}

export function pauseInspectionMaterialUpload(
  path: string,
  uploadId: string,
): Promise<MaterialUploadJob> {
  return uploadJobCommand(path, uploadId, "pause");
}

export function resumeInspectionMaterialUpload(
  path: string,
  uploadId: string,
): Promise<MaterialUploadJob> {
  return uploadJobCommand(path, uploadId, "resume");
}

export function cancelInspectionMaterialUpload(
  path: string,
  uploadId: string,
): Promise<MaterialUploadJob> {
  return uploadJobCommand(path, uploadId, "cancel");
}

/** One chunk is raw bytes; the confirmed offset comes back from the server. */
export async function sendInspectionMaterialUploadChunk(options: {
  path: string;
  uploadId: string;
  offset: number;
  chunk: Blob;
  signal?: AbortSignal;
}): Promise<MaterialUploadJob> {
  const params = new URLSearchParams({
    path: options.path,
    offset: String(options.offset),
  });
  const response = await fetch(
    `${MATERIAL_UPLOAD_URL}/${options.uploadId}/chunks?${params.toString()}`,
    {
      method: "PUT",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/octet-stream",
      },
      body: options.chunk,
      signal: options.signal,
    },
  );
  if (!response.ok) {
    let body: ApiError;
    try {
      body = (await response.json()) as ApiError;
    } catch {
      body = {
        code: "upload_failed",
        message_key: "errors.unexpected",
        field_path: null,
        params: {},
      };
    }
    throw new ApiRequestError(body);
  }
  return (await response.json()) as MaterialUploadJob;
}

export function completeInspectionMaterialUpload(
  path: string,
  uploadId: string,
): Promise<InspectionMaterialRecord> {
  const params = new URLSearchParams({ path });
  return apiRequest<InspectionMaterialRecord>(
    `${MATERIAL_UPLOAD_URL}/${uploadId}/complete?${params.toString()}`,
    { method: "POST" },
  );
}

export type InspectionMaterialContentVariant = "original" | "display" | "thumb";

export function inspectionMaterialContentUrl(
  path: string,
  testItemId: string,
  target: InspectionWorkTarget,
  materialId: string,
  contentVersion: string | null,
  variant: InspectionMaterialContentVariant = "display",
): string {
  const params = new URLSearchParams({
    path,
    test_item_id: testItemId,
    target,
    material_id: materialId,
  });
  if (variant !== "display") {
    params.set("variant", variant);
  }
  if (contentVersion !== null && contentVersion !== "") {
    params.set("v", contentVersion);
  }
  return `/api/inspection-work/materials/content?${params.toString()}`;
}

export function createInspectionFigureGroup(
  request: InspectionFigureGroupCreateRequest,
): Promise<InspectionWorkResponse> {
  return postCanvasCommand("/api/inspection-work/figure-group", request);
}

export function deleteInspectionFigureGroup(
  request: InspectionFigureGroupDeleteRequest,
): Promise<InspectionWorkResponse> {
  return apiRequest<InspectionWorkResponse>("/api/inspection-work/figure-group", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
}

export function createInspectionFigureUsage(
  request: InspectionFigureUsageCreateRequest,
): Promise<InspectionWorkResponse> {
  return postCanvasCommand("/api/inspection-work/figure-usage", request);
}

export function deleteInspectionFigureUsage(
  request: InspectionFigureUsageDeleteRequest,
): Promise<InspectionWorkResponse> {
  return apiRequest<InspectionWorkResponse>("/api/inspection-work/figure-usage", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
}
