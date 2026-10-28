import { Button, Checkbox, Input, Radio, Tag } from "antd";
import { useTranslation } from "react-i18next";

import type { StandardChapter, StandardTestItem } from "../api/standards";
import {
  criteriaLogics,
  inspectionTargets,
  isIncompleteTestItem,
  type CriteriaLogic,
} from "../standards";

type EditorFieldProps = {
  id: string;
  label: string;
  value: string;
  error?: string | null;
  multiline?: boolean;
  onChange: (value: string) => void;
  onBlur: () => void;
};

export function EditorField({
  id,
  label,
  value,
  error = null,
  multiline = false,
  onChange,
  onBlur,
}: EditorFieldProps) {
  const errorId = `${id}-error`;
  const shared = {
    id,
    value,
    onChange: (event: { target: { value: string } }) => onChange(event.target.value),
    onBlur,
    status: error ? ("error" as const) : undefined,
    "aria-invalid": error ? true : undefined,
    "aria-describedby": error ? errorId : undefined,
  };
  return (
    <div className="editor-field">
      <label htmlFor={id}>{label}</label>
      {multiline ? (
        <Input.TextArea {...shared} autoSize={{ minRows: 3, maxRows: 8 }} />
      ) : (
        <Input {...shared} />
      )}
      {error && (
        <p className="editor-field-error" id={errorId} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

type ChapterPanelProps = {
  chapter: StandardChapter;
  index: number;
  chapterCount: number;
  saving: boolean;
  error: string | null;
  onChange: (field: "chapter_id" | "name", value: string) => void;
  onSave: () => void;
  onMove: (offset: -1 | 1) => void;
  onAddTestItem: () => void;
  onDelete: () => void;
};

export function ChapterPanel({
  chapter,
  index,
  chapterCount,
  saving,
  error,
  onChange,
  onSave,
  onMove,
  onAddTestItem,
  onDelete,
}: ChapterPanelProps) {
  const { t } = useTranslation();
  return (
    <>
      <h2 className="standard-editor-heading">
        {t("standards.editor.chapter")}
        {chapter.chapter_id.trim() === "" || chapter.name.trim() === "" ? (
          <Tag color="gold">{t("standards.editor.incomplete")}</Tag>
        ) : null}
      </h2>

      <EditorField
        id="chapter-id"
        label={t("standards.editor.chapterId")}
        value={chapter.chapter_id}
        error={error}
        onChange={(value) => onChange("chapter_id", value)}
        onBlur={onSave}
      />
      <EditorField
        id="chapter-name"
        label={t("standards.editor.chapterName")}
        value={chapter.name}
        onChange={(value) => onChange("name", value)}
        onBlur={onSave}
      />

      <div className="standard-editor-actions">
        <Button autoInsertSpace={false} disabled={saving || index === 0} onClick={() => onMove(-1)}>
          {t("standards.editor.moveUp")}
        </Button>
        <Button
          autoInsertSpace={false}
          disabled={saving || index === chapterCount - 1}
          onClick={() => onMove(1)}
        >
          {t("standards.editor.moveDown")}
        </Button>
        <Button disabled={saving} onClick={onAddTestItem}>
          {t("standards.editor.addTestItem")}
        </Button>
        <Button danger disabled={saving} onClick={onDelete}>
          {t("standards.editor.deleteChapter")}
        </Button>
      </div>
    </>
  );
}

type TestItemPanelProps = {
  item: StandardTestItem;
  index: number;
  itemCount: number;
  saving: boolean;
  onChange: (changes: Partial<StandardTestItem>) => void;
  onTargetsChange: (values: (string | number | boolean)[]) => void;
  onLogicChange: (logic: CriteriaLogic) => void;
  onCriterionChange: (index: number, value: string) => void;
  onAddCriterion: () => void;
  onRemoveCriterion: (index: number) => void;
  onMoveCriterion: (index: number, offset: -1 | 1) => void;
  onSave: () => void;
  onMove: (offset: -1 | 1) => void;
  onDelete: () => void;
};

export function TestItemPanel({
  item,
  index,
  itemCount,
  saving,
  onChange,
  onTargetsChange,
  onLogicChange,
  onCriterionChange,
  onAddCriterion,
  onRemoveCriterion,
  onMoveCriterion,
  onSave,
  onMove,
  onDelete,
}: TestItemPanelProps) {
  const { t } = useTranslation();

  function targetLabel(target: (typeof inspectionTargets)[number]): string {
    return t(`standards.editor.target.${target}`);
  }

  return (
    <>
      <h2 className="standard-editor-heading">
        {t("standards.editor.testItem")}
        {isIncompleteTestItem(item) && <Tag color="gold">{t("standards.editor.incomplete")}</Tag>}
      </h2>

      <EditorField
        id="test-item-id"
        label={t("standards.editor.testItemId")}
        value={item.test_item_id}
        onChange={(value) => onChange({ test_item_id: value })}
        onBlur={onSave}
      />
      <EditorField
        id="test-item-name"
        label={t("standards.editor.testItemName")}
        value={item.name}
        onChange={(value) => onChange({ name: value })}
        onBlur={onSave}
      />

      <div className="editor-field">
        <span className="editor-field-label">{t("standards.editor.targets")}</span>
        <Checkbox.Group
          aria-label={t("standards.editor.targets")}
          options={inspectionTargets.map((target) => ({
            label: targetLabel(target),
            value: target,
          }))}
          value={item.targets}
          onChange={onTargetsChange}
        />
      </div>

      <EditorField
        id="test-item-purpose"
        label={t("standards.editor.purpose")}
        value={item.purpose}
        multiline
        onChange={(value) => onChange({ purpose: value })}
        onBlur={onSave}
      />
      <EditorField
        id="test-item-method"
        label={t("standards.editor.method")}
        value={item.method}
        multiline
        onChange={(value) => onChange({ method: value })}
        onBlur={onSave}
      />

      <fieldset className="editor-criteria">
        <legend>{t("standards.editor.criteria")}</legend>
        {item.criteria.length === 0 && (
          <p className="editor-criteria-empty">{t("standards.editor.noCriteria")}</p>
        )}
        {item.criteria.map((criterion, criterionIndex) => (
          <div key={criterionIndex} className="editor-criterion">
            <Input
              aria-label={t("standards.editor.criterion", { number: criterionIndex + 1 })}
              value={criterion}
              onChange={(event) => onCriterionChange(criterionIndex, event.target.value)}
              onBlur={onSave}
            />
            <Button
              autoInsertSpace={false}
              aria-label={t("standards.editor.moveCriterionUpLabel", {
                number: criterionIndex + 1,
              })}
              disabled={saving || criterionIndex === 0}
              onClick={() => onMoveCriterion(criterionIndex, -1)}
            >
              {t("standards.editor.moveUp")}
            </Button>
            <Button
              autoInsertSpace={false}
              aria-label={t("standards.editor.moveCriterionDownLabel", {
                number: criterionIndex + 1,
              })}
              disabled={saving || criterionIndex === item.criteria.length - 1}
              onClick={() => onMoveCriterion(criterionIndex, 1)}
            >
              {t("standards.editor.moveDown")}
            </Button>
            <Button
              aria-label={t("standards.editor.removeCriterionLabel", {
                number: criterionIndex + 1,
              })}
              disabled={saving}
              onClick={() => onRemoveCriterion(criterionIndex)}
            >
              {t("standards.editor.removeCriterion")}
            </Button>
          </div>
        ))}
        <Button className="editor-criteria-add" disabled={saving} onClick={onAddCriterion}>
          {t("standards.editor.addCriterion")}
        </Button>
      </fieldset>

      <div className="editor-field">
        <span className="editor-field-label">{t("standards.editor.criteriaLogic")}</span>
        <Radio.Group
          aria-label={t("standards.editor.criteriaLogic")}
          options={criteriaLogics.map((logic) => ({
            label: t(`standards.editor.logic.${logic}`),
            value: logic,
          }))}
          value={item.criteria_logic}
          onChange={(event) => {
            const logic = criteriaLogics.find((candidate) => candidate === event.target.value);
            if (logic !== undefined) {
              onLogicChange(logic);
            }
          }}
        />
      </div>

      <div className="standard-editor-actions">
        <Button autoInsertSpace={false} disabled={saving || index === 0} onClick={() => onMove(-1)}>
          {t("standards.editor.moveTestItemUp")}
        </Button>
        <Button
          autoInsertSpace={false}
          disabled={saving || index === itemCount - 1}
          onClick={() => onMove(1)}
        >
          {t("standards.editor.moveTestItemDown")}
        </Button>
        <Button danger disabled={saving} onClick={onDelete}>
          {t("standards.editor.deleteTestItem")}
        </Button>
      </div>
    </>
  );
}
