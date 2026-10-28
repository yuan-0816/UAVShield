import { Alert, Button, Input, Modal } from "antd";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import type { StandardDocument } from "../api/standards";
import { suggestNextVersion } from "../standards";

type LifecycleActionsProps = {
  document: StandardDocument;
  busy: boolean;
  onActivate: () => void;
  onReturnToDraft: () => void;
  onDeactivate: () => void;
  onErrata: () => void;
  onCopy: () => void;
  onDelete: () => void;
};

export function LifecycleActions({
  document,
  busy,
  onActivate,
  onReturnToDraft,
  onDeactivate,
  onErrata,
  onCopy,
  onDelete,
}: LifecycleActionsProps) {
  const { t } = useTranslation();

  return (
    <div className="standard-editor-actions">
      {document.status === "draft" && (
        <Button autoInsertSpace={false} type="primary" disabled={busy} onClick={onActivate}>
          {t("standards.lifecycle.activate")}
        </Button>
      )}
      {document.status === "active" && !document.structure_locked && (
        <Button autoInsertSpace={false} disabled={busy} onClick={onReturnToDraft}>
          {t("standards.lifecycle.returnToDraft")}
        </Button>
      )}
      {document.status === "active" && document.structure_locked && (
        <Button autoInsertSpace={false} disabled={busy} onClick={onDeactivate}>
          {t("standards.lifecycle.deactivate")}
        </Button>
      )}
      {document.status === "inactive" && (
        <Button autoInsertSpace={false} type="primary" disabled={busy} onClick={onActivate}>
          {t("standards.lifecycle.reactivate")}
        </Button>
      )}
      {document.structure_locked && (
        <Button autoInsertSpace={false} disabled={busy} onClick={onErrata}>
          {t("standards.errata.start")}
        </Button>
      )}
      <Button autoInsertSpace={false} disabled={busy} onClick={onCopy}>
        {t("standards.lifecycle.copy")}
      </Button>
      {!document.structure_locked && (
        <Button autoInsertSpace={false} danger disabled={busy} onClick={onDelete}>
          {t("standards.lifecycle.delete")}
        </Button>
      )}
    </div>
  );
}

type CopyStandardModalProps = {
  document: StandardDocument;
  busy: boolean;
  error: string | null;
  onConfirm: (version: string) => void;
  onCancel: () => void;
};

export function CopyStandardModal({
  document,
  busy,
  error,
  onConfirm,
  onCancel,
}: CopyStandardModalProps) {
  const { t } = useTranslation();
  const [version, setVersion] = useState(() => suggestNextVersion(document.version));

  return (
    <Modal
      open
      title={t("standards.lifecycle.copyTitle")}
      okText={t("standards.lifecycle.copyConfirm")}
      cancelText={t("standards.editor.cancel")}
      confirmLoading={busy}
      cancelButtonProps={{ autoInsertSpace: false }}
      okButtonProps={{ autoInsertSpace: false }}
      onOk={() => onConfirm(version.trim())}
      onCancel={onCancel}
    >
      {error && <Alert type="error" showIcon title={error} />}
      <div className="editor-field">
        <label htmlFor="copy-version">{t("standards.lifecycle.newVersion")}</label>
        <Input
          id="copy-version"
          value={version}
          onChange={(event) => setVersion(event.target.value)}
        />
      </div>
    </Modal>
  );
}

type DeleteStandardModalProps = {
  document: StandardDocument;
  busy: boolean;
  error: string | null;
  onConfirm: () => void;
  onCancel: () => void;
};

export function DeleteStandardModal({
  document,
  busy,
  error,
  onConfirm,
  onCancel,
}: DeleteStandardModalProps) {
  const { t } = useTranslation();

  return (
    <Modal
      open
      title={t("standards.lifecycle.deleteTitle")}
      okText={t("standards.editor.confirmDelete")}
      cancelText={t("standards.editor.cancel")}
      confirmLoading={busy}
      cancelButtonProps={{ autoInsertSpace: false }}
      okButtonProps={{ danger: true }}
      onOk={onConfirm}
      onCancel={onCancel}
    >
      {error && <Alert type="error" showIcon title={error} />}
      <p className="standard-editor-delete-warning">{t("standards.lifecycle.deletePrompt")}</p>
      <dl className="standard-editor-delete-summary">
        <dt>{t("standards.editor.name")}</dt>
        <dd>{document.name || t("standards.unnamed")}</dd>
        <dt>{t("standards.editor.standardId")}</dt>
        <dd>{document.standard_id || t("standards.editor.unsetStandardId")}</dd>
        <dt>{t("standards.editor.version")}</dt>
        <dd>{document.version || t("standards.notSet")}</dd>
      </dl>
    </Modal>
  );
}
