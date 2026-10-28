import { Button, Checkbox, Input, Radio, Table, Tag } from "antd";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import {
  discardStagedDeclaration,
  previewDeclaration,
  stageDeclaration,
  type DeclarationPreviewChange,
  type DeclarationPreviewIssue,
  type DeclarationPreviewResponse,
} from "../api/declarations";
import { ApiRequestError } from "../api/client";
import { translateApiError } from "../api/messages";
import { pickDocx } from "../api/picker";

export interface DeclarationPending {
  stagedId: string;
  fileName: string;
  sourcePath: string;
}

export interface CurrentDeclaration {
  current_path: string | null;
  confirmed_at: string | null;
}

interface DeclarationSectionProps {
  projectPath: string;
  current: CurrentDeclaration | null;
  values: Record<string, string>;
  onApplyValues: (updates: Record<string, string>) => void;
  pending: DeclarationPending | null;
  onPendingChange: (pending: DeclarationPending | null) => void;
  removalPending: boolean;
  onRemovalChange: (removal: boolean) => void;
}

function fileNameOf(path: string | null): string | null {
  if (path === null || path === "") return null;
  const normalized = path.replace(/\\/g, "/");
  const parts = normalized.split("/");
  return parts[parts.length - 1] ?? null;
}

function IssueItem({ issue }: { issue: DeclarationPreviewIssue }) {
  const { t } = useTranslation();
  let key = issue.kind;
  if (key === "blank_tag") key = "blankTag";
  if (key === "unknown_tag") key = "unknownTag";
  if (key === "unsupported_field_type") key = "unsupportedFieldType";
  if (key === "unsupported_control_type") key = "unsupportedControlType";
  if (key === "deactivated_tag") key = "deactivatedTag";
  if (key === "nested_control") key = "nestedControl";
  return (
    <li>
      <Tag color="warning">{t(`projectWorkspace.declaration.issuesTitle`)}</Tag>
      <span>{`${key}${issue.tag ? `：${issue.tag}` : ""}`}</span>
    </li>
  );
}

