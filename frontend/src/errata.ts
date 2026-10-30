import type {
  ErrataChapterChange,
  ErrataTestItemChange,
  ErrataTextChange,
  StandardDocument,
  StandardDraftUpdate,
  StandardErrata,
} from "./api/standards";

export type ErrataField =
  "name" | "release_date" | "doc_moda_no" | "doc_motc_no" | "purpose" | "method" | "criterion";

export type ErrataChange = {
  path: string;
  chapterIndex: number | null;
  itemIndex: number | null;
  field: ErrataField;
  criterionIndex: number | null;
  oldValue: string;
  newValue: string;
};

export type ErrataBuild = {
  payload: StandardErrata;
  changes: ErrataChange[];
  blankPaths: string[];
};

export function normalizeSingleLine(value: string): string {
  return value.split(/\s+/).filter(Boolean).join(" ");
}

export function normalizeMultiline(value: string): string {
  return value.trim();
}

export function errataDraftOf(document: StandardDocument): StandardDraftUpdate {
  return {
    name: document.name,
    standard_id: document.standard_id,
    version: document.version,
    release_date: document.release_date ?? "",
    doc_moda_no: document.doc_moda_no ?? "",
    doc_motc_no: document.doc_motc_no ?? "",
    chapters: document.chapters.map((chapter) => ({
      chapter_id: chapter.chapter_id,
      name: chapter.name,
      test_items: chapter.test_items.map((item) => ({
        ...item,
        targets: [...item.targets],
        criteria: [...item.criteria],
      })),
    })),
  };
}

export function buildErrata(document: StandardDocument, draft: StandardDraftUpdate): ErrataBuild {
  const changes: ErrataChange[] = [];
  const blankPaths: string[] = [];
  const chapters: ErrataChapterChange[] = [];

  const name = normalizeSingleLine(draft.name);
  const nameChange = textChange(document.name, name);
  if (nameChange !== null) {
    changes.push({
      path: "name",
      chapterIndex: null,
      itemIndex: null,
      field: "name",
      criterionIndex: null,
      oldValue: nameChange.old,
      newValue: nameChange.new,
    });
    if (nameChange.new === "") {
      blankPaths.push("name");
    }
  }

  const metadataFields = [
    {
      field: "release_date" as const,
      oldValue: document.release_date ?? "",
      value: draft.release_date ?? "",
    },
    {
      field: "doc_moda_no" as const,
      oldValue: document.doc_moda_no ?? "",
      value: draft.doc_moda_no ?? "",
    },
    {
      field: "doc_motc_no" as const,
      oldValue: document.doc_motc_no ?? "",
      value: draft.doc_motc_no ?? "",
    },
  ];
  const metadataChanges: Record<string, ErrataTextChange> = {};
  for (const entry of metadataFields) {
    const normalized = normalizeSingleLine(entry.value);
    const change = textChange(entry.oldValue, normalized);
    if (change === null) {
      continue;
    }
    metadataChanges[entry.field] = change;
    changes.push({
      path: entry.field,
      chapterIndex: null,
      itemIndex: null,
      field: entry.field,
      criterionIndex: null,
      oldValue: change.old,
      newValue: change.new,
    });
    if (change.new === "") {
      blankPaths.push(entry.field);
    }
  }

  document.chapters.forEach((chapter, chapterIndex) => {
    const draftChapter = draft.chapters[chapterIndex];
    if (draftChapter === undefined) {
      return;
    }
    const chapterName = normalizeSingleLine(draftChapter.name);
    const chapterPath = `chapters.${chapterIndex}.name`;
    const chapterNameChange = textChange(chapter.name, chapterName);
    const chapterPayload: ErrataChapterChange = {
      chapter_id: chapter.chapter_id,
      test_items: [],
    };
    if (chapterNameChange !== null) {
      chapterPayload.name = chapterNameChange;
      changes.push({
        path: chapterPath,
        chapterIndex,
        itemIndex: null,
        field: "name",
        criterionIndex: null,
        oldValue: chapterNameChange.old,
        newValue: chapterNameChange.new,
      });
      if (chapterNameChange.new === "") {
        blankPaths.push(chapterPath);
      }
    }

    chapter.test_items.forEach((item, itemIndex) => {
      const draftItem = draftChapter.test_items[itemIndex];
      if (draftItem === undefined) {
        return;
      }
      const itemPath = `chapters.${chapterIndex}.test_items.${itemIndex}`;
      const itemPayload: ErrataTestItemChange = {
        test_item_id: item.test_item_id,
        criteria: [],
      };

      const itemFields = [
        { field: "name" as const, oldValue: item.name, value: draftItem.name, multiline: false },
        {
          field: "purpose" as const,
          oldValue: item.purpose,
          value: draftItem.purpose,
          multiline: true,
        },
        {
          field: "method" as const,
          oldValue: item.method,
          value: draftItem.method,
          multiline: true,
        },
      ];
      for (const itemField of itemFields) {
        const value = itemField.multiline
          ? normalizeMultiline(itemField.value)
          : normalizeSingleLine(itemField.value);
        const change = textChange(itemField.oldValue, value);
        if (change === null) {
          continue;
        }
        itemPayload[itemField.field] = change;
        const path = `${itemPath}.${itemField.field}`;
        changes.push({
          path,
          chapterIndex,
          itemIndex,
          field: itemField.field,
          criterionIndex: null,
          oldValue: change.old,
          newValue: change.new,
        });
        if (change.new === "") {
          blankPaths.push(path);
        }
      }

      item.criteria.forEach((criterion, criterionIndex) => {
        const draftCriterion = draftItem.criteria[criterionIndex];
        if (draftCriterion === undefined) {
          return;
        }
        const value = normalizeSingleLine(draftCriterion);
        const change = textChange(criterion, value);
        if (change === null) {
          return;
        }
        itemPayload.criteria.push({
          index: criterionIndex,
          old: change.old,
          new: change.new,
        });
        const path = `${itemPath}.criteria.${criterionIndex}`;
        changes.push({
          path,
          chapterIndex,
          itemIndex,
          field: "criterion",
          criterionIndex,
          oldValue: change.old,
          newValue: change.new,
        });
        if (change.new === "") {
          blankPaths.push(path);
        }
      });

      if (
        itemPayload.name !== undefined ||
        itemPayload.purpose !== undefined ||
        itemPayload.method !== undefined ||
        itemPayload.criteria.length > 0
      ) {
        chapterPayload.test_items.push(itemPayload);
      }
    });

    if (chapterPayload.name !== undefined || chapterPayload.test_items.length > 0) {
      chapters.push(chapterPayload);
    }
  });

  const payload: StandardErrata = { chapters };
  if (nameChange !== null) {
    payload.name = nameChange;
  }
  if (metadataChanges.release_date !== undefined) {
    payload.release_date = metadataChanges.release_date;
  }
  if (metadataChanges.doc_moda_no !== undefined) {
    payload.doc_moda_no = metadataChanges.doc_moda_no;
  }
  if (metadataChanges.doc_motc_no !== undefined) {
    payload.doc_motc_no = metadataChanges.doc_motc_no;
  }
  return { payload, changes, blankPaths };
}

function textChange(oldValue: string, newValue: string): ErrataTextChange | null {
  if (oldValue === newValue) {
    return null;
  }
  return { old: oldValue, new: newValue };
}
