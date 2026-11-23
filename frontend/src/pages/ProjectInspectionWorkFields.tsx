import { Alert, Button, Input, Spin } from "antd";
import type { TFunction } from "i18next";
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { translateApiError, translateApiIssues } from "../api/messages";
import type {
  InspectionFieldReference,
  InspectionFieldView,
  InspectionFieldsResponse,
} from "../api/inspectionWork";
import { MAX_FIELD_NAME_LENGTH, type FieldValueScope } from "./inspectionFieldTokens";
import { draftInputProps, useNodeTextDraft } from "./inspectionTextDraft";

/** One open dialog inside the panel: create, rename, or confirm a valued delete. */
type PanelMode =
  | { kind: "create"; scope: FieldValueScope }
  | { kind: "rename"; scope: FieldValueScope; fieldId: string; currentName: string }
  | { kind: "deleteValue"; scope: FieldValueScope; fieldId: string; name: string };

export type ProjectInspectionWorkFieldsProps = {
  open: boolean;
  onClose: () => void;
  fields: InspectionFieldsResponse | undefined;
  loading: boolean;
  loadFailed: boolean;
  /** Field definitions cannot change while the work has unsaved content. */
  blocked: boolean;
  commonFieldValues: Record<string, string>;
  scenarioFieldValues: Record<string, Record<string, string>>;
  onValueInput: (scope: FieldValueScope, fieldId: string, value: string) => void;
  onValueCommit: () => void;
  onCreate: (scope: FieldValueScope, name: string) => Promise<void>;
  onRename: (scope: FieldValueScope, fieldId: string, name: string) => Promise<void>;
  onDelete: (scope: FieldValueScope, fieldId: string) => Promise<void>;
};

function referenceLabel(reference: InspectionFieldReference, t: TFunction): string {
  const target = t(`inspectionWork.targets.${reference.work_target}`);
  if (reference.node_kind === "common_step") {
    return t("inspectionWork.fields.refCommonStep", {
      target,
      index: reference.node_index + 1,
    });
  }
  const kind =
    reference.node_kind === "operation"
      ? t("inspectionWork.fields.kindOperation")
      : t("inspectionWork.fields.kindResult");
  return t("inspectionWork.fields.refNode", {
    target,
    scenario: reference.scenario_name || reference.scenario_id || "",
    kind,
    index: reference.node_index + 1,
  });
}

