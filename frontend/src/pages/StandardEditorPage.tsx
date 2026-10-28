import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, Spin, Tag } from "antd";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useParams } from "react-router-dom";

import { ApiRequestError } from "../api/client";
import { translateApiError } from "../api/messages";
import {
  fetchStandard,
  updateStandardDraft,
  type StandardChapter,
  type StandardDocument,
  type StandardDraftUpdate,
  type StandardTestItem,
} from "../api/standards";
import { WorkspaceShell } from "../components/WorkspaceShell";
import { formatTaipeiDateTime } from "../format";
import {
  inspectionTargets,
  isIncompleteTestItem,
  standardStatusColors,
  suggestTestItemId,
  type CriteriaLogic,
} from "../standards";
import { DeleteChapterModal, DeleteTestItemModal } from "./StandardDeleteModals";
import { ChapterPanel, EditorField, TestItemPanel } from "./StandardEditorPanels";

type Draft = StandardDraftUpdate;
type InfoField = "name" | "standard_id" | "version";
type SaveState = "unsaved" | "saving" | "saved" | "failed";
type Selection =
  | { kind: "info" }
  | { kind: "chapter"; index: number }
  | { kind: "testItem"; chapterIndex: number; itemIndex: number };
type DeleteTarget =
  | { kind: "chapter"; index: number }
  | { kind: "testItem"; chapterIndex: number; itemIndex: number };
type FieldError =
  | { scope: "info"; field: InfoField; message: string }
  | { scope: "chapter"; index: number; field: "chapter_id"; message: string };

const saveColors: Record<SaveState, string> = {
  unsaved: "warning",
  saving: "processing",
  saved: "success",
  failed: "error",
};

const infoFields: InfoField[] = ["name", "standard_id", "version"];

