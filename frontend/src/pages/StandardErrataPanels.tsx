import { Alert, Modal } from "antd";
import { useTranslation } from "react-i18next";

import type { StandardDocument } from "../api/standards";
import type { ErrataChange } from "../errata";

type ErrataChangeListProps = {
  changes: ErrataChange[];
};

function ErrataChangeList({ changes }: ErrataChangeListProps) {
  const { t } = useTranslation();

  function label(change: ErrataChange): string {
    switch (change.field) {
      case "release_date":
        return t("standards.editor.releaseDate");
      case "doc_moda_no":
        return t("standards.editor.docModaNo");
      case "doc_motc_no":
        return t("standards.editor.docMotcNo");
      case "purpose":
        return t("standards.editor.purpose");
      case "method":
        return t("standards.editor.method");
      case "criterion":
        return t("standards.editor.criterion", {
          number: (change.criterionIndex ?? 0) + 1,
        });
      case "name":
        return change.itemIndex === null && change.chapterIndex !== null
          ? t("standards.editor.chapterName")
          : t("standards.editor.name");
    }
  }

  return (
    <dl className="errata-change-list">
      {changes.map((change) => (
        <div key={change.path} className="errata-change">
          <dt>{label(change)}</dt>
          <dd>
            <span className="errata-change-old">{change.oldValue}</span>
            <span aria-hidden="true"> → </span>
            <span className="errata-change-new">{change.newValue}</span>
          </dd>
        </div>
      ))}
    </dl>
  );
}

type ConfirmErrataModalProps = {
  document: StandardDocument;
  changes: ErrataChange[];
  saving: boolean;
  error: string | null;
  onConfirm: () => void;
  onCancel: () => void;
};

export function ConfirmErrataModal({
  document,
  changes,
  saving,
  error,
  onConfirm,
  onCancel,
}: ConfirmErrataModalProps) {
  const { t } = useTranslation();
  const standardChanges = changes.filter((change) => change.chapterIndex === null);

  return (
    <Modal
      open
      width={760}
      title={t("standards.errata.confirmTitle")}
      okText={t("standards.errata.save")}
      cancelText={t("standards.errata.backToEdit")}
      confirmLoading={saving}
      cancelButtonProps={{ autoInsertSpace: false, disabled: saving }}
      okButtonProps={{ autoInsertSpace: false }}
      onOk={onConfirm}
      onCancel={onCancel}
    >
      {error && <Alert type="error" showIcon title={error} />}
      <div className="errata-changes">
        {standardChanges.length > 0 && (
          <section>
            <h3>{t("standards.editor.standardInfo")}</h3>
            <ErrataChangeList changes={standardChanges} />
          </section>
        )}

        {document.chapters.map((chapter, chapterIndex) => {
          const chapterChanges = changes.filter((change) => change.chapterIndex === chapterIndex);
          if (chapterChanges.length === 0) {
            return null;
          }
          const chapterNameChanges = chapterChanges.filter((change) => change.itemIndex === null);
          return (
            <section key={chapter.chapter_id}>
              <h3>
                {chapter.chapter_id} {chapter.name}
              </h3>
              {chapterNameChanges.length > 0 && <ErrataChangeList changes={chapterNameChanges} />}
              {chapter.test_items.map((item, itemIndex) => {
                const itemChanges = chapterChanges.filter(
                  (change) => change.itemIndex === itemIndex,
                );
                if (itemChanges.length === 0) {
                  return null;
                }
                return (
                  <div key={item.test_item_id} className="errata-change-item">
                    <h4>
                      {item.test_item_id} {item.name}
                    </h4>
                    <ErrataChangeList changes={itemChanges} />
                  </div>
                );
              })}
            </section>
          );
        })}
      </div>
    </Modal>
  );
}

type DiscardErrataModalProps = {
  onConfirm: () => void;
  onCancel: () => void;
};

export function DiscardErrataModal({ onConfirm, onCancel }: DiscardErrataModalProps) {
  const { t } = useTranslation();

  return (
    <Modal
      open
      title={t("standards.errata.discardTitle")}
      okText={t("standards.errata.discardConfirm")}
      cancelText={t("standards.errata.backToEdit")}
      cancelButtonProps={{ autoInsertSpace: false }}
      okButtonProps={{ autoInsertSpace: false, danger: true }}
      onOk={onConfirm}
      onCancel={onCancel}
    >
      <p>{t("standards.errata.discardPrompt")}</p>
    </Modal>
  );
}
