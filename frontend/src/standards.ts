import type { StandardVersionSummary } from "./api/standards";

export const standardStatusColors: Record<StandardVersionSummary["status"], string> = {
  draft: "gold",
  active: "green",
  inactive: "default",
};
