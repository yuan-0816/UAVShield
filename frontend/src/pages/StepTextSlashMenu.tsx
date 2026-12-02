/** Inline slash menu of the step text editor.

  The menu groups the same insert entries as the button row: fields, figures
  and the create-field actions. It is a small presentational component so the
  editor itself only owns the sentence and its commands.
*/

import type { RefObject } from "react";

import type { InsertEntry, InsertEntryGroups } from "./inspectionStepTextInsert";

export type SlashMenuPosition = {
  left: number;
  top: number;
};

export function StepTextSlashMenu({
  menuRef,
  position,
  groups,
  activeKey,
  labels,
  onChoose,
}: {
  menuRef: RefObject<HTMLDivElement | null>;
  position: SlashMenuPosition;
  groups: InsertEntryGroups;
  activeKey: string | null;
  labels: {
    menu: string;
    fields: string;
    figures: string;
    create: string;
  };
  onChoose: (entry: InsertEntry) => void;
}) {
  function renderEntry(entry: InsertEntry) {
    const active = entry.key === activeKey;
    return (
      <button
        key={entry.key}
        type="button"
        role="menuitem"
        tabIndex={-1}
        className={`inspection-step-text__slash-item${
          active ? " inspection-step-text__slash-item--active" : ""
        }`}
        aria-current={active ? "true" : undefined}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => onChoose(entry)}
      >
        {entry.label}
      </button>
    );
  }

  function renderGroup(label: string, entries: readonly InsertEntry[]) {
    if (entries.length === 0) {
      return null;
    }
    return (
      <>
        <div className="inspection-step-text__slash-heading" role="presentation">
          {label}
        </div>
        {entries.map(renderEntry)}
      </>
    );
  }

  return (
    <div
      ref={menuRef}
      className="inspection-step-text__slash-menu"
      role="menu"
      aria-label={labels.menu}
      style={{ left: position.left, top: position.top }}
      onMouseDown={(event) => event.preventDefault()}
    >
      {renderGroup(labels.fields, groups.fields)}
      {renderGroup(labels.figures, groups.figures)}
      {renderGroup(labels.create, groups.create)}
    </div>
  );
}