export function ProjectWorkspaceDeclaration({
  projectPath,
  current,
  values,
  onApplyValues,
  pending,
  onPendingChange,
  removalPending,
  onRemovalChange,
}: DeclarationSectionProps) {
  const { t } = useTranslation();
  const [sourcePath, setSourcePath] = useState("");
  const [preview, setPreview] = useState<DeclarationPreviewResponse | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [pickerMessage, setPickerMessage] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [choices, setChoices] = useState<Record<string, string>>({});
  const [confirming, setConfirming] = useState(false);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [discarding, setDiscarding] = useState(false);

  const currentFile = fileNameOf(current?.current_path ?? null);

  const changes: DeclarationPreviewChange[] = useMemo(() => preview?.changes ?? [], [preview]);

  function ensureSelection(next: DeclarationPreviewResponse): void {
    const initial: Record<string, boolean> = {};
    for (const change of next.changes) {
      initial[change.field_id] = true;
    }
    setSelected(initial);
    setChoices({});
  }

  async function handlePick(): Promise<void> {
    if (picking) return;
    setPicking(true);
    setPickerMessage(t("projectWorkspace.declaration.picking"));
    try {
      const result = await pickDocx();
      if (result.status === "canceled") {
        setPickerMessage(t("projectWorkspace.declaration.pickerCanceled"));
      } else if (result.path !== null && result.path !== undefined) {
        setPickerMessage(null);
        setSourcePath(result.path);
      }
    } catch (error) {
      setPickerMessage(translateApiError(t, error));
    } finally {
      setPicking(false);
    }
  }

  async function handlePreview(): Promise<void> {
    if (sourcePath.trim() === "" || previewing) return;
    setPreviewing(true);
    setPreviewError(null);
    setConfirmError(null);
    try {
      const result = await previewDeclaration({
        path: projectPath,
        source_path: sourcePath,
        current_values: values,
      });
      setPreview(result);
      ensureSelection(result);
    } catch (error) {
      setPreview(null);
      if (error instanceof ApiRequestError && error.code === "declaration_nested") {
        setPreviewError(t("projectWorkspace.declaration.nestedBlocked"));
      } else {
        setPreviewError(translateApiError(t, error));
      }
    } finally {
      setPreviewing(false);
    }
  }

  function handleSelectAll(): void {
    const next: Record<string, boolean> = {};
    for (const change of changes) next[change.field_id] = true;
    setSelected(next);
  }

  function handleSelectNone(): void {
    setSelected({});
  }

  async function handleConfirm(): Promise<void> {
    if (preview === null || confirming) return;
    const chosen = changes.filter((change) => selected[change.field_id] === true);
    for (const change of chosen) {
      if (change.has_conflict && (choices[change.field_id] ?? "") === "") {
        setConfirmError(t("projectWorkspace.declaration.conflictRequired"));
        return;
      }
    }
    // Replace any existing pending file first: only one confirmed import may exist.
    if (pending !== null) {
      try {
        await discardStagedDeclaration({
          path: projectPath,
          staged_ids: [pending.stagedId],
        });
      } catch {
        // Best effort: the backend enforces a single pending file on next stage.
      }
    }
    setConfirming(true);
    setConfirmError(null);
    try {
      const staged = await stageDeclaration({
        path: projectPath,
        source_path: preview.source_path,
      });
      const updates: Record<string, string> = {};
      for (const change of chosen) {
        if (change.has_conflict) {
          const picked = choices[change.field_id];
          if (picked !== undefined) updates[change.field_id] = picked;
        } else if (change.document_value !== null && change.document_value !== undefined) {
          updates[change.field_id] = change.document_value;
        }
      }
      onApplyValues(updates);
      onPendingChange({
        stagedId: staged.staged_id,
        fileName: staged.file_name,
        sourcePath: staged.source_path,
      });
      if (removalPending) onRemovalChange(false);
      setPreview(null);
      setSelected({});
      setChoices({});
    } catch (error) {
      if (error instanceof ApiRequestError && error.code === "declaration_nested") {
        setConfirmError(t("projectWorkspace.declaration.nestedBlocked"));
      } else {
        setConfirmError(translateApiError(t, error));
      }
    } finally {
      setConfirming(false);
    }
  }

  async function handleCancelPending(): Promise<void> {
    if (pending === null || discarding) return;
    setDiscarding(true);
    try {
      await discardStagedDeclaration({ path: projectPath, staged_ids: [pending.stagedId] });
    } catch {
      // Temp files are harmless without a save; keep the pending cleared locally.
    } finally {
      onPendingChange(null);
      setDiscarding(false);
    }
  }

  return (
    <section aria-label={t("projectWorkspace.declaration.section")}>
      <h3>{t("projectWorkspace.declaration.section")}</h3>
      <p>{t("projectWorkspace.declaration.hint")}</p>
      <p>{t("projectWorkspace.declaration.singlePendingHint")}</p>

      <div>
        <h4>{t("projectWorkspace.declaration.currentTitle")}</h4>
        {currentFile === null ? (
          <p>{t("projectWorkspace.declaration.noCurrent")}</p>
        ) : (
          <p>
            <span>{t("projectWorkspace.declaration.fileName")}：</span>
            <span>{currentFile}</span>
            <span>／{t("projectWorkspace.declaration.confirmedAt")}：</span>
            <span>{current?.confirmed_at ?? t("projectWorkspace.declaration.noConfirmedAt")}</span>
            <Tag color={removalPending ? "warning" : "success"}>
              {removalPending
                ? t("projectWorkspace.declaration.removalPending")
                : t("projectWorkspace.photos.saved")}
            </Tag>
          </p>
        )}
        {currentFile !== null && !removalPending && (
          <div>
            <p>{t("projectWorkspace.declaration.removeHint")}</p>
            <Button onClick={() => onRemovalChange(true)} disabled={pending !== null}>
              {t("projectWorkspace.declaration.removeCurrent")}
            </Button>
          </div>
        )}
        {removalPending && (
          <Button onClick={() => onRemovalChange(false)}>
            {t("projectWorkspace.declaration.cancelRemoval")}
          </Button>
        )}
      </div>

      {pending !== null && (
        <div>
          <Tag color="warning">{t("projectWorkspace.declaration.pendingTitle")}</Tag>
          <p>
            <span>{t("projectWorkspace.declaration.pendingFile")}：</span>
            <span>{pending.fileName}</span>
          </p>
          <p>{t("projectWorkspace.declaration.stagedHint")}</p>
          <Button onClick={() => void handleCancelPending()} loading={discarding}>
            {t("projectWorkspace.declaration.cancelPending")}
          </Button>
        </div>
      )}

      <div>
        <label>
          {t("projectWorkspace.declaration.pathLabel")}
          <Input
            value={sourcePath}
            placeholder={t("projectWorkspace.declaration.pathPlaceholder")}
            onChange={(event) => setSourcePath(event.target.value)}
          />
        </label>
        <Button onClick={() => void handlePick()} loading={picking}>
          {t("projectWorkspace.declaration.pickDocx")}
        </Button>
        <Button
          onClick={() => void handlePreview()}
          loading={previewing}
          disabled={sourcePath.trim() === ""}
        >
          {t("projectWorkspace.declaration.preview")}
        </Button>
        {pickerMessage !== null && <p>{pickerMessage}</p>}
        {previewError !== null && <p role="alert">{previewError}</p>}
      </div>

      {preview !== null && (
        <div>
          <h4>{t("projectWorkspace.declaration.changesTitle")}</h4>
          {changes.length === 0 ? (
            <p>{t("projectWorkspace.declaration.noChanges")}</p>
          ) : (
            <>
              <Button onClick={handleSelectAll}>
                {t("projectWorkspace.declaration.selectAll")}
              </Button>
              <Button onClick={handleSelectNone}>
                {t("projectWorkspace.declaration.selectNone")}
              </Button>
              <Table
                dataSource={changes}
                rowKey={(row) => row.field_id}
                pagination={false}
                columns={[
                  {
                    title: "",
                    key: "select",
                    render: (_, row) => (
                      <Checkbox
                        checked={selected[row.field_id] === true}
                        onChange={(event) =>
                          setSelected((prev) => ({
                            ...prev,
                            [row.field_id]: event.target.checked,
                          }))
                        }
                        aria-label={`${row.display_name}`}
                      />
                    ),
                  },
                  { title: "ID", dataIndex: "field_id", key: "field" },
                  { title: "Tag", dataIndex: "tag", key: "tag" },
                  {
                    title: t("projectWorkspace.declaration.currentValue"),
                    dataIndex: "current_value",
                    key: "current",
                    render: (value: string | null) =>
                      value ?? t("projectWorkspace.declaration.emptyValue"),
                  },
                  {
                    title: t("projectWorkspace.declaration.documentValue"),
                    key: "document",
                    render: (_, row) =>
                      row.has_conflict ? (
                        <Radio.Group
                          value={choices[row.field_id] ?? null}
                          onChange={(event) =>
                            setChoices((prev) => ({ ...prev, [row.field_id]: event.target.value }))
                          }
                          disabled={selected[row.field_id] !== true}
                        >
                          {row.conflict_values.map((option) => (
                            <Radio key={option} value={option}>
                              {option}
                            </Radio>
                          ))}
                        </Radio.Group>
                      ) : (
                        (row.document_value ?? t("projectWorkspace.declaration.emptyValue"))
                      ),
                  },
                  {
                    title: "",
                    key: "flags",
                    render: (_, row) => (
                      <>
                        {row.is_deactivated && (
                          <Tag color="warning">{t("projectWorkspace.declaration.deactivated")}</Tag>
                        )}
                        {row.tag_origin === "historical" && (
                          <Tag color="default">
                            {t("projectWorkspace.declaration.historicalTag")}
                          </Tag>
                        )}
                        {row.has_conflict && (
                          <Tag color="error">{t("projectWorkspace.declaration.needsChoice")}</Tag>
                        )}
                      </>
                    ),
                  },
                ]}
              />
              <Button
                type="primary"
                onClick={() => void handleConfirm()}
                loading={confirming}
                disabled={changes.filter((c) => selected[c.field_id] === true).length === 0}
              >
                {t("projectWorkspace.declaration.confirmImport")}
              </Button>
              {confirmError !== null && <p role="alert">{confirmError}</p>}
            </>
          )}
          {preview.issues.length > 0 && (
            <div>
              <h4>{t("projectWorkspace.declaration.issuesTitle")}</h4>
              <ul>
                {preview.issues.map((issue, index) => (
                  <IssueItem key={`${issue.kind}-${issue.tag ?? "blank"}-${index}`} issue={issue} />
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
