import type { StandardChapter, StandardTestItem, StandardVersionSummary } from "./api/standards";

export const standardStatusColors: Record<StandardVersionSummary["status"], string> = {
  draft: "gold",
  active: "green",
  inactive: "default",
};

export type InspectionTarget = StandardTestItem["targets"][number];

export const inspectionTargets: InspectionTarget[] = ["UAV", "GCS"];

export type CriteriaLogic = StandardTestItem["criteria_logic"];

export const criteriaLogics: CriteriaLogic[] = ["AND", "OR"];

export function isIncompleteTestItem(item: StandardTestItem): boolean {
  return (
    item.test_item_id.trim() === "" ||
    item.name.trim() === "" ||
    item.targets.length === 0 ||
    item.criteria.every((criterion) => criterion.trim() === "")
  );
}

const VERSION_PATTERN = /^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*))*$/;

export function suggestNextVersion(version: string): string {
  if (!VERSION_PATTERN.test(version)) {
    return "";
  }
  const segments = version.split(".").map(Number);
  const lastIndex = segments.length - 1;
  segments[lastIndex] = (segments[lastIndex] ?? 0) + 1;
  return segments.join(".");
}

export function suggestTestItemId(chapter: StandardChapter): string {
  const chapterId = chapter.chapter_id.trim();
  if (chapterId === "") {
    return "";
  }

  const existingIds = chapter.test_items
    .map((item) => item.test_item_id.trim())
    .filter((itemId) => itemId.startsWith(`${chapterId}.`) && /^\d+(?:\.\d+)*$/.test(itemId));

  if (existingIds.length === 0) {
    return `${chapterId}.1`;
  }

  const greatestId = existingIds.reduce((greatest, itemId) =>
    compareNumericIds(itemId, greatest) > 0 ? itemId : greatest,
  );

  const segments = greatestId.split(".").map(Number);
  segments[segments.length - 1] = (segments[segments.length - 1] ?? 0) + 1;
  return segments.join(".");
}

function compareNumericIds(left: string, right: string): number {
  const leftSegments = left.split(".").map(Number);
  const rightSegments = right.split(".").map(Number);
  const length = Math.max(leftSegments.length, rightSegments.length);
  for (let index = 0; index < length; index += 1) {
    const difference = (leftSegments[index] ?? 0) - (rightSegments[index] ?? 0);
    if (difference !== 0) {
      return difference;
    }
  }
  return 0;
}