function FieldRow({
  view,
  value,
  blocked,
  onValueInput,
  onValueCommit,
  onRename,
  onDelete,
}: {
  view: InspectionFieldView;
  value: string;
  blocked: boolean;
  onValueInput: (value: string) => void;
  onValueCommit: () => void;
  onRename: () => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation();
  const references = view.references ?? [];
  const referenced = references.length > 0;
  // 欄位值以本地草稿輸入：逐鍵提交會重建整張畫布，組字中的失焦也要等
  // compositionend 才提交（code review 2 第 1 項）。
  const draft = useNodeTextDraft(value, onValueInput, onValueCommit);
  return (
    <li className="inspection-field-panel__row">
      <span className="inspection-field-panel__name">{view.name}</span>
      <Input
        size="small"
        aria-label={t("inspectionWork.fields.valueLabel", { name: view.name })}
        {...draftInputProps(draft)}
      />
      <p className="inspection-field-panel__status">
        {referenced
          ? t("inspectionWork.fields.referenced", { count: references.length })
          : t("inspectionWork.fields.unreferenced")}
      </p>
      {referenced && (
        <ul className="inspection-field-panel__references">
          {references.map((reference, index) => (
            <li key={`${reference.node_id}-${index}`}>{referenceLabel(reference, t)}</li>
          ))}
        </ul>
      )}
      <div className="inspection-field-panel__actions">
        <Button size="small" autoInsertSpace={false} disabled={blocked} onClick={onRename}>
          {t("inspectionWork.fields.rename")}
        </Button>
        <Button
          size="small"
          danger
          autoInsertSpace={false}
          disabled={blocked || referenced}
          onClick={onDelete}
        >
          {t("inspectionWork.fields.delete")}
        </Button>
      </div>
      {referenced && (
        <p className="inspection-field-panel__blocked">
          {t("inspectionWork.fields.deleteBlocked")}
        </p>
      )}
    </li>
  );
}

function PanelDialog({
  title,
  okText,
  cancelText,
  busy,
  error,
  onOk,
  onCancel,
  children,
}: {
  title: string;
  okText: string;
  cancelText: string;
  busy: boolean;
  error: string | null;
  onOk: () => void;
  onCancel: () => void;
  children: ReactNode;
}) {
  return (
    <div className="inspection-field-panel__modal-overlay">
      <div
        className="inspection-field-panel__modal"
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <h4>{title}</h4>
        {children}
        {error !== null && (
          <p className="inspection-field-panel__error" role="alert">
            {error}
          </p>
        )}
        <div className="inspection-field-panel__modal-actions">
          <Button autoInsertSpace={false} disabled={busy} onClick={onOk}>
            {okText}
          </Button>
          <Button autoInsertSpace={false} disabled={busy} onClick={onCancel}>
            {cancelText}
          </Button>
        </div>
      </div>
    </div>
  );
}

export function ProjectInspectionWorkFields({
  open,
  onClose,
  fields,
  loading,
  loadFailed,
  blocked,
  commonFieldValues,
  scenarioFieldValues,
  onValueInput,
  onValueCommit,
  onCreate,
  onRename,
  onDelete,
}: ProjectInspectionWorkFieldsProps) {
  const { t } = useTranslation();
  const [mode, setMode] = useState<PanelMode | null>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [panelError, setPanelError] = useState<string | null>(null);

  if (!open) {
    return null;
  }

  const commonFields = fields?.common_fields ?? [];
  const scenarioFields = fields?.scenario_fields ?? [];

  function openCreate(scope: FieldValueScope): void {
    setMode({ kind: "create", scope });
    setName("");
    setError(null);
  }

  function openRename(scope: FieldValueScope, fieldId: string, currentName: string): void {
    setMode({ kind: "rename", scope, fieldId, currentName });
    setName(currentName);
    setError(null);
  }

  function openDeleteValue(scope: FieldValueScope, fieldId: string, fieldName: string): void {
    setMode({ kind: "deleteValue", scope, fieldId, name: fieldName });
    setError(null);
  }

  async function run(operation: () => Promise<void>): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      await operation();
      setMode(null);
    } catch (caught) {
      const issues = translateApiIssues(t, caught);
      setError(issues.length > 0 ? issues.join("；") : translateApiError(t, caught));
    } finally {
      setBusy(false);
    }
  }

  function submitName(): void {
    if (mode === null || busy) {
      return;
    }
    const trimmed = name.trim();
    if (trimmed === "") {
      setError(t("errors.inspectionWork.fieldNameRequired"));
      return;
    }
    if (trimmed.length > MAX_FIELD_NAME_LENGTH) {
      setError(t("errors.inspectionWork.fieldNameTooLong"));
      return;
    }
    if (mode.kind === "create") {
      void run(() => onCreate(mode.scope, trimmed));
      return;
    }
    if (mode.kind === "rename") {
      void run(() => onRename(mode.scope, mode.fieldId, trimmed));
    }
  }

  function requestDelete(
    scope: FieldValueScope,
    fieldId: string,
    fieldName: string,
    value: string,
  ): void {
    if (value !== "") {
      openDeleteValue(scope, fieldId, fieldName);
      return;
    }
    setPanelError(null);
    void onDelete(scope, fieldId).catch((caught: unknown) => {
      const issues = translateApiIssues(t, caught);
      setPanelError(issues.length > 0 ? issues.join("；") : translateApiError(t, caught));
    });
  }

  function deleteRows(
    scope: FieldValueScope,
    rows: InspectionFieldView[],
    values: Record<string, string>,
  ): ReactNode {
    if (rows.length === 0) {
      return (
        <p className="inspection-field-panel__empty">
          {scope.kind === "common"
            ? t("inspectionWork.fields.emptyCommon")
            : t("inspectionWork.fields.emptyScenario")}
        </p>
      );
    }
    return (
      <ul className="inspection-field-panel__list">
        {rows.map((view) => (
          <FieldRow
            key={view.field_id}
            view={view}
            value={values[view.field_id] ?? ""}
            blocked={blocked}
            onValueInput={(value) => onValueInput(scope, view.field_id, value)}
            onValueCommit={onValueCommit}
            onRename={() => openRename(scope, view.field_id, view.name)}
            onDelete={() =>
              requestDelete(scope, view.field_id, view.name, values[view.field_id] ?? "")
            }
          />
        ))}
      </ul>
    );
  }

  return (
    <div
      className="inspection-field-panel"
      role="dialog"
      aria-modal="true"
      aria-labelledby="inspection-field-panel-title"
    >
      <div className="inspection-field-panel__header">
        <h3 id="inspection-field-panel-title">{t("inspectionWork.fields.panelTitle")}</h3>
        <Button autoInsertSpace={false} onClick={onClose}>
          {t("inspectionWork.fields.close")}
        </Button>
      </div>
      {loadFailed && (
        <Alert type="error" message={t("inspectionWork.fields.loadFailed")} showIcon />
      )}
      {loading && fields === undefined && <Spin />}
      {panelError !== null && (
        <Alert
          type="error"
          message={panelError}
          showIcon
          closable
          onClose={() => setPanelError(null)}
        />
      )}
      <section className="inspection-field-panel__section">
        <div className="inspection-field-panel__section-header">
          <h4>{t("inspectionWork.fields.commonSection")}</h4>
          <Button
            size="small"
            autoInsertSpace={false}
            disabled={blocked}
            onClick={() => openCreate({ kind: "common" })}
          >
            {t("inspectionWork.fields.createCommon")}
          </Button>
        </div>
        {deleteRows({ kind: "common" }, commonFields, commonFieldValues)}
      </section>
      {scenarioFields.map((scenario) => (
        <section className="inspection-field-panel__section" key={scenario.scenario_id}>
          <div className="inspection-field-panel__section-header">
            <h4>
              {t("inspectionWork.fields.scenarioSection", {
                name: scenario.scenario_name || t("inspectionWork.fields.unnamedScenario"),
              })}
            </h4>
            <Button
              size="small"
              autoInsertSpace={false}
              disabled={blocked}
              onClick={() => openCreate({ kind: "scenario", scenarioId: scenario.scenario_id })}
            >
              {t("inspectionWork.fields.createScenario")}
            </Button>
          </div>
          {deleteRows(
            { kind: "scenario", scenarioId: scenario.scenario_id },
            scenario.fields ?? [],
            scenarioFieldValues[scenario.scenario_id] ?? {},
          )}
        </section>
      ))}
      {mode !== null && mode.kind === "create" && (
        <PanelDialog
          title={t("inspectionWork.fields.createTitle")}
          okText={t("inspectionWork.fields.submitCreate")}
          cancelText={t("inspectionWork.fields.cancel")}
          busy={busy}
          error={error}
          onOk={submitName}
          onCancel={() => setMode(null)}
        >
          <label className="inspection-field-panel__name-field">
            <span>{t("inspectionWork.fields.nameLabel")}</span>
            <Input
              value={name}
              placeholder={t("inspectionWork.fields.namePlaceholder")}
              status={error === null ? undefined : "error"}
              onChange={(event) => setName(event.target.value)}
              onPressEnter={submitName}
            />
          </label>
        </PanelDialog>
      )}
      {mode !== null && mode.kind === "rename" && (
        <PanelDialog
          title={t("inspectionWork.fields.renameTitle")}
          okText={t("inspectionWork.fields.submitRename")}
          cancelText={t("inspectionWork.fields.cancel")}
          busy={busy}
          error={error}
          onOk={submitName}
          onCancel={() => setMode(null)}
        >
          <label className="inspection-field-panel__name-field">
            <span>{t("inspectionWork.fields.nameLabel")}</span>
            <Input
              value={name}
              placeholder={t("inspectionWork.fields.namePlaceholder")}
              status={error === null ? undefined : "error"}
              onChange={(event) => setName(event.target.value)}
              onPressEnter={submitName}
            />
          </label>
        </PanelDialog>
      )}
      {mode !== null && mode.kind === "deleteValue" && (
        <PanelDialog
          title={t("inspectionWork.fields.deleteValueTitle")}
          okText={t("inspectionWork.fields.deleteConfirm")}
          cancelText={t("inspectionWork.fields.cancel")}
          busy={busy}
          error={error}
          onOk={() => void run(() => onDelete(mode.scope, mode.fieldId))}
          onCancel={() => setMode(null)}
        >
          <p>{t("inspectionWork.fields.deleteValueMessage", { name: mode.name })}</p>
        </PanelDialog>
      )}
    </div>
  );
}
