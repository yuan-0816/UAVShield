import type { TFunction } from "i18next";

import { ApiRequestError } from "./client";

export function translateApiError(t: TFunction, error: unknown): string {
  if (error instanceof ApiRequestError) {
    return t(error.messageKey, error.params);
  }
  return t("errors.unexpected");
}

/** Translate every structured issue of an API error, in order. */
export function translateApiIssues(t: TFunction, error: unknown): string[] {
  if (error instanceof ApiRequestError) {
    return error.issues.map((issue) => t(issue.message_key, issue.params ?? {}));
  }
  return [];
}
