import { Button, Checkbox, Input, Radio, Tag } from "antd";
import { useTranslation } from "react-i18next";

import { RocDatePicker } from "../components/RocDatePicker";
import type { StandardChapter, StandardTestItem } from "../api/standards";
import type { InspectionTool } from "../api/tools";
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
  invalid?: boolean;
  disabled?: boolean;
  multiline?: boolean;
  hint?: string | null;
  inputType?: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
};

export type EditorMode = "draft" | "view" | "errata";

export function EditorField({
  id,
  label,
  value,
  error = null,
  invalid = false,
  disabled = false,
  multiline = false,
  hint = null,
  inputType = "text",
  onChange,
  onBlur,
}: EditorFieldProps) {
  const errorId = `${id}-error`;
  const hintId = `${id}-hint`;
  const marked = error !== null || invalid;
  const describedBy = [error ? errorId : null, hint ? hintId : null]
    .filter((entry) => entry !== null)
    .join(" ");
  const shared = {
    id,
    value,
    disabled,
    onChange: (event: { target: { value: string } }) => onChange(event.target.value),
    onBlur,
    status: marked ? ("error" as const) : undefined,
    "aria-invalid": marked ? true : undefined,
    "aria-describedby": describedBy === "" ? undefined : describedBy,
  };
  return (
    <div className="editor-field">
      <label htmlFor={id}>{label}</label>
      {multiline ? (
        <Input.TextArea {...shared} autoSize={{ minRows: 3, maxRows: 8 }} />
      ) : inputType === "date" ? (
        <RocDatePicker
          id={id}
          value={value}
          disabled={disabled}
          ariaInvalid={marked ? true : undefined}
          ariaDescribedBy={describedBy === "" ? undefined : describedBy}
          onChange={onChange}
          onBlur={onBlur}
        />
      ) : (
        <Input {...shared} type={inputType} />
      )}
      {hint && (
        <p className="editor-field-hint" id={hintId}>
          {hint}
        </p>
      )}
      {error && (
        <p className="editor-field-error" id={errorId} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

type ChapterField = "chapter_id" | "name";

type ChapterPanelProps = {
  chapter: StandardChapter;
  index: number;
  chapterCount: number;
  saving: boolean;
  mode: EditorMode;
  modified?: boolean;
  containsChanges?: number;
  testItemsNotice: string | null;
  fieldError: (field: ChapterField) => string | null;
  fieldInvalid: (field: ChapterField) => boolean;
  onChange: (field: ChapterField, value: string) => void;
  onSave?: () => void;
  onMove: (offset: -1 | 1) => void;
  onAddTestItem: () => void;
  onDelete: () => void;
};

export function ChapterPanel({
  chapter,
  index,
  chapterCount,
  saving,
  mode,
  modified = false,
  containsChanges = 0,
  testItemsNotice,
  fieldError,
  fieldInvalid,
  onChange,
  onSave,
  onMove,
  onAddTestItem,
  onDelete,
}: ChapterPanelProps) {
  const { t } = useTranslation();
  const textEditable = mode !== "view";
  const structureEditable = mode === "draft";
  return (
    <>
      <h2 className="standard-editor-heading">
        {t("standards.editor.chapter")}
        {mode === "draft" && (chapter.chapter_id.trim() === "" || chapter.name.trim() === "") && (
          <Tag color="gold">{t("standards.editor.incomplete")}</Tag>
        )}
        {modified && <Tag color="blue">{t("standards.errata.modified")}</Tag>}
        {containsChanges > 0 && (
          <Tag color="blue">
            {t("standards.errata.containsChanges", { count: containsChanges })}
          </Tag>
        )}
      </h2>

      <EditorField
        id="chapter-id"
        label={t("standards.editor.chapterId")}
        value={chapter.chapter_id}
        disabled={!structureEditable}
        error={fieldError("chapter_id")}
        invalid={fieldInvalid("chapter_id")}
        onChange={(value) => onChange("chapter_id", value)}
        onBlur={onSave}
      />
      <EditorField
        id="chapter-name"
        label={t("standards.editor.chapterName")}
        value={chapter.name}
        disabled={!textEditable}
        error={fieldError("name")}
        invalid={fieldInvalid("name")}
        onChange={(value) => onChange("name", value)}
        onBlur={onSave}
      />

      {testItemsNotice && (
        <p className="editor-field-error" role="alert">
          {testItemsNotice}
        </p>
      )}

      {structureEditable && (
        <div className="standard-editor-actions">
          <Button
            autoInsertSpace={false}
            disabled={saving || index === 0}
            onClick={() => onMove(-1)}
          >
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
      )}
    </>
  );
}

type TestItemPanelProps = {
  item: StandardTestItem;
  index: number;
  itemCount: number;
  saving: boolean;
  mode: EditorMode;
  modified?: boolean;
  tools?: InspectionTool[];
  fieldError: (path: string) => string | null;
  fieldInvalid: (path: string) => boolean;
  onChange: (changes: Partial<StandardTestItem>) => void;
  onTargetsChange: (values: (string | number | boolean)[]) => void;
  onToolIdsChange?: (values: (string | number | boolean)[]) => void;
  onLogicChange: (logic: CriteriaLogic) => void;
  onCriterionChange: (index: number, value: string) => void;
  onAddCriterion: () => void;
  onRemoveCriterion: (index: number) => void;
  onMoveCriterion: (index: number, offset: -1 | 1) => void;
  onSave?: () => void;
  onMove: (offset: -1 | 1) => void;
  onDelete: () => void;
};

export function TestItemPanel({
  item,
  index,
  itemCount,
  saving,
  mode,
  modified = false,
  tools = [],
  fieldError,
  fieldInvalid,
  onChange,
  onTargetsChange,
  onToolIdsChange,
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
  const textEditable = mode !== "view";
  const structureEditable = mode === "draft";

  function targetLabel(target: (typeof inspectionTargets)[number]): string {
    return t(`standards.editor.target.${target}`);
  }

  const targetsError = fieldError("targets");
  const criteriaError = fieldError("criteria");
  const linkedToolIds = new Set(item.tool_source_ids ?? []);
  const toolOptions = tools
    .filter((tool) => tool.active || linkedToolIds.has(tool.tool_id))
    .map((tool) => ({
      value: tool.tool_id,
      label: tool.active ? tool.name : t("standards.editor.toolDisabled", { name: tool.name }),
    }));

  return (
    <>
      <h2 className="standard-editor-heading">
        {t("standards.editor.testItem")}
        {mode === "draft" && isIncompleteTestItem(item) && (
          <Tag color="gold">{t("standards.editor.incomplete")}</Tag>
        )}
        {modified && <Tag color="blue">{t("standards.errata.modified")}</Tag>}
      </h2>

      <EditorField
        id="test-item-id"
        label={t("standards.editor.testItemId")}
        value={item.test_item_id}
        disabled={!structureEditable}
        error={fieldError("test_item_id")}
        invalid={fieldInvalid("test_item_id")}
        onChange={(value) => onChange({ test_item_id: value })}
        onBlur={onSave}
      />
      <EditorField
        id="test-item-name"
        label={t("standards.editor.testItemName")}
        value={item.name}
        disabled={!textEditable}
        error={fieldError("name")}
        invalid={fieldInvalid("name")}
        onChange={(value) => onChange({ name: value })}
        onBlur={onSave}
      />

      <div className="editor-field">
        <span className="editor-field-label">{t("standards.editor.targets")}</span>
        <Checkbox.Group
          aria-label={t("standards.editor.targets")}
          disabled={!structureEditable}
          options={inspectionTargets.map((target) => ({
            label: targetLabel(target),
            value: target,
          }))}
          value={item.targets}
          onChange={onTargetsChange}
        />
        {targetsError && (
          <p className="editor-field-error" role="alert">
            {targetsError}
          </p>
        )}
      </div>

      <div className="editor-field">
        <span className="editor-field-label">{t("standards.editor.tools")}</span>
        {toolOptions.length === 0 ? (
          <p className="editor-criteria-empty">{t("standards.editor.toolsEmpty")}</p>
        ) : (
          <Checkbox.Group
            aria-label={t("standards.editor.tools")}
            disabled={!structureEditable || onToolIdsChange === undefined}
            options={toolOptions}
            value={item.tool_source_ids ?? []}
            onChange={(values) => onToolIdsChange?.(values)}
          />
        )}
        <p className="editor-field-hint">{t("standards.editor.toolsHint")}</p>
        {fieldError("tool_source_ids") && (
          <p className="editor-field-error" role="alert">
            {fieldError("tool_source_ids")}
          </p>
        )}
      </div>

      <EditorField
        id="test-item-purpose"
        label={t("standards.editor.purpose")}
        value={item.purpose}
        disabled={!textEditable}
        error={fieldError("purpose")}
        invalid={fieldInvalid("purpose")}
        multiline
        onChange={(value) => onChange({ purpose: value })}
        onBlur={onSave}
      />
      <EditorField
        id="test-item-method"
        label={t("standards.editor.method")}
        value={item.method}
        disabled={!textEditable}
        error={fieldError("method")}
        invalid={fieldInvalid("method")}
        multiline
        onChange={(value) => onChange({ method: value })}
        onBlur={onSave}
      />

      <fieldset className="editor-criteria">
        <legend>{t("standards.editor.criteria")}</legend>
        {item.criteria.length === 0 && (
          <p className="editor-criteria-empty">{t("standards.editor.noCriteria")}</p>
        )}
        {item.criteria.map((criterion, criterionIndex) => {
          const error = fieldError(`criteria.${criterionIndex}`);
          return (
            <div key={criterionIndex} className="editor-criterion">
              <Input
                aria-label={t("standards.editor.criterion", { number: criterionIndex + 1 })}
                value={criterion}
                disabled={!textEditable}
                status={error ? "error" : undefined}
                aria-invalid={
                  error || fieldInvalid(`criteria.${criterionIndex}`) ? true : undefined
                }
                onChange={(event) => onCriterionChange(criterionIndex, event.target.value)}
                onBlur={onSave}
              />
              {structureEditable && (
                <>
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
                </>
              )}
              {error && (
                <p className="editor-field-error" role="alert">
                  {error}
                </p>
              )}
            </div>
          );
        })}
        {criteriaError && (
          <p className="editor-field-error" role="alert">
            {criteriaError}
          </p>
        )}
        {structureEditable && (
          <Button className="editor-criteria-add" disabled={saving} onClick={onAddCriterion}>
            {t("standards.editor.addCriterion")}
          </Button>
        )}
      </fieldset>

      <div className="editor-field">
        <span className="editor-field-label">{t("standards.editor.criteriaLogic")}</span>
        <Radio.Group
          aria-label={t("standards.editor.criteriaLogic")}
          disabled={!structureEditable}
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

      {structureEditable && (
        <div className="standard-editor-actions">
          <Button
            autoInsertSpace={false}
            disabled={saving || index === 0}
            onClick={() => onMove(-1)}
          >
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
      )}
    </>
  );
}
