import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Input, Spin, Tag } from "antd";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useParams } from "react-router-dom";

import { ApiRequestError } from "../api/client";
import { translateApiError } from "../api/messages";
import {
  fetchStandard,
  updateStandardIdentity,
  type StandardDocument,
  type StandardIdentityUpdate,
} from "../api/standards";
import { WorkspaceShell } from "../components/WorkspaceShell";

type IdentityDraft = StandardIdentityUpdate;
type IdentityField = keyof IdentityDraft;
type SaveState = "unsaved" | "saving" | "saved" | "failed";
type FieldError = { field: IdentityField; message: string };

const saveColors: Record<SaveState, string> = {
  unsaved: "warning",
  saving: "processing",
  saved: "success",
  failed: "error",
};

const identityFields: IdentityField[] = ["name", "standard_id", "version"];

function identityOf(document: StandardDocument): IdentityDraft {
  return {
    name: document.name,
    standard_id: document.standard_id,
    version: document.version,
  };
}

function sameIdentity(left: IdentityDraft, right: IdentityDraft): boolean {
  return identityFields.every((field) => left[field] === right[field]);
}

function isIdentityField(value: string | null): value is IdentityField {
  return value !== null && identityFields.some((field) => field === value);
}

type IdentityFieldProps = {
  id: string;
  label: string;
  value: string;
  error: string | null;
  onChange: (value: string) => void;
  onBlur: () => void;
};

function IdentityField({ id, label, value, error, onChange, onBlur }: IdentityFieldProps) {
  const errorId = `${id}-error`;
  return (
    <div className="identity-field">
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
        <p className="identity-field-error" id={errorId} role="alert">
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

type StandardIdentityEditorProps = {
  standardVersionId: string;
  document: StandardDocument;
};

function StandardIdentityEditor({ standardVersionId, document }: StandardIdentityEditorProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<IdentityDraft>(() => identityOf(document));
  const draftRef = useRef<IdentityDraft>(draft);
  const savedRef = useRef<IdentityDraft>(draft);
  const savingRef = useRef(false);
  const pendingSaveRef = useRef(false);
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [fieldError, setFieldError] = useState<FieldError | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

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

  async function save(): Promise<void> {
    if (savingRef.current) {
      pendingSaveRef.current = true;
      return;
    }
    const values = draftRef.current;
    if (sameIdentity(values, savedRef.current)) {
      setSaveState("saved");
      return;
    }

    savingRef.current = true;
    setSaveState("saving");
    setFieldError(null);
    setSaveError(null);
    try {
      const saved = await updateStandardIdentity(standardVersionId, values);
      const savedIdentity = identityOf(saved);
      savedRef.current = savedIdentity;
      queryClient.setQueryData(["standard", standardVersionId], saved);
      void queryClient.invalidateQueries({ queryKey: ["standards"] });

      if (sameIdentity(draftRef.current, values)) {
        draftRef.current = savedIdentity;
        setDraft(savedIdentity);
        setSaveState("saved");
      } else {
        setSaveState("unsaved");
      }
    } catch (error) {
      setSaveState("failed");
      if (error instanceof ApiRequestError && isIdentityField(error.fieldPath)) {
        setFieldError({
          field: error.fieldPath,
          message: translateApiError(t, error),
        });
      } else {
        setSaveError(translateApiError(t, error));
      }
    } finally {
      savingRef.current = false;
      if (pendingSaveRef.current) {
        pendingSaveRef.current = false;
        void save();
      }
    }
  }

  function updateField(field: IdentityField, value: string): void {
    const next = { ...draftRef.current, [field]: value };
    draftRef.current = next;
    setDraft(next);
    setSaveState((state) => (state === "saving" ? state : "unsaved"));
    if (fieldError?.field === field) {
      setFieldError(null);
    }
  }

  return (
    <StandardWorkspace title={draft.name || t("standards.editor.title")}>
      <div className="standard-editor">
        <nav className="standard-editor-nav" aria-label={t("standards.editor.navLabel")}>
          <span className="standard-editor-nav-item" aria-current="page">
            {t("standards.editor.standardInfo")}
          </span>
        </nav>
        <section className="standard-editor-panel">
          <div className="standard-editor-status">
            <Tag color={saveColors[saveState]}>{t(`standards.save.${saveState}`)}</Tag>
          </div>

          {saveError && <Alert type="error" showIcon message={saveError} />}

          <IdentityField
            id="standard-name"
            label={t("standards.editor.name")}
            value={draft.name}
            error={fieldError?.field === "name" ? fieldError.message : null}
            onChange={(value) => updateField("name", value)}
            onBlur={() => void save()}
          />
          <IdentityField
            id="standard-identifier"
            label={t("standards.editor.standardId")}
            value={draft.standard_id}
            error={fieldError?.field === "standard_id" ? fieldError.message : null}
            onChange={(value) => updateField("standard_id", value)}
            onBlur={() => void save()}
          />
          <IdentityField
            id="standard-version"
            label={t("standards.editor.version")}
            value={draft.version}
            error={fieldError?.field === "version" ? fieldError.message : null}
            onChange={(value) => updateField("version", value)}
            onBlur={() => void save()}
          />
        </section>
      </div>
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
    <StandardIdentityEditor
      key={standard.data.standard_version_id}
      standardVersionId={standardVersionId}
      document={standard.data}
    />
  );
}
