import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, Input, Modal, Spin, Tag } from "antd";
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
} from "../api/standards";
import { WorkspaceShell } from "../components/WorkspaceShell";
import { formatTaipeiDateTime } from "../format";
import { standardStatusColors } from "../standards";

type Draft = StandardDraftUpdate;
type InfoField = "name" | "standard_id" | "version";
type SaveState = "unsaved" | "saving" | "saved" | "failed";
type Selection = { kind: "info" } | { kind: "chapter"; index: number };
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
  return left.index === right.index;
}

function isInfoField(value: string | null): value is InfoField {
  return value !== null && infoFields.some((field) => field === value);
}

function isIncomplete(chapter: StandardChapter): boolean {
  return chapter.chapter_id.trim() === "" || chapter.name.trim() === "";
}

type EditorFieldProps = {
  id: string;
  label: string;
  value: string;
  error?: string | null;
  onChange: (value: string) => void;
  onBlur: () => void;
};

function EditorField({ id, label, value, error = null, onChange, onBlur }: EditorFieldProps) {
  const errorId = `${id}-error`;
  return (
    <div className="editor-field">
      <label htmlFor={id}>{label}</label>
      <Input
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onBlur={onBlur}
        status={error ? "error" : undefined}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
      />
      {error && (
        <p className="editor-field-error" id={errorId} role="alert">
          {error}
        </p>
      )}
    </div>
  );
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
  const [deleteOpen, setDeleteOpen] = useState(false);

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

  async function commitStructural(next: Draft, nextSelection: Selection): Promise<void> {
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
    void commitStructural(next, { kind: "chapter", index: next.chapters.length - 1 });
  }

  function moveChapter(index: number, offset: -1 | 1): void {
    const target = index + offset;
    const chapters = [...draftRef.current.chapters];
    if (target < 0 || target >= chapters.length) {
      return;
    }
    const current = chapters[index];
    const neighbour = chapters[target];
    if (current === undefined || neighbour === undefined) {
      return;
    }
    chapters[index] = neighbour;
    chapters[target] = current;
    void commitStructural({ ...draftRef.current, chapters }, { kind: "chapter", index: target });
  }

  function deleteChapter(index: number): void {
    const remaining = draftRef.current.chapters.filter((_, chapterIndex) => chapterIndex !== index);
    const nextSelection: Selection =
      remaining.length === 0
        ? { kind: "info" }
        : { kind: "chapter", index: Math.min(index, remaining.length - 1) };
    setDeleteOpen(false);
    void commitStructural({ ...draftRef.current, chapters: remaining }, nextSelection);
  }

  const selectedIndex = selection.kind === "chapter" ? selection.index : null;
  const selectedChapter = selectedIndex === null ? null : (draft.chapters[selectedIndex] ?? null);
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

          {draft.chapters.map((chapter, index) => (
            <button
              key={index}
              type="button"
              className="standard-editor-nav-item"
              aria-current={
                selection.kind === "chapter" && selection.index === index ? "page" : undefined
              }
              onClick={() => void select({ kind: "chapter", index })}
            >
              <span className="standard-editor-nav-id">
                {chapter.chapter_id || t("standards.editor.unsetChapterId")}
              </span>
              <span className="standard-editor-nav-name">
                {chapter.name || t("standards.editor.unsetChapterName")}
              </span>
              {isIncomplete(chapter) && <Tag color="gold">{t("standards.editor.incomplete")}</Tag>}
              {chapterError(index) && <Tag color="red">{t("standards.editor.error")}</Tag>}
            </button>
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

          {selectedIndex !== null && selectedChapter && (
            <>
              <h2 className="standard-editor-heading">
                {t("standards.editor.chapter")}
                {isIncomplete(selectedChapter) && (
                  <Tag color="gold">{t("standards.editor.incomplete")}</Tag>
                )}
              </h2>

              <EditorField
                id="chapter-id"
                label={t("standards.editor.chapterId")}
                value={selectedChapter.chapter_id}
                error={chapterError(selectedIndex)}
                onChange={(value) => updateChapterField(selectedIndex, "chapter_id", value)}
                onBlur={() => void queueSave().catch(() => undefined)}
              />
              <EditorField
                id="chapter-name"
                label={t("standards.editor.chapterName")}
                value={selectedChapter.name}
                onChange={(value) => updateChapterField(selectedIndex, "name", value)}
                onBlur={() => void queueSave().catch(() => undefined)}
              />

              <div className="standard-editor-actions">
                <Button
                  autoInsertSpace={false}
                  disabled={saving || selectedIndex === 0}
                  onClick={() => moveChapter(selectedIndex, -1)}
                >
                  {t("standards.editor.moveUp")}
                </Button>
                <Button
                  autoInsertSpace={false}
                  disabled={saving || selectedIndex === draft.chapters.length - 1}
                  onClick={() => moveChapter(selectedIndex, 1)}
                >
                  {t("standards.editor.moveDown")}
                </Button>
                <Button danger disabled={saving} onClick={() => setDeleteOpen(true)}>
                  {t("standards.editor.deleteChapter")}
                </Button>
              </div>
            </>
          )}
        </section>
      </div>

      {deleteOpen && selectedIndex !== null && selectedChapter && (
        <Modal
          open
          title={t("standards.editor.deleteChapterTitle")}
          okText={t("standards.editor.confirmDelete")}
          cancelText={t("standards.editor.cancel")}
          cancelButtonProps={{ autoInsertSpace: false }}
          okButtonProps={{ danger: true }}
          onOk={() => deleteChapter(selectedIndex)}
          onCancel={() => setDeleteOpen(false)}
        >
          <p className="standard-editor-delete-warning">
            {t("standards.editor.deleteChapterPrompt")}
          </p>
          <dl className="standard-editor-delete-summary">
            <dt>{t("standards.editor.chapterId")}</dt>
            <dd>{selectedChapter.chapter_id || t("standards.editor.unsetChapterId")}</dd>
            <dt>{t("standards.editor.chapterName")}</dt>
            <dd>{selectedChapter.name || t("standards.editor.unsetChapterName")}</dd>
            <dt>{t("standards.editor.testItems")}</dt>
            <dd>
              {t("standards.editor.testItemCount", {
                count: selectedChapter.test_items.length,
              })}
            </dd>
          </dl>
          {selectedChapter.test_items.length > 0 && (
            <ul className="standard-editor-delete-items">
              {selectedChapter.test_items.map((item) => (
                <li key={item.test_item_id}>
                  {item.test_item_id} {item.name}
                </li>
              ))}
            </ul>
          )}
        </Modal>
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
