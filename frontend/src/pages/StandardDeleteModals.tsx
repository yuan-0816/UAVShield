import { Modal } from "antd";
import { useTranslation } from "react-i18next";

import type { StandardChapter, StandardTestItem } from "../api/standards";

type DeleteChapterModalProps = {
  chapter: StandardChapter;
  onConfirm: () => void;
  onCancel: () => void;
};

export function DeleteChapterModal({ chapter, onConfirm, onCancel }: DeleteChapterModalProps) {
  const { t } = useTranslation();
  return (
    <Modal
      open
      title={t("standards.editor.deleteChapterTitle")}
      okText={t("standards.editor.confirmDelete")}
      cancelText={t("standards.editor.cancel")}
      cancelButtonProps={{ autoInsertSpace: false }}
      okButtonProps={{ danger: true }}
      onOk={onConfirm}
      onCancel={onCancel}
    >
      <p className="standard-editor-delete-warning">{t("standards.editor.deleteChapterPrompt")}</p>
      <dl className="standard-editor-delete-summary">
        <dt>{t("standards.editor.chapterId")}</dt>
        <dd>{chapter.chapter_id || t("standards.editor.unsetChapterId")}</dd>
        <dt>{t("standards.editor.chapterName")}</dt>
        <dd>{chapter.name || t("standards.editor.unsetChapterName")}</dd>
        <dt>{t("standards.editor.testItems")}</dt>
        <dd>{t("standards.editor.testItemCount", { count: chapter.test_items.length })}</dd>
      </dl>
      {chapter.test_items.length > 0 && (
        <ul className="standard-editor-delete-items">
          {chapter.test_items.map((item, itemIndex) => (
            <li key={itemIndex}>
              {item.test_item_id} {item.name}
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}

type DeleteTestItemModalProps = {
  item: StandardTestItem;
  onConfirm: () => void;
  onCancel: () => void;
};

export function DeleteTestItemModal({ item, onConfirm, onCancel }: DeleteTestItemModalProps) {
  const { t } = useTranslation();
  return (
    <Modal
      open
      title={t("standards.editor.deleteTestItemTitle")}
      okText={t("standards.editor.confirmDelete")}
      cancelText={t("standards.editor.cancel")}
      cancelButtonProps={{ autoInsertSpace: false }}
      okButtonProps={{ danger: true }}
      onOk={onConfirm}
      onCancel={onCancel}
    >
      <p className="standard-editor-delete-warning">{t("standards.editor.deleteTestItemPrompt")}</p>
      <dl className="standard-editor-delete-summary">
        <dt>{t("standards.editor.testItemId")}</dt>
        <dd>{item.test_item_id || t("standards.editor.unsetTestItemId")}</dd>
        <dt>{t("standards.editor.testItemName")}</dt>
        <dd>{item.name || t("standards.editor.unsetTestItemName")}</dd>
        <dt>{t("standards.editor.targets")}</dt>
        <dd>
          {item.targets.length === 0 ? (
            t("standards.editor.noTargets")
          ) : (
            <ul className="standard-editor-delete-items">
              {item.targets.map((target) => (
                <li key={target}>{t(`standards.editor.target.${target}`)}</li>
              ))}
            </ul>
          )}
        </dd>
        <dt>{t("standards.editor.purpose")}</dt>
        <dd>{item.purpose}</dd>
        <dt>{t("standards.editor.method")}</dt>
        <dd>{item.method}</dd>
        <dt>{t("standards.editor.criteria")}</dt>
        <dd>
          {item.criteria.length === 0 ? (
            t("standards.editor.noCriteria")
          ) : (
            <ul className="standard-editor-delete-items">
              {item.criteria.map((criterion, criterionIndex) => (
                <li key={criterionIndex}>{criterion}</li>
              ))}
            </ul>
          )}
        </dd>
        <dt>{t("standards.editor.criteriaLogic")}</dt>
        <dd>{t(`standards.editor.logic.${item.criteria_logic}`)}</dd>
      </dl>
    </Modal>
  );
}
