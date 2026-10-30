import { Alert, Button, Tag } from "antd";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { ApiRequestError, type ApiIssue } from "../api/client";
import { translateApiError } from "../api/messages";
import {
  saveStandardErrata,
  type StandardDocument,
  type StandardDraftUpdate,
  type StandardTestItem,
} from "../api/standards";
import { formatTaipeiDateTime } from "../format";
import { buildErrata, errataDraftOf } from "../errata";
import { ChapterPanel, EditorField, TestItemPanel } from "./StandardEditorPanels";
import { ConfirmErrataModal, DiscardErrataModal } from "./StandardErrataPanels";
import { chapterIndexOf, selectionForPath, type Selection } from "./standardEditorNavigation";

type FieldIssue = { path: string; message: string };

type StandardErrataEditorProps = {
  standardVersionId: string;
  document: StandardDocument;
  onSaved: (document: StandardDocument) => void;
  onCancel: () => void;
};

export function StandardErrataEditor({
  standardVersionId,
  document,
  onSaved,
  onCancel,
}: StandardErrataEditorProps) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<StandardDraftUpdate>(() => errataDraftOf(document));
  const [selection, setSelection] = useState<Selection>({ kind: "info" });
  const [attempted, setAttempted] = useState(false);
  const [issues, setIssues] = useState<FieldIssue[]>([]);
  const [failureMessage, setFailureMessage] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [discardOpen, setDiscardOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const build = buildErrata(document, draft);
  const dirty = build.changes.length > 0;

  useEffect(() => {
    if (!dirty) {
      return;
    }
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warnBeforeUnload);
    return () => window.removeEventListener("beforeunload", warnBeforeUnload);
  }, [dirty]);

  function clearFeedback(): void {
    setIssues([]);
    setFailureMessage(null);
    setNotice(null);
  }

  function updateInfoName(value: string): void {
    setDraft((current) => ({ ...current, name: value }));
    clearFeedback();
  }

  function updateInfoField(
    field: "release_date" | "doc_moda_no" | "doc_motc_no",
    value: string,
  ): void {
    setDraft((current) => ({ ...current, [field]: value }));
    clearFeedback();
  }

  function updateChapterName(index: number, value: string): void {
    setDraft((current) => ({
      ...current,
      chapters: current.chapters.map((chapter, chapterIndex) =>
        chapterIndex === index ? { ...chapter, name: value } : chapter,
      ),
    }));
    clearFeedback();
  }

  function updateTestItem(
    chapterIndex: number,
    itemIndex: number,
    changes: Partial<StandardTestItem>,
  ): void {
    setDraft((current) => ({
      ...current,
      chapters: current.chapters.map((chapter, currentChapterIndex) =>
        currentChapterIndex === chapterIndex
          ? {
              ...chapter,
              test_items: chapter.test_items.map((item, currentItemIndex) =>
                currentItemIndex === itemIndex ? { ...item, ...changes } : item,
              ),
            }
          : chapter,
      ),
    }));
    clearFeedback();
  }

  function updateCriterion(
    chapterIndex: number,
    itemIndex: number,
    criterionIndex: number,
    value: string,
  ): void {
    const item = draft.chapters[chapterIndex]?.test_items[itemIndex];
    if (item === undefined) {
      return;
    }
    updateTestItem(chapterIndex, itemIndex, {
      criteria: item.criteria.map((criterion, index) =>
        index === criterionIndex ? value : criterion,
      ),
    });
  }

  function issuesFromError(error: unknown): FieldIssue[] {
    if (!(error instanceof ApiRequestError)) {
      return [];
    }
    if (error.issues.length > 0) {
      return error.issues.map((issue: ApiIssue) => ({
        path: issue.field_path ?? "",
        message: t(issue.message_key, issue.params),
      }));
    }
    if (error.fieldPath === null) {
      return [];
    }
    return [{ path: error.fieldPath, message: translateApiError(t, error) }];
  }

  function startSave(): void {
    setAttempted(true);
    setFailureMessage(null);
    setNotice(null);
    setIssues([]);
    if (build.blankPaths.length > 0) {
      const first = build.blankPaths[0];
      if (first !== undefined) {
        setSelection(selectionForPath(first));
      }
      return;
    }
    if (!dirty) {
      setNotice(t("standards.errata.noChanges"));
      return;
    }
    setConfirmOpen(true);
  }

  async function confirmSave(): Promise<void> {
    if (saving) {
      return;
    }
    setSaving(true);
    setFailureMessage(null);
    try {
      const saved = await saveStandardErrata(standardVersionId, build.payload);
      setConfirmOpen(false);
      onSaved(saved);
    } catch (error) {
      const mapped = issuesFromError(error);
      setIssues(mapped);
      setFailureMessage(mapped[0]?.message ?? translateApiError(t, error));
      const first = mapped[0];
      if (first !== undefined) {
        setSelection(selectionForPath(first.path));
      }
    } finally {
      setSaving(false);
    }
  }

  function requestCancel(): void {
    if (dirty) {
      setDiscardOpen(true);
      return;
    }
    onCancel();
  }

  function chapterChangeCount(chapterIndex: number): number {
    return build.changes.filter((change) => change.chapterIndex === chapterIndex).length;
  }

  function chapterNameModified(chapterIndex: number): boolean {
    return build.changes.some(
      (change) =>
        change.chapterIndex === chapterIndex &&
        change.itemIndex === null &&
        change.field === "name",
    );
  }

  function testItemModified(chapterIndex: number, itemIndex: number): boolean {
    return build.changes.some(
      (change) => change.chapterIndex === chapterIndex && change.itemIndex === itemIndex,
    );
  }

  function fieldError(path: string): string | null {
    return issues.find((issue) => issue.path === path)?.message ?? null;
  }

  function fieldInvalid(path: string): boolean {
    return build.blankPaths.includes(path) || issues.some((issue) => issue.path === path);
  }

  const selectedChapterIndex = chapterIndexOf(selection);
  const selectedChapter =
    selectedChapterIndex === null ? null : (draft.chapters[selectedChapterIndex] ?? null);
  const selectedItem =
    selection.kind === "testItem"
      ? (selectedChapter?.test_items[selection.itemIndex] ?? null)
      : null;
  const hasBlank = attempted && build.blankPaths.length > 0;

  return (
    <>
      <div className="standard-editor">
        <nav className="standard-editor-nav" aria-label={t("standards.editor.navLabel")}>
          <button
            type="button"
            className="standard-editor-nav-item"
            aria-current={selection.kind === "info" ? "page" : undefined}
            onClick={() => setSelection({ kind: "info" })}
          >
            {t("standards.editor.standardInfo")}
          </button>

          {draft.chapters.map((chapter, chapterIndex) => {
            const changeCount = chapterChangeCount(chapterIndex);
            return (
              <div key={chapterIndex} className="standard-editor-nav-chapter">
                <button
                  type="button"
                  className="standard-editor-nav-item"
                  aria-current={
                    selection.kind === "chapter" && selection.index === chapterIndex
                      ? "page"
                      : undefined
                  }
                  onClick={() => setSelection({ kind: "chapter", index: chapterIndex })}
                >
                  <span className="standard-editor-nav-id">
                    {chapter.chapter_id || t("standards.editor.unsetChapterId")}
                  </span>
                  <span className="standard-editor-nav-name">
                    {chapter.name || t("standards.editor.unsetChapterName")}
                  </span>
                  {chapterNameModified(chapterIndex) && (
                    <Tag color="blue">{t("standards.errata.modified")}</Tag>
                  )}
                  {changeCount > 0 && (
                    <Tag color="geekblue">
                      {t("standards.errata.containsChanges", { count: changeCount })}
                    </Tag>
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
                        onClick={() => setSelection({ kind: "testItem", chapterIndex, itemIndex })}
                      >
                        <span className="standard-editor-nav-id">
                          {item.test_item_id || t("standards.editor.unsetTestItemId")}
                        </span>
                        <span className="standard-editor-nav-name">
                          {item.name || t("standards.editor.unsetTestItemName")}
                        </span>
                        {testItemModified(chapterIndex, itemIndex) && (
                          <Tag color="blue">{t("standards.errata.modified")}</Tag>
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </nav>

        <section className="standard-editor-panel">
          <div className="standard-editor-status">
            <Tag color="blue">{t("standards.errata.mode")}</Tag>
            {dirty && <Tag color="warning">{t("standards.errata.unsaved")}</Tag>}
          </div>

          <div className="standard-editor-actions">
            <Button type="primary" autoInsertSpace={false} disabled={saving} onClick={startSave}>
              {t("standards.errata.save")}
            </Button>
            <Button autoInsertSpace={false} disabled={saving} onClick={requestCancel}>
              {t("standards.errata.exit")}
            </Button>
          </div>

          {hasBlank && <Alert type="error" showIcon title={t("standards.errata.blank")} />}
          {failureMessage && <Alert type="error" showIcon title={failureMessage} />}
          {notice && <Alert type="info" showIcon title={notice} />}

          {selection.kind === "info" && (
            <>
              <EditorField
                id="standard-name"
                label={t("standards.editor.name")}
                value={draft.name}
                error={fieldError("name")}
                invalid={fieldInvalid("name")}
                onChange={updateInfoName}
              />
              <EditorField
                id="standard-identifier"
                label={t("standards.editor.standardId")}
                value={draft.standard_id}
                disabled
                onChange={() => undefined}
              />
              <EditorField
                id="standard-version"
                label={t("standards.editor.version")}
                value={draft.version}
                disabled
                onChange={() => undefined}
              />
              <EditorField
                id="standard-release-date"
                label={t("standards.editor.releaseDate")}
                hint={t("standards.editor.releaseDateHint")}
                inputType="date"
                value={draft.release_date ?? ""}
                error={fieldError("release_date")}
                invalid={fieldInvalid("release_date")}
                onChange={(value) => updateInfoField("release_date", value)}
              />
              <EditorField
                id="standard-doc-moda-no"
                label={t("standards.editor.docModaNo")}
                hint={t("standards.editor.docModaNoHint")}
                value={draft.doc_moda_no ?? ""}
                error={fieldError("doc_moda_no")}
                invalid={fieldInvalid("doc_moda_no")}
                onChange={(value) => updateInfoField("doc_moda_no", value)}
              />
              <EditorField
                id="standard-doc-motc-no"
                label={t("standards.editor.docMotcNo")}
                hint={t("standards.editor.docMotcNoHint")}
                value={draft.doc_motc_no ?? ""}
                error={fieldError("doc_motc_no")}
                invalid={fieldInvalid("doc_motc_no")}
                onChange={(value) => updateInfoField("doc_motc_no", value)}
              />

              <dl className="standard-editor-meta">
                <dt>{t("standards.columns.status")}</dt>
                <dd>
                  <Tag color={document.status === "active" ? "green" : "default"}>
                    {t(`standards.status.${document.status}`)}
                  </Tag>
                </dd>
                <dt>{t("standards.columns.structure")}</dt>
                <dd>
                  <Tag color="green">{t("standards.structure.locked")}</Tag>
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
              mode="errata"
              modified={chapterNameModified(selection.index)}
              containsChanges={chapterChangeCount(selection.index)}
              testItemsNotice={null}
              fieldError={(field) => fieldError(`chapters.${selection.index}.${field}`)}
              fieldInvalid={(field) => fieldInvalid(`chapters.${selection.index}.${field}`)}
              onChange={(field, value) => {
                if (field === "name") {
                  updateChapterName(selection.index, value);
                }
              }}
              onMove={() => undefined}
              onAddTestItem={() => undefined}
              onDelete={() => undefined}
            />
          )}

          {selection.kind === "testItem" && selectedItem && selectedChapter && (
            <TestItemPanel
              item={selectedItem}
              index={selection.itemIndex}
              itemCount={selectedChapter.test_items.length}
              saving={saving}
              mode="errata"
              modified={testItemModified(selection.chapterIndex, selection.itemIndex)}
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
              onTargetsChange={() => undefined}
              onLogicChange={() => undefined}
              onCriterionChange={(criterionIndex, value) =>
                updateCriterion(selection.chapterIndex, selection.itemIndex, criterionIndex, value)
              }
              onAddCriterion={() => undefined}
              onRemoveCriterion={() => undefined}
              onMoveCriterion={() => undefined}
              onMove={() => undefined}
              onDelete={() => undefined}
            />
          )}
        </section>
      </div>

      {confirmOpen && (
        <ConfirmErrataModal
          document={document}
          changes={build.changes}
          saving={saving}
          error={failureMessage}
          onConfirm={() => void confirmSave()}
          onCancel={() => setConfirmOpen(false)}
        />
      )}

      {discardOpen && (
        <DiscardErrataModal
          onConfirm={() => {
            setDiscardOpen(false);
            onCancel();
          }}
          onCancel={() => setDiscardOpen(false)}
        />
      )}
    </>
  );
}
