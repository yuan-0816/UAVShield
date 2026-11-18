import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, Spin, Tag } from "antd";
import type { TFunction } from "i18next";
import { type ReactNode, useCallback, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router-dom";

import { ApiRequestError, type ApiIssue } from "../api/client";
import { translateApiError } from "../api/messages";
import {
  activateStandard,
  copyStandardVersion,
  deactivateStandard,
  deleteStandardVersion,
  fetchStandard,
  returnStandardToDraft,
  updateStandardDraft,
  type StandardChapter,
  type StandardDocument,
  type StandardDraftUpdate,
  type StandardTestItem,
} from "../api/standards";
import { fetchInspectionTools, type InspectionTool } from "../api/tools";
import { WorkspaceShell } from "../components/WorkspaceShell";
import { errataDraftOf } from "../errata";
import { formatTaipeiDateTime } from "../format";
import { useUnsavedChanges } from "../useUnsavedChanges";
import {
  inspectionTargets,
  isIncompleteTestItem,
  standardStatusColors,
  suggestTestItemId,
  type CriteriaLogic,
} from "../standards";
import { DeleteChapterModal, DeleteTestItemModal } from "./StandardDeleteModals";
import { ChapterPanel, EditorField, TestItemPanel } from "./StandardEditorPanels";
import { StandardErrataEditor } from "./StandardErrataEditor";
import {
  CopyStandardModal,
  DeleteStandardModal,
  LifecycleActions,
} from "./StandardLifecyclePanels";
import {
  chapterIndexOf,
  sameSelection,
  selectionForPath,
  type Selection,
} from "./standardEditorNavigation";

type Draft = StandardDraftUpdate;
type SaveState = "unsaved" | "saving" | "saved" | "failed";
type DeleteTarget =
  | { kind: "chapter"; index: number }
  | { kind: "testItem"; chapterIndex: number; itemIndex: number };
type FieldIssue = { path: string; message: string };
type InfoField =
  "name" | "standard_id" | "version" | "release_date" | "doc_moda_no" | "doc_motc_no";

const saveColors: Record<SaveState, string> = {
  unsaved: "warning",
  saving: "processing",
  saved: "success",
  failed: "error",
};

function sameDraft(left: Draft, right: Draft): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function isIncomplete(chapter: StandardChapter): boolean {
  return chapter.chapter_id.trim() === "" || chapter.name.trim() === "";
}

function issueMessage(t: TFunction, issue: ApiIssue): FieldIssue {
  return {
    path: issue.field_path ?? "",
    message: t(issue.message_key, issue.params),
  };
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
  tools: InspectionTool[];
};

function DraftEditor({ standardVersionId, document, tools }: DraftEditorProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [draft, setDraft] = useState<Draft>(() => errataDraftOf(document));
  const draftRef = useRef<Draft>(draft);
  const savedRef = useRef<Draft>(draft);
  const saveChainRef = useRef<Promise<void>>(Promise.resolve());
  const failedSaveRef = useRef<{ draft: Draft; error: unknown } | null>(null);

  const [selection, setSelection] = useState<Selection>({ kind: "info" });
  const selectionRef = useRef<Selection>({ kind: "info" });
  const [errataActive, setErrataActive] = useState(false);

  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [fieldIssues, setFieldIssues] = useState<FieldIssue[]>([]);
  const [activationIssues, setActivationIssues] = useState<FieldIssue[]>([]);
  const [failureMessage, setFailureMessage] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);
  const [copyOpen, setCopyOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [lifecycleBusy, setLifecycleBusy] = useState(false);
  const [lifecycleError, setLifecycleError] = useState<string | null>(null);
  const [copyError, setCopyError] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const editable = document.status === "draft" && !document.structure_locked;
  const standardIdFixed = document.copied_from_standard_version_id != null;
  const allIssues = [...fieldIssues, ...activationIssues];

  const discardDraftEdits = useCallback(() => {
    draftRef.current = savedRef.current;
    failedSaveRef.current = null;
    setDraft(savedRef.current);
    setSaveState("saved");
    clearIssues();
  }, []);
  useUnsavedChanges(saveState !== "saved", discardDraftEdits);

  function updateSelection(next: Selection): void {
    selectionRef.current = next;
    setSelection(next);
  }

  function issuesFromError(error: unknown): FieldIssue[] {
    if (!(error instanceof ApiRequestError)) {
      return [];
    }
    if (error.issues.length > 0) {
      return error.issues.map((issue) => issueMessage(t, issue));
    }
    if (error.fieldPath === null) {
      return [];
    }
    return [{ path: error.fieldPath, message: translateApiError(t, error) }];
  }

  function clearIssues(): void {
    setFieldIssues([]);
    setActivationIssues([]);
    setFailureMessage(null);
    setLifecycleError(null);
  }

  function applyDocument(next: StandardDocument): void {
    queryClient.setQueryData(["standard", standardVersionId], next);
    const nextDraft = errataDraftOf(next);
    savedRef.current = nextDraft;
    failedSaveRef.current = null;
    draftRef.current = nextDraft;
    setDraft(nextDraft);
    setSaveState("saved");
    void queryClient.invalidateQueries({ queryKey: ["standards"] });
  }

  function queueSave(): Promise<void> {
    const run = saveChainRef.current.then(async () => {
      const values = draftRef.current;
      if (sameDraft(values, savedRef.current)) {
        failedSaveRef.current = null;
        setFailureMessage(null);
        setSaveState("saved");
        return;
      }
      if (failedSaveRef.current !== null && sameDraft(values, failedSaveRef.current.draft)) {
        throw failedSaveRef.current.error;
      }

      setSaveState("saving");
      setFieldIssues([]);
      setFailureMessage(null);
      try {
        const saved = await updateStandardDraft(standardVersionId, values);
        const savedDraft = errataDraftOf(saved);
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
        const issues = issuesFromError(error);
        failedSaveRef.current = issues.length === 0 ? null : { draft: values, error };
        setFieldIssues(issues);
        setFailureMessage(issues.length === 0 ? translateApiError(t, error) : null);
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
    clearIssues();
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
    clearIssues();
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
    clearIssues();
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

  async function activate(): Promise<void> {
    if (lifecycleBusy) {
      return;
    }
    clearIssues();
    setLifecycleBusy(true);
    try {
      await queueSave();
    } catch {
      setLifecycleBusy(false);
      return;
    }
    try {
      applyDocument(await activateStandard(standardVersionId));
    } catch (error) {
      const issues = issuesFromError(error);
      const first = issues[0];
      if (first === undefined) {
        setLifecycleError(translateApiError(t, error));
      } else {
        setActivationIssues(issues);
        updateSelection(selectionForPath(first.path));
      }
    } finally {
      setLifecycleBusy(false);
    }
  }

  async function runLifecycle(action: () => Promise<StandardDocument>): Promise<void> {
    if (lifecycleBusy) {
      return;
    }
    setLifecycleError(null);
    setLifecycleBusy(true);
    try {
      applyDocument(await action());
    } catch (error) {
      setLifecycleError(translateApiError(t, error));
    } finally {
      setLifecycleBusy(false);
    }
  }

  async function confirmCopy(version: string): Promise<void> {
    setCopyError(null);
    setLifecycleBusy(true);
    try {
      const copied = await copyStandardVersion(standardVersionId, version);
      queryClient.setQueryData(["standard", copied.standard_version_id], copied);
      void queryClient.invalidateQueries({ queryKey: ["standards"] });
      setCopyOpen(false);
      navigate(`/standards/${copied.standard_version_id}`);
    } catch (error) {
      setCopyError(translateApiError(t, error));
    } finally {
      setLifecycleBusy(false);
    }
  }

  async function confirmDelete(): Promise<void> {
    setDeleteError(null);
    setLifecycleBusy(true);
    try {
      await deleteStandardVersion(standardVersionId);
      setDeleteOpen(false);
      navigate("/standards");
      queryClient.removeQueries({ queryKey: ["standard", standardVersionId] });
      void queryClient.invalidateQueries({ queryKey: ["standards"] });
    } catch (error) {
      setDeleteError(translateApiError(t, error));
    } finally {
      setLifecycleBusy(false);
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

  function setTestItemToolIds(
    chapterIndex: number,
    itemIndex: number,
    values: (string | number | boolean)[],
  ): void {
    const tool_source_ids = values.filter((value): value is string => typeof value === "string");
    void commitImmediately(
      withTestItem(draftRef.current, chapterIndex, itemIndex, { tool_source_ids }),
    );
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

  function fieldError(path: string): string | null {
    return fieldIssues.find((issue) => issue.path === path)?.message ?? null;
  }

  function fieldInvalid(path: string): boolean {
    return allIssues.some((issue) => issue.path === path);
  }

  function chapterHasError(index: number): boolean {
    const prefix = `chapters.${index}`;
    return allIssues.some((issue) => issue.path === prefix || issue.path.startsWith(`${prefix}.`));
  }

  function testItemHasError(chapterIndex: number, itemIndex: number): boolean {
    return allIssues.some((issue) =>
      issue.path.startsWith(`chapters.${chapterIndex}.test_items.${itemIndex}.`),
    );
  }

  function issueIsVisible(issue: FieldIssue): boolean {
    return sameSelection(selectionForPath(issue.path), selection);
  }

  const hiddenFieldIssue = fieldIssues.find((issue) => !issueIsVisible(issue)) ?? null;

  if (errataActive) {
    return (
      <StandardWorkspace title={document.name || t("standards.editor.title")}>
        <StandardErrataEditor
          standardVersionId={standardVersionId}
          document={document}
          onSaved={(next) => {
            applyDocument(next);
            setErrataActive(false);
          }}
          onCancel={() => setErrataActive(false)}
        />
      </StandardWorkspace>
    );
  }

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
                {chapterHasError(chapterIndex) && (
                  <Tag color="red">{t("standards.editor.error")}</Tag>
                )}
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
                      {testItemHasError(chapterIndex, itemIndex) && (
                        <Tag color="red">{t("standards.editor.error")}</Tag>
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ))}

          {editable && (
            <Button className="standard-editor-add" block disabled={saving} onClick={addChapter}>
              {t("standards.editor.addChapter")}
            </Button>
          )}
        </nav>

        <section className="standard-editor-panel">
          <div className="standard-editor-status">
            <Tag color={saveColors[saveState]}>{t(`standards.save.${saveState}`)}</Tag>
          </div>

          <LifecycleActions
            document={document}
            busy={lifecycleBusy}
            onActivate={() => void activate()}
            onReturnToDraft={() =>
              void runLifecycle(() => returnStandardToDraft(standardVersionId))
            }
            onDeactivate={() => void runLifecycle(() => deactivateStandard(standardVersionId))}
            onErrata={() => setErrataActive(true)}
            onCopy={() => {
              setCopyError(null);
              setCopyOpen(true);
            }}
            onDelete={() => {
              setDeleteError(null);
              setDeleteOpen(true);
            }}
          />

          {lifecycleError && <Alert type="error" showIcon title={lifecycleError} />}
          {failureMessage && <Alert type="error" showIcon title={failureMessage} />}
          {hiddenFieldIssue && <Alert type="error" showIcon title={hiddenFieldIssue.message} />}

          {activationIssues.length > 0 && (
            <Alert
              type="error"
              showIcon
              title={t("standards.editor.activationFailed")}
              description={
                <ul className="standard-editor-issues">
                  {activationIssues.map((issue, issueIndex) => (
                    <li key={`${issue.path}-${issueIndex}`}>
                      <button
                        type="button"
                        className="standard-editor-issue"
                        onClick={() => void select(selectionForPath(issue.path))}
                      >
                        {issue.message}
                      </button>
                    </li>
                  ))}
                </ul>
              }
            />
          )}

          {selection.kind === "info" && (
            <>
              <EditorField
                id="standard-name"
                label={t("standards.editor.name")}
                value={draft.name}
                disabled={!editable}
                error={fieldError("name")}
                invalid={fieldInvalid("name")}
                onChange={(value) => updateInfoField("name", value)}
                onBlur={() => void queueSave().catch(() => undefined)}
              />
              <EditorField
                id="standard-identifier"
                label={t("standards.editor.standardId")}
                value={draft.standard_id}
                disabled={!editable || standardIdFixed}
                error={fieldError("standard_id")}
                invalid={fieldInvalid("standard_id")}
                onChange={(value) => updateInfoField("standard_id", value)}
                onBlur={() => void queueSave().catch(() => undefined)}
              />
              <EditorField
                id="standard-version"
                label={t("standards.editor.version")}
                value={draft.version}
                disabled={!editable}
                error={fieldError("version")}
                invalid={fieldInvalid("version")}
                onChange={(value) => updateInfoField("version", value)}
                onBlur={() => void queueSave().catch(() => undefined)}
              />
              <EditorField
                id="standard-release-date"
                label={t("standards.editor.releaseDate")}
                hint={t("standards.editor.releaseDateHint")}
                inputType="date"
                value={draft.release_date ?? ""}
                disabled={!editable}
                error={fieldError("release_date")}
                invalid={fieldInvalid("release_date")}
                onChange={(value) => updateInfoField("release_date", value)}
                onBlur={() => void queueSave().catch(() => undefined)}
              />
              <EditorField
                id="standard-doc-moda-no"
                label={t("standards.editor.docModaNo")}
                hint={t("standards.editor.docModaNoHint")}
                value={draft.doc_moda_no ?? ""}
                disabled={!editable}
                error={fieldError("doc_moda_no")}
                invalid={fieldInvalid("doc_moda_no")}
                onChange={(value) => updateInfoField("doc_moda_no", value)}
                onBlur={() => void queueSave().catch(() => undefined)}
              />
              <EditorField
                id="standard-doc-motc-no"
                label={t("standards.editor.docMotcNo")}
                hint={t("standards.editor.docMotcNoHint")}
                value={draft.doc_motc_no ?? ""}
                disabled={!editable}
                error={fieldError("doc_motc_no")}
                invalid={fieldInvalid("doc_motc_no")}
                onChange={(value) => updateInfoField("doc_motc_no", value)}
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
              mode={editable ? "draft" : "view"}
              testItemsNotice={fieldError(`chapters.${selection.index}.test_items`)}
              fieldError={(field) => fieldError(`chapters.${selection.index}.${field}`)}
              fieldInvalid={(field) => fieldInvalid(`chapters.${selection.index}.${field}`)}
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
              mode={editable ? "draft" : "view"}
              fieldError={(field) =>
                fieldError(
                  `chapters.${selection.chapterIndex}.test_items.${selection.itemIndex}.${field}`,
                )
              }
              fieldInvalid={(field) =>
                fieldInvalid(
                  `chapters.${selection.chapterIndex}.test_items.${selection.itemIndex}.${field}`,
                )
              }
              onChange={(changes) =>
                updateTestItem(selection.chapterIndex, selection.itemIndex, changes)
              }
              onTargetsChange={(values) =>
                setTestItemTargets(selection.chapterIndex, selection.itemIndex, values)
              }
              tools={tools}
              onToolIdsChange={(values) =>
                setTestItemToolIds(selection.chapterIndex, selection.itemIndex, values)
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

      {copyOpen && (
        <CopyStandardModal
          document={document}
          busy={lifecycleBusy}
          error={copyError}
          onConfirm={(version) => void confirmCopy(version)}
          onCancel={() => setCopyOpen(false)}
        />
      )}

      {deleteOpen && (
        <DeleteStandardModal
          document={document}
          busy={lifecycleBusy}
          error={deleteError}
          onConfirm={() => void confirmDelete()}
          onCancel={() => setDeleteOpen(false)}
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
  const tools = useQuery({
    queryKey: ["inspection-tools"],
    queryFn: fetchInspectionTools,
    retry: false,
    staleTime: 60_000,
  });

  if (standard.isError) {
    return (
      <StandardWorkspace title={t("standards.editor.title")}>
        <Alert
          type="error"
          showIcon
          title={t("standards.editor.loadFailed")}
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
      tools={tools.data?.tools ?? []}
    />
  );
}
