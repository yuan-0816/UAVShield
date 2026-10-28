import type { TFunction } from "i18next";

import { ApiRequestError } from "./client";

export function translateApiError(t: TFunction, error: unknown): string {
  if (error instanceof ApiRequestError) {
    return t(error.messageKey, error.params);
  }
  return t("errors.unexpected");
}
