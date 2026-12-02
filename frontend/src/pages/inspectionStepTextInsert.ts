/** Shared insert-entry model for the step text editor.

  The toolbar dropdowns and the inline slash menu expose the same entries: the
  available fields, the figures of this work, and the two create-field actions.
  Keeping one model means a new entry appears in every surface and the Ant
  Design menu conversion is written once. Entries only describe what to insert;
  the editor performs the command so this module never touches its refs.
*/

import type { MenuProps } from "antd";

import type { FigureContext } from "./inspectionFigureNumbers";
import type { StepTextFieldContext } from "./inspectionStepTextViews";

/** One selectable row: a field, a figure or a create-field action. */
export type InsertEntry =
  | { kind: "field"; key: string; label: string; fieldId: string }
  | { kind: "figure"; key: string; label: string; groupId: string }
  | { kind: "create"; key: string; label: string; scope: "common" | "scenario" };

export type InsertEntryGroups = {
  fields: InsertEntry[];
  figures: InsertEntry[];
  create: InsertEntry[];
  /** Every entry in slash-menu order. */
  all: InsertEntry[];
};

export type InsertEntryLabels = {
  createCommon: string;
  createScenario: string;
};

export function buildInsertEntries({
  fieldContext,
  figureContext,
  labels,
}: {
  fieldContext: StepTextFieldContext;
  figureContext: FigureContext | null;
  labels: InsertEntryLabels;
}): InsertEntryGroups {
  const fields: InsertEntry[] = fieldContext.options.map((option) => ({
    kind: "field",
    key: `field:${option.field_id}`,
    label: option.name,
    fieldId: option.field_id,
  }));
  const figures: InsertEntry[] = (figureContext?.options ?? []).map((option) => ({
    kind: "figure",
    key: `figure:${option.group_id}`,
    label: option.label,
    groupId: option.group_id,
  }));
  const create: InsertEntry[] = [
    {
      kind: "create",
      key: "create-common",
      label: labels.createCommon,
      scope: "common",
    },
    ...(fieldContext.allowCreateScenario
      ? [
          {
            kind: "create" as const,
            key: "create-scenario",
            label: labels.createScenario,
            scope: "scenario" as const,
          },
        ]
      : []),
  ];
  return { fields, figures, create, all: [...fields, ...figures, ...create] };
}

export function toMenuItems(entries: readonly InsertEntry[]): NonNullable<MenuProps["items"]> {
  return entries.map((entry) => ({ key: entry.key, label: entry.label }));
}

export function fieldDropdownItems(groups: InsertEntryGroups): NonNullable<MenuProps["items"]> {
  return [...toMenuItems(groups.fields), { type: "divider" }, ...toMenuItems(groups.create)];
}

export function figureDropdownItems(
  groups: InsertEntryGroups,
  emptyLabel: string,
): NonNullable<MenuProps["items"]> {
  return groups.figures.length > 0
    ? toMenuItems(groups.figures)
    : [{ key: "no-figures", label: emptyLabel, disabled: true }];
}

/** The entry that owns one dropdown menu key. */
export function insertEntryForKey(groups: InsertEntryGroups, key: string): InsertEntry | undefined {
  return groups.all.find((entry) => entry.key === key);
}