function draftOf(document: StandardDocument): Draft {
  return {
    name: document.name,
    standard_id: document.standard_id,
    version: document.version,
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

function sameDraft(left: Draft, right: Draft): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function sameSelection(left: Selection, right: Selection): boolean {
  if (left.kind === "info" || right.kind === "info") {
    return left.kind === right.kind;
  }
  if (left.kind === "chapter" && right.kind === "chapter") {
    return left.index === right.index;
  }
  if (left.kind === "testItem" && right.kind === "testItem") {
    return left.chapterIndex === right.chapterIndex && left.itemIndex === right.itemIndex;
  }
  return false;
}

function chapterIndexOf(selection: Selection): number | null {
  if (selection.kind === "chapter") {
    return selection.index;
  }
  if (selection.kind === "testItem") {
    return selection.chapterIndex;
  }
  return null;
}

function isInfoField(value: string | null): value is InfoField {
  return value !== null && infoFields.some((field) => field === value);
}

function isIncomplete(chapter: StandardChapter): boolean {
  return chapter.chapter_id.trim() === "" || chapter.name.trim() === "";
}

function withTestItem(
  draft: Draft,
  chapterIndex: number,
  itemIndex: number,
  changes: Partial<StandardTestItem>,
): Draft {
  return {
    ...draft,
    chapters: draft.chapters.map((chapter, currentChapterIndex) =>
      currentChapterIndex === chapterIndex
        ? {
            ...chapter,
            test_items: chapter.test_items.map((item, currentItemIndex) =>
              currentItemIndex === itemIndex ? { ...item, ...changes } : item,
            ),
          }
        : chapter,
    ),
  };
}

function swapped<T>(items: T[], index: number, offset: -1 | 1): T[] | null {
  const target = index + offset;
  const current = items[index];
  const neighbour = items[target];
  if (current === undefined || neighbour === undefined) {
    return null;
  }
  const next = [...items];
  next[index] = neighbour;
  next[target] = current;
  return next;
}

type StandardWorkspaceProps = {
  title: string;
  children: ReactNode;
};

function StandardWorkspace({ title, children }: StandardWorkspaceProps) {
  return (
    <WorkspaceShell title={title} backTo="/standards" backLabelKey="standards.backToList">
      {children}
    </WorkspaceShell>
  );
}

type DraftEditorProps = {
  standardVersionId: string;
  document: StandardDocument;
};

function DraftEditor({ standardVersionId, document }: DraftEditorProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<Draft>(() => draftOf(document));
  const draftRef = useRef<Draft>(draft);
  const savedRef = useRef<Draft>(draft);
  const saveChainRef = useRef<Promise<void>>(Promise.resolve());
  const failedSaveRef = useRef<{ draft: Draft; error: unknown } | null>(null);

  const [selection, setSelection] = useState<Selection>({ kind: "info" });
  const selectionRef = useRef<Selection>({ kind: "info" });

  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [fieldError, setFieldError] = useState<FieldError | null>(null);
  const [failureMessage, setFailureMessage] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);

  useEffect(() => {
    if (saveState === "saved") {
      return;
    }
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warnBeforeUnload);
    return () => window.removeEventListener("beforeunload", warnBeforeUnload);
  }, [saveState]);

  function updateSelection(next: Selection): void {
    selectionRef.current = next;
    setSelection(next);
  }

  function saveFailure(error: unknown): { fieldError: FieldError | null; message: string | null } {
    if (!(error instanceof ApiRequestError)) {
      return { fieldError: null, message: t("errors.unexpected") };
    }
    const message = translateApiError(t, error);
    if (isInfoField(error.fieldPath)) {
      return { fieldError: { scope: "info", field: error.fieldPath, message }, message: null };
    }
    const match = /^chapters\.(\d+)\.chapter_id$/.exec(error.fieldPath ?? "");
    if (match !== null) {
      return {
        fieldError: { scope: "chapter", index: Number(match[1]), field: "chapter_id", message },
        message: null,
      };
    }
    return { fieldError: null, message };
  }

  function queueSave(): Promise<void> {
    const run = saveChainRef.current.then(async () => {
      const values = draftRef.current;
      if (sameDraft(values, savedRef.current)) {
        failedSaveRef.current = null;
        setFieldError(null);
        setFailureMessage(null);
        setSaveState("saved");
        return;
      }
      if (failedSaveRef.current !== null && sameDraft(values, failedSaveRef.current.draft)) {
        throw failedSaveRef.current.error;
      }

      setSaveState("saving");
      setFieldError(null);
      setFailureMessage(null);
      try {
        const saved = await updateStandardDraft(standardVersionId, values);
        const savedDraft = draftOf(saved);
        savedRef.current = savedDraft;
        failedSaveRef.current = null;
        queryClient.setQueryData(["standard", standardVersionId], saved);
        void queryClient.invalidateQueries({ queryKey: ["standards"] });

        if (sameDraft(draftRef.current, values)) {
          draftRef.current = savedDraft;
          setDraft(savedDraft);
          setSaveState("saved");
        } else {
          setSaveState("unsaved");
        }
      } catch (error) {
        setSaveState("failed");
        const failure = saveFailure(error);
        failedSaveRef.current = failure.fieldError === null ? null : { draft: values, error };
        setFieldError(failure.fieldError);
        setFailureMessage(failure.message);
        throw error;
      }
    });
    saveChainRef.current = run.catch(() => undefined);
    return run;
  }

  function updateInfoField(field: InfoField, value: string): void {
    const next = { ...draftRef.current, [field]: value };
    failedSaveRef.current = null;
    draftRef.current = next;
    setDraft(next);
    setSaveState((state) => (state === "saving" ? state : "unsaved"));
    if (fieldError?.scope === "info" && fieldError.field === field) {
      setFieldError(null);
    }
  }

  function updateChapterField(index: number, field: "chapter_id" | "name", value: string): void {
    const chapters = draftRef.current.chapters.map((chapter, chapterIndex) =>
      chapterIndex === index ? { ...chapter, [field]: value } : chapter,
    );
    const next = { ...draftRef.current, chapters };
    failedSaveRef.current = null;
    draftRef.current = next;
    setDraft(next);
    setSaveState((state) => (state === "saving" ? state : "unsaved"));
    if (fieldError?.scope === "chapter" && fieldError.index === index) {
      setFieldError(null);
    }
  }

  function updateTestItem(
    chapterIndex: number,
    itemIndex: number,
    changes: Partial<StandardTestItem>,
  ): void {
    const next = withTestItem(draftRef.current, chapterIndex, itemIndex, changes);
    failedSaveRef.current = null;
    draftRef.current = next;
    setDraft(next);
    setSaveState((state) => (state === "saving" ? state : "unsaved"));
  }

  async function select(next: Selection): Promise<void> {
    if (sameSelection(selectionRef.current, next)) {
      return;
    }
    try {
      await queueSave();
      updateSelection(next);
    } catch {
      // Keep the current selection and its input so failed edits are not discarded.
    }
  }

  async function commitImmediately(
    next: Draft,
    nextSelection: Selection = selectionRef.current,
  ): Promise<void> {
    const previousDraft = draftRef.current;
    const previousSelection = selectionRef.current;
    failedSaveRef.current = null;
    draftRef.current = next;
    setDraft(next);
    updateSelection(nextSelection);
    setSaveState("unsaved");
    try {
      await queueSave();
    } catch {
      if (draftRef.current === next) {
        draftRef.current = previousDraft;
        setDraft(previousDraft);
      }
      if (sameSelection(selectionRef.current, nextSelection)) {
        updateSelection(previousSelection);
      }
    }
  }

  function addChapter(): void {
    const next: Draft = {
      ...draftRef.current,
      chapters: [...draftRef.current.chapters, { chapter_id: "", name: "", test_items: [] }],
    };
    void commitImmediately(next, { kind: "chapter", index: next.chapters.length - 1 });
  }

  function moveChapter(index: number, offset: -1 | 1): void {
    const chapters = swapped(draftRef.current.chapters, index, offset);
    if (chapters === null) {
      return;
    }
    void commitImmediately(
      { ...draftRef.current, chapters },
      { kind: "chapter", index: index + offset },
    );
  }

  function deleteChapter(index: number): void {
    const remaining = draftRef.current.chapters.filter((_, chapterIndex) => chapterIndex !== index);
    const nextSelection: Selection =
      remaining.length === 0
        ? { kind: "info" }
        : { kind: "chapter", index: Math.min(index, remaining.length - 1) };
    setDeleteTarget(null);
    void commitImmediately({ ...draftRef.current, chapters: remaining }, nextSelection);
  }

  function addTestItem(chapterIndex: number): void {
    const chapter = draftRef.current.chapters[chapterIndex];
    if (chapter === undefined) {
      return;
    }
    const created: StandardTestItem = {
      test_item_id: suggestTestItemId(chapter),
      name: "",
      targets: [],
      purpose: "",
      method: "",
      criteria: [],
      criteria_logic: "AND",
    };
    const chapters = draftRef.current.chapters.map((current, index) =>
      index === chapterIndex
        ? { ...current, test_items: [...current.test_items, created] }
        : current,
    );
    void commitImmediately(
      { ...draftRef.current, chapters },
      { kind: "testItem", chapterIndex, itemIndex: chapter.test_items.length },
    );
  }

  function moveTestItem(chapterIndex: number, itemIndex: number, offset: -1 | 1): void {
    const chapter = draftRef.current.chapters[chapterIndex];
    if (chapter === undefined) {
      return;
    }
    const testItems = swapped(chapter.test_items, itemIndex, offset);
    if (testItems === null) {
      return;
    }
    const chapters = draftRef.current.chapters.map((existing, index) =>
      index === chapterIndex ? { ...existing, test_items: testItems } : existing,
    );
    void commitImmediately(
      { ...draftRef.current, chapters },
      { kind: "testItem", chapterIndex, itemIndex: itemIndex + offset },
    );
  }

  function deleteTestItem(chapterIndex: number, itemIndex: number): void {
    const chapter = draftRef.current.chapters[chapterIndex];
    if (chapter === undefined) {
      return;
    }
    const chapters = draftRef.current.chapters.map((existing, index) =>
      index === chapterIndex
        ? {
            ...existing,
            test_items: existing.test_items.filter(
              (_, currentItemIndex) => currentItemIndex !== itemIndex,
            ),
          }
        : existing,
    );
    setDeleteTarget(null);
    void commitImmediately(
      { ...draftRef.current, chapters },
      { kind: "chapter", index: chapterIndex },
    );
  }

  function updateCriterion(
    chapterIndex: number,
    itemIndex: number,
    criterionIndex: number,
    value: string,
  ): void {
    const item = draftRef.current.chapters[chapterIndex]?.test_items[itemIndex];
    if (item === undefined) {
      return;
    }
    const criteria = item.criteria.map((criterion, index) =>
      index === criterionIndex ? value : criterion,
    );
    updateTestItem(chapterIndex, itemIndex, { criteria });
  }

  function addCriterion(chapterIndex: number, itemIndex: number): void {
    const item = draftRef.current.chapters[chapterIndex]?.test_items[itemIndex];
    if (item === undefined) {
      return;
    }
    void commitImmediately(
      withTestItem(draftRef.current, chapterIndex, itemIndex, {
        criteria: [...item.criteria, ""],
      }),
    );
  }

  function removeCriterion(chapterIndex: number, itemIndex: number, criterionIndex: number): void {
    const item = draftRef.current.chapters[chapterIndex]?.test_items[itemIndex];
    if (item === undefined) {
      return;
    }
    void commitImmediately(
      withTestItem(draftRef.current, chapterIndex, itemIndex, {
        criteria: item.criteria.filter((_, index) => index !== criterionIndex),
      }),
    );
  }

  function moveCriterion(
    chapterIndex: number,
    itemIndex: number,
    criterionIndex: number,
    offset: -1 | 1,
  ): void {
    const item = draftRef.current.chapters[chapterIndex]?.test_items[itemIndex];
    if (item === undefined) {
      return;
    }
    const criteria = swapped(item.criteria, criterionIndex, offset);
    if (criteria === null) {
      return;
    }
    void commitImmediately(withTestItem(draftRef.current, chapterIndex, itemIndex, { criteria }));
  }

  function setTestItemTargets(
    chapterIndex: number,
    itemIndex: number,
    values: (string | number | boolean)[],
  ): void {
    const targets = inspectionTargets.filter((target) => values.includes(target));
    void commitImmediately(withTestItem(draftRef.current, chapterIndex, itemIndex, { targets }));
  }

  function setTestItemLogic(chapterIndex: number, itemIndex: number, logic: CriteriaLogic): void {
    void commitImmediately(
      withTestItem(draftRef.current, chapterIndex, itemIndex, { criteria_logic: logic }),
    );
  }

  const selectedChapterIndex = chapterIndexOf(selection);
  const selectedChapter =
    selectedChapterIndex === null ? null : (draft.chapters[selectedChapterIndex] ?? null);
  const selectedItem =
    selection.kind === "testItem"
      ? (selectedChapter?.test_items[selection.itemIndex] ?? null)
      : null;
  const deleteChapterTarget =
    deleteTarget?.kind === "chapter" ? (draft.chapters[deleteTarget.index] ?? null) : null;
  const deleteItem =
    deleteTarget?.kind === "testItem"
      ? (draft.chapters[deleteTarget.chapterIndex]?.test_items[deleteTarget.itemIndex] ?? null)
      : null;
  const saving = saveState === "saving";

  function infoFieldError(field: InfoField): string | null {
    return fieldError?.scope === "info" && fieldError.field === field ? fieldError.message : null;
  }

  function chapterError(index: number): string | null {
    return fieldError?.scope === "chapter" && fieldError.index === index
      ? fieldError.message
      : null;
  }

  const visibleFieldError =
    fieldError !== null &&
    ((fieldError.scope === "info" && selection.kind === "info") ||
      (fieldError.scope === "chapter" &&
        selection.kind === "chapter" &&
        selection.index === fieldError.index));
  const alertMessage = failureMessage ?? (visibleFieldError ? null : (fieldError?.message ?? null));

  return (
    <StandardWorkspace title={draft.name || t("standards.editor.title")}>
      <div className="standard-editor">
        <nav className="standard-editor-nav" aria-label={t("standards.editor.navLabel")}>
          <button
            type="button"
            className="standard-editor-nav-item"
            aria-current={selection.kind === "info" ? "page" : undefined}
            onClick={() => void select({ kind: "info" })}
          >
            {t("standards.editor.standardInfo")}
          </button>

          {draft.chapters.map((chapter, chapterIndex) => (
            <div key={chapterIndex} className="standard-editor-nav-chapter">
              <button
                type="button"
                className="standard-editor-nav-item"
                aria-current={
                  selection.kind === "chapter" && selection.index === chapterIndex
                    ? "page"
                    : undefined
                }
                onClick={() => void select({ kind: "chapter", index: chapterIndex })}
              >
                <span className="standard-editor-nav-id">
                  {chapter.chapter_id || t("standards.editor.unsetChapterId")}
                </span>
                <span className="standard-editor-nav-name">
                  {chapter.name || t("standards.editor.unsetChapterName")}
                </span>
                {isIncomplete(chapter) && (
                  <Tag color="gold">{t("standards.editor.incomplete")}</Tag>
                )}
                {chapterError(chapterIndex) && <Tag color="red">{t("standards.editor.error")}</Tag>}
              </button>

              {chapter.test_items.length > 0 && (
                <div className="standard-editor-nav-items">
                  {chapter.test_items.map((item, itemIndex) => (
                    <button
                      key={itemIndex}
                      type="button"
                      className="standard-editor-nav-item standard-editor-nav-item-child"
                      aria-current={
                        selection.kind === "testItem" &&
                        selection.chapterIndex === chapterIndex &&
                        selection.itemIndex === itemIndex
                          ? "page"
                          : undefined
                      }
                      onClick={() => void select({ kind: "testItem", chapterIndex, itemIndex })}
                    >
                      <span className="standard-editor-nav-id">
                        {item.test_item_id || t("standards.editor.unsetTestItemId")}
                      </span>
                      <span className="standard-editor-nav-name">
                        {item.name || t("standards.editor.unsetTestItemName")}
                      </span>
                      {isIncompleteTestItem(item) && (
                        <Tag color="gold">{t("standards.editor.incomplete")}</Tag>
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ))}

          <Button className="standard-editor-add" block disabled={saving} onClick={addChapter}>
            {t("standards.editor.addChapter")}
          </Button>
        </nav>

        <section className="standard-editor-panel">
          <div className="standard-editor-status">
            <Tag color={saveColors[saveState]}>{t(`standards.save.${saveState}`)}</Tag>
          </div>

          {alertMessage && <Alert type="error" showIcon title={alertMessage} />}

          {selection.kind === "info" && (
            <>
              <EditorField
                id="standard-name"
                label={t("standards.editor.name")}
                value={draft.name}
                error={infoFieldError("name")}
                onChange={(value) => updateInfoField("name", value)}
                onBlur={() => void queueSave().catch(() => undefined)}
              />
              <EditorField
                id="standard-identifier"
                label={t("standards.editor.standardId")}
                value={draft.standard_id}
                error={infoFieldError("standard_id")}
                onChange={(value) => updateInfoField("standard_id", value)}
                onBlur={() => void queueSave().catch(() => undefined)}
              />
              <EditorField
                id="standard-version"
                label={t("standards.editor.version")}
                value={draft.version}
                error={infoFieldError("version")}
                onChange={(value) => updateInfoField("version", value)}
                onBlur={() => void queueSave().catch(() => undefined)}
              />

              <dl className="standard-editor-meta">
                <dt>{t("standards.columns.status")}</dt>
                <dd>
                  <Tag color={standardStatusColors[document.status]}>
                    {t(`standards.status.${document.status}`)}
                  </Tag>
                </dd>
                <dt>{t("standards.columns.structure")}</dt>
                <dd>
                  <Tag color={document.structure_locked ? "green" : "default"}>
                    {document.structure_locked
                      ? t("standards.structure.locked")
                      : t("standards.structure.unlocked")}
                  </Tag>
                </dd>
                <dt>{t("standards.columns.lastCorrected")}</dt>
                <dd>
                  {formatTaipeiDateTime(document.last_corrected_at) ??
                    t("standards.neverCorrected")}
                </dd>
              </dl>
            </>
          )}

          {selection.kind === "chapter" && selectedChapter && (
            <ChapterPanel
              chapter={selectedChapter}
              index={selection.index}
              chapterCount={draft.chapters.length}
              saving={saving}
              error={chapterError(selection.index)}
              onChange={(field, value) => updateChapterField(selection.index, field, value)}
              onSave={() => void queueSave().catch(() => undefined)}
              onMove={(offset) => moveChapter(selection.index, offset)}
              onAddTestItem={() => addTestItem(selection.index)}
              onDelete={() => setDeleteTarget({ kind: "chapter", index: selection.index })}
            />
          )}

          {selection.kind === "testItem" && selectedItem && selectedChapter && (
            <TestItemPanel
              item={selectedItem}
              index={selection.itemIndex}
              itemCount={selectedChapter.test_items.length}
              saving={saving}
              onChange={(changes) =>
                updateTestItem(selection.chapterIndex, selection.itemIndex, changes)
              }
              onTargetsChange={(values) =>
                setTestItemTargets(selection.chapterIndex, selection.itemIndex, values)
              }
              onLogicChange={(logic) =>
                setTestItemLogic(selection.chapterIndex, selection.itemIndex, logic)
              }
              onCriterionChange={(criterionIndex, value) =>
                updateCriterion(selection.chapterIndex, selection.itemIndex, criterionIndex, value)
              }
              onAddCriterion={() => addCriterion(selection.chapterIndex, selection.itemIndex)}
              onRemoveCriterion={(criterionIndex) =>
                removeCriterion(selection.chapterIndex, selection.itemIndex, criterionIndex)
              }
              onMoveCriterion={(criterionIndex, offset) =>
                moveCriterion(selection.chapterIndex, selection.itemIndex, criterionIndex, offset)
              }
              onSave={() => void queueSave().catch(() => undefined)}
              onMove={(offset) => moveTestItem(selection.chapterIndex, selection.itemIndex, offset)}
              onDelete={() =>
                setDeleteTarget({
                  kind: "testItem",
                  chapterIndex: selection.chapterIndex,
                  itemIndex: selection.itemIndex,
                })
              }
            />
          )}
        </section>
      </div>

      {deleteChapterTarget !== null && (
        <DeleteChapterModal
          chapter={deleteChapterTarget}
          onConfirm={() => {
            if (deleteTarget?.kind === "chapter") {
              deleteChapter(deleteTarget.index);
            }
          }}
          onCancel={() => setDeleteTarget(null)}
        />
      )}

      {deleteItem !== null && deleteTarget?.kind === "testItem" && (
        <DeleteTestItemModal
          item={deleteItem}
          onConfirm={() => deleteTestItem(deleteTarget.chapterIndex, deleteTarget.itemIndex)}
          onCancel={() => setDeleteTarget(null)}
        />
      )}
    </StandardWorkspace>
  );
}

export function StandardEditorPage() {
  const { t } = useTranslation();
  const { standardVersionId = "" } = useParams();
  const standard = useQuery({
    queryKey: ["standard", standardVersionId],
    queryFn: () => fetchStandard(standardVersionId),
    enabled: standardVersionId !== "",
  });

  if (standard.isError) {
    return (
      <StandardWorkspace title={t("standards.editor.title")}>
        <Alert
          type="error"
          showIcon
          message={t("standards.editor.loadFailed")}
          description={translateApiError(t, standard.error)}
        />
      </StandardWorkspace>
    );
  }

  if (standard.data === undefined) {
    return (
      <StandardWorkspace title={t("standards.editor.title")}>
        <Spin aria-label={t("standards.editor.loading")} />
      </StandardWorkspace>
    );
  }

  return (
    <DraftEditor
      key={standard.data.standard_version_id}
      standardVersionId={standardVersionId}
      document={standard.data}
    />
  );
}
