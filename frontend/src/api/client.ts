import type { components } from "./generated";

export type HealthResponse = components["schemas"]["HealthResponse"];
export type ApiError = components["schemas"]["ApiError"];

export class ApiRequestError extends Error {
  readonly code: string;
  readonly messageKey: string;
  readonly fieldPath: string | null;
  readonly params: Record<string, string>;

  constructor(error: ApiError) {
    super(error.message_key);
    this.name = "ApiRequestError";
    this.code = error.code;
    this.messageKey = error.message_key;
    this.fieldPath = error.field_path ?? null;
    this.params = error.params ?? {};
  }
}

async function request<T>(path: string): Promise<T> {
  const response = await fetch(path, { headers: { Accept: "application/json" } });
  const body: unknown = await response.json();
  if (!response.ok) {
    throw new ApiRequestError(body as ApiError);
  }
  return body as T;
}

export function fetchHealth(): Promise<HealthResponse> {
  return request<HealthResponse>("/api/health");
}
