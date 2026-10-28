import type { components } from "./generated";

export type HealthResponse = components["schemas"]["HealthResponse"];
export type ApiError = components["schemas"]["ApiError"];
export type ApiIssue = components["schemas"]["ApiIssue"];

export class ApiRequestError extends Error {
  readonly code: string;
  readonly messageKey: string;
  readonly fieldPath: string | null;
  readonly params: Record<string, string>;
  readonly issues: ApiIssue[];

  constructor(error: ApiError) {
    super(error.message_key);
    this.name = "ApiRequestError";
    this.code = error.code;
    this.messageKey = error.message_key;
    this.fieldPath = error.field_path ?? null;
    this.params = error.params ?? {};
    this.issues = error.issues ?? [];
  }
}

async function readError(response: Response): Promise<ApiError> {
  try {
    return (await response.json()) as ApiError;
  } catch {
    return {
      code: "invalid_response",
      message_key: "errors.invalidResponse",
      field_path: null,
      params: {},
    };
  }
}

export async function apiRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: { Accept: "application/json", ...init?.headers },
  });
  if (!response.ok) {
    throw new ApiRequestError(await readError(response));
  }
  return (await response.json()) as T;
}

export async function apiRequestVoid(path: string, init?: RequestInit): Promise<void> {
  const response = await fetch(path, {
    ...init,
    headers: { Accept: "application/json", ...init?.headers },
  });
  if (!response.ok) {
    throw new ApiRequestError(await readError(response));
  }
}

export function fetchHealth(): Promise<HealthResponse> {
  return apiRequest<HealthResponse>("/api/health");
}
