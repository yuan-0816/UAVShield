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

async function request<T>(path: string): Promise<T> {
  const response = await fetch(path, { headers: { Accept: "application/json" } });
  if (!response.ok) {
    throw new ApiRequestError(await readError(response));
  }
  return (await response.json()) as T;
}

export function fetchHealth(): Promise<HealthResponse> {
  return request<HealthResponse>("/api/health");
}
