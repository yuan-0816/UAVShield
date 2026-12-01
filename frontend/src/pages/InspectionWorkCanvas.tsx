import {
  BaseEdge,
  EdgeLabelRenderer,
  Handle,
  MarkerType,
  Panel,
  Position,
  ReactFlow,
  ReactFlowProvider,
  getSmoothStepPath,
  useReactFlow,
} from "@xyflow/react";
import type {
  Connection,
  Edge,
  EdgeChange,
  EdgeProps,
  Node,
  NodeChange,
  NodeProps,
  NodeTypes,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { ArrowDownOutlined, ArrowUpOutlined } from "@ant-design/icons";
import { Button, Dropdown, Input, Modal, Radio, Tooltip } from "antd";
import type { MenuProps } from "antd";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
  type InputHTMLAttributes,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { useTranslation } from "react-i18next";

import { translateApiError, translateApiIssues } from "../api/messages";
import type {
  InspectionFieldDefinition,
  InspectionFigureGroup,
  InspectionHandleSide,
  InspectionResultType,
} from "../api/inspectionWork";
import {
  ADD_COMMON_STEP_ID,
  buildCanvasEdges,
  buildCanvasLayout,
  buildInnerEdges,
  CANVAS_LAYOUT,
  clampScenarioNodeX,
  clampScenarioNodeY,
  figureBlockHeight,
  nodeSize,
  participatingScenarios,
  scenarioColumnShift,
  SYSTEM_FINAL_ID,
  SYSTEM_START_ID,
  type CanvasPoint,
  type CanvasScenario,
  type CanvasSize,
  type WorkStructure,
} from "./inspectionCanvasLayout";
import { computeScenarioPath, type PathState, type ScenarioPath } from "./inspectionActivePath";
import { isScenarioEntryNode } from "./inspectionCanvasDelete";
import {
  panActivationReached,
  panViewport,
  type CanvasPanPoint,
  type CanvasPanViewport,
} from "./inspectionCanvasPan";
import { canConnect, normalizeCandidate, type NormalizedConnection } from "./inspectionConnections";
import {
  insertFieldSegment,
  insertFigureSegment,
  MAX_FIELD_NAME_LENGTH,
  parseFieldText,
  removeFieldSegment,
  serializeFieldSegments,
  type FieldOption,
  type FieldValueScope,
} from "./inspectionFieldTokens";
import { draftInputProps, useNodeTextDraft } from "./inspectionTextDraft";
import {
  figureNumbers,
  collectUnresolvedFigureIds,
  type FigureActions,
  type FigureContext,
  type FigureTarget,
} from "./inspectionFigureNumbers";
import { NodeFigures } from "./InspectionNodeFigures";
import { locateTargets, type FlowProblem, type ProblemLike } from "./inspectionFlowProblems";
import { InspectionCanvasToolbar, type ToolbarScenarioOption } from "./InspectionCanvasToolbar";
import type { AutoLayoutScope } from "./inspectionCanvasAutoLayout";

type StartData = Record<string, never>;
type FinalData = {
  result: InspectionResultType;
  missing: string[];
};

type AddMenuItem = { key: string; label: string };

/** Definitions, values and scopes visible from one node's text editor. */
type FieldRenderContext = {
  definitions: Record<string, string>;
  values: Record<string, string>;
  scopes: Record<string, FieldValueScope>;
  options: FieldOption[];
  allowCreateScenario: boolean;
  scenarioId: string | null;
};

type TextEditData = {
  text: string;
  blocked: boolean;
  /** Text inputs stay typeable through every save phase; only a completed
    work locks them (ticket 28: never disable the control being edited). */
  textBlocked: boolean;
  onEdit: (text: string) => void;
  onCommit: () => void;
  fieldContext: FieldRenderContext;
  /** Live figure context; absent where figure references are not allowed. */
  figureContext?: FigureContext | null;
  onFieldValueInput: (scope: FieldValueScope, fieldId: string, value: string) => void;
  onFieldValueCommit: () => void;
  /** Create one field definition in place and resolve its stable id. */
  onCreateField: (scope: FieldValueScope, name: string) => Promise<string>;
};

type StepData = TextEditData & {
  index: number;
  figureContext: FigureContext;
  figureTarget: FigureTarget;
  figureGroups: InspectionFigureGroup[];
  /** Flow problems drawn on this node while editing (ticket 08). */
  errors: string[];
  onAddNext: () => void;
  onDelete: () => void;
};

type ScenarioData = {
  index: number;
  name: string;
  hasNodes: boolean;
  blocked: boolean;
  /** The rename input stays typeable through every save phase (ticket 28). */
  textBlocked: boolean;
  fieldError: string | null;
  /** Flow problems drawn on this frame while editing (ticket 08). */
  errors: string[];
  /** Position within the participating scenarios (excluded ones are skipped). */
  orderIndex: number;
  orderCount: number;
  onRename: (name: string) => void;
  onCommitRename: () => void;
  onAddFirstStep: () => void;
  onExclude: () => void;
  onDelete: () => void;
  /** One command per click, saved once and undoable (ticket 14). */
  onMoveUp: () => void;
  onMoveDown: () => void;
};

type OperationData = TextEditData & {
  isEntry: boolean;
  figureContext: FigureContext;
  figureTarget: FigureTarget;
  figureGroups: InspectionFigureGroup[];
  pathState: PathState;
  errors: string[];
  menuItems: AddMenuItem[];
  onAdd: (key: string) => void;
  onDelete: () => void;
};

type ResultData = TextEditData & {
  resultType: InspectionResultType | null;
  pathState: PathState;
  errors: string[];
  onDelete: () => void;
};

type DecisionOptionView = { option_id: string; text: string };

type DecisionData = {
  nodeId: string;
  question: string;
  options: DecisionOptionView[];
  answer: string | null;
  pathState: PathState;
  /** Structure errors marked directly on the node while editing. */
  errors: string[];
  blocked: boolean;
  /** Question and option inputs stay typeable through every save phase
    (ticket 28). */
  textBlocked: boolean;
  onEditQuestion: (question: string) => void;
  onEditOption: (optionId: string, text: string) => void;
  onCommit: () => void;
  onAnswer: (optionId: string) => void;
  onAddOption: () => void;
  onDeleteOption: (optionId: string) => void;
  onReorderOption: (fromIndex: number, toIndex: number) => void;
  optionMenuItems: (optionId: string) => AddMenuItem[];
  onAddOptionNode: (optionId: string, key: string) => void;
  onDelete: () => void;
};

type AddEntryData = {
  blocked: boolean;
  onAdd: () => void;
};

type StartFlowNode = Node<StartData, "systemStart">;
type StepFlowNode = Node<StepData, "commonStep">;
type ScenarioFlowNode = Node<ScenarioData, "scenarioFrame">;
type OperationFlowNode = Node<OperationData, "operation">;
type ResultFlowNode = Node<ResultData, "result">;
type DecisionFlowNode = Node<DecisionData, "decision">;
type FinalFlowNode = Node<FinalData, "systemFinal">;
type AddEntryFlowNode = Node<AddEntryData, "addCommonStepEntry">;

type CanvasFlowNode =
  | StartFlowNode
  | StepFlowNode
  | ScenarioFlowNode
  | OperationFlowNode
  | ResultFlowNode
  | DecisionFlowNode
  | FinalFlowNode
  | AddEntryFlowNode;

type ScenarioEdgeData = { onDelete: () => void; hasProblem?: boolean };
type ScenarioFlowEdge = Edge<ScenarioEdgeData, "scenarioFlow">;

/** One locate click on a problem list item; `token` retriggers equal problems. */
export type FlowProblemLocateRequest = {
  problem: ProblemLike;
  token: number;
};

/** Persisted move of one node; multi-select drags submit several at once. */
export type CanvasNodeMove = {
  nodeId: string;
  position: CanvasPoint;
  scenarioId: string | null;
};

const HANDLE_POSITIONS = {
  top: Position.Top,
  bottom: Position.Bottom,
  left: Position.Left,
  right: Position.Right,
} as const;
const HANDLE_SIDES = [
  "top",
  "bottom",
  "left",
  "right",
] as const satisfies readonly InspectionHandleSide[];
const RESULT_ORDER = [
  "pass",
  "fail",
  "not_applicable",
] as const satisfies readonly InspectionResultType[];

/** Text-entry controls keep their own browser shortcuts (US92). */
function isTextEntryElement(element: Element | null): boolean {
  if (!(element instanceof HTMLElement)) {
    return false;
  }
  if (element.isContentEditable || element.tagName === "TEXTAREA") {
    return true;
  }
  if (element.tagName === "INPUT") {
    const type = (element as HTMLInputElement).type;
    return ![
      "button",
      "checkbox",
      "radio",
      "reset",
      "submit",
      "range",
      "color",
      "file",
      "image",
    ].includes(type);
  }
  return false;
}

/** An open dialog owns the keyboard, but Ant Design keeps closed modals
  mounted with a hidden wrap (and a dialog already leaving no longer blocks the
  canvas). Treating those leftovers as open swallowed every later Delete, so
  only a dialog the user can still see counts (ticket 12). */
function hasOpenModal(): boolean {
  for (const wrap of document.querySelectorAll<HTMLElement>(".ant-modal-wrap")) {
    if (window.getComputedStyle(wrap).display === "none") {
      continue;
    }
    if (wrap.querySelector(".ant-modal:not(.ant-zoom-leave)") !== null) {
      return true;
    }
  }
  return false;
}

/** Ctrl is a temporary modifier, not a mode: while it is held an empty canvas
  drag pans the view, and releasing it (or leaving the window) immediately
  restores marquee selection. */
function useCtrlHeld(): boolean {
  const [ctrlHeld, setCtrlHeld] = useState(false);
  useEffect(() => {
    const down = (event: KeyboardEvent): void => {
      if (event.key === "Control") {
        setCtrlHeld(true);
      }
    };
    const up = (event: KeyboardEvent): void => {
      if (event.key === "Control") {
        setCtrlHeld(false);
      }
    };
    const clear = (): void => setCtrlHeld(false);
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", clear);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", clear);
    };
  }, []);
  return ctrlHeld;
}

function PathPendingBadge() {
  const { t } = useTranslation();
  return (
    <span className="inspection-canvas-node__path-state">
      {t("inspectionWork.canvas.pathPendingBadge")}
    </span>
  );
}

/** Flow problems drawn as red dashed border plus readable error text. */
function NodeErrorList({ errors }: { errors: string[] }) {
  if (errors.length === 0) {
    return null;
  }
  return (
    <ul className="inspection-canvas-node__errors">
      {errors.map((error) => (
        <li key={error} role="alert">
          {error}
        </li>
      ))}
    </ul>
  );
}

/** Single-line node text (decision question and options) with the same local
  editing state and composition guards as the node textareas. */
function NodeTextInput({
  value,
  onEdit,
  onCommit,
  ...rest
}: InputHTMLAttributes<HTMLInputElement> & {
  value: string;
  onEdit: (next: string) => void;
  onCommit: () => void;
}) {
  const draft = useNodeTextDraft(value, onEdit, onCommit);
  return (
    <input
      {...rest}
      value={draft.displayed}
      onChange={(event) => draft.change(event.target.value)}
      onBlur={draft.blur}
      onCompositionStart={draft.compositionStart}
      onCompositionEnd={draft.compositionEnd}
    />
  );
}

/** One field token's value box: a local draft plus composition guards, so
  typing here neither rebuilds the canvas nor commits half-finished IME text.
  A token whose field is not part of this context has no scope and keeps
  showing the stored value without accepting edits. */
function FieldTokenValueInput({
  fieldId,
  name,
  scope,
  value,
  blocked,
  onFieldValueInput,
  onFieldValueCommit,
}: {
  fieldId: string;
  name: string;
  scope: FieldValueScope | undefined;
  value: string;
  blocked: boolean;
  onFieldValueInput: (scope: FieldValueScope, fieldId: string, value: string) => void;
  onFieldValueCommit: () => void;
}) {
  const { t } = useTranslation();
  const draft = useNodeTextDraft(
    value,
    (next) => {
      if (scope !== undefined) {
        onFieldValueInput(scope, fieldId, next);
      }
    },
    onFieldValueCommit,
  );
  return (
    <input
      className="inspection-field-token__value nodrag"
      aria-label={t("inspectionWork.fields.valueLabel", { name })}
      value={draft.displayed}
      disabled={blocked}
      onChange={(event) => {
        if (scope !== undefined) {
          draft.change(event.target.value);
        }
      }}
      onBlur={draft.blur}
      onCompositionStart={draft.compositionStart}
      onCompositionEnd={draft.compositionEnd}
    />
  );
}

function NodeTextArea({
  text,
  blocked,
  textBlocked,
  label,
  placeholder,
  onEdit,
  onCommit,
  fieldContext,
  figureContext,
  onFieldValueInput,
  onFieldValueCommit,
  onCreateField,
}: TextEditData & { label: string; placeholder: string }) {
  const { t } = useTranslation();
  const draft = useNodeTextDraft(text, onEdit, onCommit);
  const segments = parseFieldText(draft.displayed);
  const cursorRef = useRef({ segmentIndex: 0, offset: 0 });
  const [createScope, setCreateScope] = useState<FieldValueScope | null>(null);
  const [createName, setCreateName] = useState("");
  const [createError, setCreateError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const textRunIndexes = segments.flatMap((segment, index) =>
    segment.type === "text" ? [index] : [],
  );
  const firstRun = textRunIndexes[0] ?? 0;
  const lastRun = textRunIndexes[textRunIndexes.length - 1] ?? 0;
  const renderedRuns = new Set(
    textRunIndexes.filter((index) => {
      const segment = segments[index];
      if (segment === undefined || segment.type !== "text") {
        return false;
      }
      return index === firstRun || index === lastRun || segment.value !== "";
    }),
  );
  const singleRun = textRunIndexes.length === 1;

  function trackCursor(event: { currentTarget: HTMLTextAreaElement }, segmentIndex: number): void {
    cursorRef.current = {
      segmentIndex,
      offset: event.currentTarget.selectionStart ?? 0,
    };
  }

  function insertField(fieldId: string): void {
    const cursor = cursorRef.current;
    const next = insertFieldSegment(segments, cursor.segmentIndex, cursor.offset, fieldId);
    if (next === segments) {
      return;
    }
    draft.applyExternal(serializeFieldSegments(next));
    cursorRef.current = { segmentIndex: cursor.segmentIndex + 2, offset: 0 };
  }

  function insertFigure(groupId: string): void {
    const cursor = cursorRef.current;
    const next = insertFigureSegment(segments, cursor.segmentIndex, cursor.offset, groupId);
    if (next === segments) {
      return;
    }
    draft.applyExternal(serializeFieldSegments(next));
    cursorRef.current = { segmentIndex: cursor.segmentIndex + 2, offset: 0 };
  }

  function handleMenuKey(key: string): void {
    if (key.startsWith("field:")) {
      insertField(key.slice("field:".length));
      return;
    }
    if (key.startsWith("figure:")) {
      insertFigure(key.slice("figure:".length));
      return;
    }
    setCreateName("");
    setCreateError(null);
    if (key === "create-scenario" && fieldContext.scenarioId !== null) {
      setCreateScope({ kind: "scenario", scenarioId: fieldContext.scenarioId });
      return;
    }
    setCreateScope({ kind: "common" });
  }

  function handleCreateCancel(): void {
    setCreateScope(null);
    setCreateName("");
    setCreateError(null);
  }

  async function handleCreateSubmit(): Promise<void> {
    if (createScope === null || creating) {
      return;
    }
    const name = createName.trim();
    if (name === "") {
      setCreateError(t("errors.inspectionWork.fieldNameRequired"));
      return;
    }
    if (name.length > MAX_FIELD_NAME_LENGTH) {
      setCreateError(t("errors.inspectionWork.fieldNameTooLong"));
      return;
    }
    setCreating(true);
    setCreateError(null);
    try {
      const fieldId = await onCreateField(createScope, name);
      setCreateScope(null);
      setCreateName("");
      insertField(fieldId);
    } catch (error) {
      const issues = translateApiIssues(t, error);
      setCreateError(issues.length > 0 ? issues.join("；") : translateApiError(t, error));
    } finally {
      setCreating(false);
    }
  }

  const figureMenuItems = (figureContext?.options ?? []).map((option) => ({
    key: `figure:${option.group_id}`,
    label: option.label,
  }));
  const fieldMenuItems: NonNullable<MenuProps["items"]> = [
    ...fieldContext.options.map((option) => ({
      key: `field:${option.field_id}`,
      label: option.name,
    })),
    ...(figureMenuItems.length > 0
      ? [
          { type: "divider" as const },
          {
            type: "group" as const,
            label: t("inspectionWork.figures.insertReference"),
            children: figureMenuItems,
          },
        ]
      : []),
    { type: "divider" },
    { key: "create-common", label: t("inspectionWork.fields.createCommon") },
    ...(fieldContext.allowCreateScenario
      ? [{ key: "create-scenario", label: t("inspectionWork.fields.createScenario") }]
      : []),
  ];

  return (
    <div className="inspection-canvas-node__content">
      {segments.map((segment, index) => {
        if (segment.type === "field") {
          const name = fieldContext.definitions[segment.fieldId] ?? segment.fieldId;
          const scope = fieldContext.scopes[segment.fieldId];
          return (
            <span className="inspection-field-token" key={`field-${index}`}>
              <span className="inspection-field-token__name">{name}</span>
              <FieldTokenValueInput
                fieldId={segment.fieldId}
                name={name}
                scope={scope}
                value={fieldContext.values[segment.fieldId] ?? ""}
                blocked={textBlocked}
                onFieldValueInput={onFieldValueInput}
                onFieldValueCommit={onFieldValueCommit}
              />
              <Button
                size="small"
                type="text"
                className="inspection-field-token__remove nodrag"
                disabled={blocked}
                aria-label={t("inspectionWork.fields.removeReference", { name })}
                onClick={() => {
                  const next = removeFieldSegment(segments, index);
                  if (next === segments) {
                    return;
                  }
                  draft.applyExternal(serializeFieldSegments(next));
                }}
              >
                ×
              </Button>
            </span>
          );
        }
        if (segment.type === "figure") {
          const number = figureContext?.numbers[segment.groupId];
          const unresolved = figureContext == null || figureContext.unresolved.has(segment.groupId);
          return (
            <span
              className={`inspection-figure-token${
                unresolved ? " inspection-figure-token--unresolved" : ""
              }`}
              key={`figure-${index}`}
            >
              <span className="inspection-figure-token__label">
                {unresolved
                  ? t("inspectionWork.figures.unresolved")
                  : number !== undefined
                    ? t("inspectionWork.figures.number", { number })
                    : t("inspectionWork.figures.unnumbered")}
              </span>
              <Button
                size="small"
                type="text"
                className="inspection-figure-token__remove nodrag"
                disabled={blocked}
                aria-label={t("inspectionWork.figures.removeReference")}
                onClick={() => {
                  const next = removeFieldSegment(segments, index);
                  if (next === segments) {
                    return;
                  }
                  draft.applyExternal(serializeFieldSegments(next));
                }}
              >
                ×
              </Button>
            </span>
          );
        }
        if (!renderedRuns.has(index)) {
          return null;
        }
        const lines = segment.value.split("\n").length;
        return (
          <textarea
            key={`text-${index}`}
            className="inspection-canvas-node__textarea nodrag"
            value={segment.value}
            rows={singleRun ? 3 : Math.max(1, Math.min(6, lines))}
            aria-label={label}
            placeholder={placeholder}
            disabled={textBlocked}
            onChange={(event) => {
              const next = [...segments];
              next[index] = { type: "text", value: event.target.value };
              draft.change(serializeFieldSegments(next));
            }}
            onCompositionStart={draft.compositionStart}
            onCompositionEnd={draft.compositionEnd}
            onSelect={(event) => {
              // Reading the selection mid-composition is noise at best; the
              // tracked cursor only matters for discrete field inserts.
              if (draft.isComposing()) {
                return;
              }
              trackCursor(event, index);
            }}
            onBlur={(event) => {
              if (!draft.isComposing()) {
                trackCursor(event, index);
              }
              draft.blur();
            }}
          />
        );
      })}
      <Dropdown
        trigger={["click"]}
        disabled={blocked}
        menu={{ items: fieldMenuItems, onClick: ({ key }) => handleMenuKey(key) }}
      >
        <Button
          size="small"
          disabled={blocked}
          className="nodrag"
          aria-label={t("inspectionWork.fields.insert")}
        >
          {t("inspectionWork.fields.insert")}
        </Button>
      </Dropdown>
      <Modal
        open={createScope !== null}
        title={t("inspectionWork.fields.createTitle")}
        okText={t("inspectionWork.fields.submitCreate")}
        cancelText={t("inspectionWork.fields.cancel")}
        confirmLoading={creating}
        okButtonProps={{ autoInsertSpace: false }}
        cancelButtonProps={{ autoInsertSpace: false }}
        onOk={() => void handleCreateSubmit()}
        onCancel={handleCreateCancel}
      >
        <label className="inspection-canvas-field-create">
          <span>{t("inspectionWork.fields.nameLabel")}</span>
          <Input
            value={createName}
            placeholder={t("inspectionWork.fields.namePlaceholder")}
            status={createError === null ? undefined : "error"}
            onChange={(event) => setCreateName(event.target.value)}
            onPressEnter={() => void handleCreateSubmit()}
          />
        </label>
        {createError !== null && (
          <p className="inspection-canvas-field-create__error" role="alert">
            {createError}
          </p>
        )}
      </Modal>
    </div>
  );
}

function InnerHandles({ source, connectable = true }: { source: boolean; connectable?: boolean }) {
  return (
    <>
      {HANDLE_SIDES.map((side) => (
        <Handle
          key={`target-${side}`}
          type="target"
          position={HANDLE_POSITIONS[side]}
          id={side}
          isConnectable={connectable}
        />
      ))}
      {source &&
        HANDLE_SIDES.map((side) => (
          <Handle
            key={`source-${side}`}
            type="source"
            position={HANDLE_POSITIONS[side]}
            id={side}
            isConnectable={connectable}
          />
        ))}
    </>
  );
}

function StartNode() {
  const { t } = useTranslation();
  return (
    <div className="inspection-canvas-node inspection-canvas-node--start">
      <span>{t("inspectionWork.canvas.start")}</span>
      <Handle type="source" position={Position.Right} isConnectable={false} />
    </div>
  );
}

function FinalNode({ data }: NodeProps<FinalFlowNode>) {
  const { t } = useTranslation();
  return (
    <div
      className="inspection-canvas-node inspection-canvas-node--final"
      title={data.missing.length > 0 ? data.missing.join("\n") : undefined}
    >
      <Handle type="target" position={Position.Left} isConnectable={false} />
      <span>{t("inspectionWork.canvas.finalResult")}</span>
      <span className="inspection-canvas-node__final-result">
        {`${t("inspectionWork.judgment.finalResultLabel")}：${t(`inspectionWork.canvas.result.${data.result}`)}`}
      </span>
      <span className="inspection-canvas-node__final-missing">
        {data.missing.length === 0
          ? t("inspectionWork.judgment.noMissing")
          : t("inspectionWork.judgment.missingCount", { count: data.missing.length })}
      </span>
    </div>
  );
}

function CommonStepNode({ data }: NodeProps<StepFlowNode>) {
  const { t } = useTranslation();
  const errorClass = data.errors.length > 0 ? " inspection-canvas-node--error" : "";
  return (
    <div
      className={`inspection-canvas-node inspection-canvas-node--step nodrag nopan${errorClass}`}
    >
      <span className="inspection-canvas-node__label">
        {`${t("inspectionWork.canvas.commonStep")} ${data.index + 1}`}
      </span>
      <NodeTextArea
        text={data.text}
        blocked={data.blocked}
        textBlocked={data.textBlocked}
        label={t("inspectionWork.canvas.operationLabel")}
        placeholder={t("inspectionWork.canvas.operationPlaceholder")}
        onEdit={data.onEdit}
        onCommit={data.onCommit}
        fieldContext={data.fieldContext}
        figureContext={data.figureContext}
        onFieldValueInput={data.onFieldValueInput}
        onFieldValueCommit={data.onFieldValueCommit}
        onCreateField={data.onCreateField}
      />
      <NodeFigures
        target={data.figureTarget}
        groups={data.figureGroups}
        context={data.figureContext}
      />
      <div className="inspection-canvas-node__actions">
        <Button size="small" className="nodrag" disabled={data.blocked} onClick={data.onAddNext}>
          {t("inspectionWork.canvas.addNextCommonStep")}
        </Button>
        <Button
          size="small"
          danger
          className="nodrag"
          disabled={data.blocked}
          onClick={data.onDelete}
        >
          {t("inspectionWork.canvas.deleteCommonStep")}
        </Button>
      </div>
      <NodeErrorList errors={data.errors} />
      <Handle type="target" position={Position.Left} isConnectable={false} />
      <Handle type="source" position={Position.Right} isConnectable={false} />
    </div>
  );
}

function ScenarioFrameNode({ data }: NodeProps<ScenarioFlowNode>) {
  const { t } = useTranslation();
  const errorClass = data.errors.length > 0 ? " inspection-canvas-scenario--error" : "";
  // 情境名稱也走本地草稿：逐鍵更新結構會重建整張畫布，組字中的失焦則要等
  // compositionend 才提交（code review 2 第 1 項）。
  const nameDraft = useNodeTextDraft(data.name, data.onRename, data.onCommitRename);
  return (
    <div className={`inspection-canvas-scenario nopan${errorClass}`}>
      <div className="inspection-canvas-scenario__bar">
        <div className="inspection-canvas-scenario__header nodrag">
          <Input
            size="small"
            {...draftInputProps(nameDraft)}
            placeholder={t("inspectionWork.canvas.scenarioPlaceholder")}
            aria-label={t("inspectionWork.canvas.scenarioNameLabel")}
            disabled={data.textBlocked}
            status={data.fieldError === null ? undefined : "error"}
          />
        </div>
        <div
          className="inspection-canvas-scenario__order"
          role="group"
          aria-label={t("inspectionWork.canvas.scenarioOrderGroup")}
        >
          <Tooltip title={t("inspectionWork.canvas.scenarioMoveUp")} trigger={["hover", "focus"]}>
            <Button
              size="small"
              type="text"
              className="nodrag inspection-canvas-scenario__order-button"
              disabled={data.blocked || data.orderIndex <= 0}
              autoInsertSpace={false}
              aria-label={t("inspectionWork.canvas.scenarioMoveUp")}
              title={t("inspectionWork.canvas.scenarioMoveUp")}
              icon={<ArrowUpOutlined />}
              onClick={data.onMoveUp}
            />
          </Tooltip>
          <Tooltip title={t("inspectionWork.canvas.scenarioMoveDown")} trigger={["hover", "focus"]}>
            <Button
              size="small"
              type="text"
              className="nodrag inspection-canvas-scenario__order-button"
              disabled={data.blocked || data.orderIndex >= data.orderCount - 1}
              autoInsertSpace={false}
              aria-label={t("inspectionWork.canvas.scenarioMoveDown")}
              title={t("inspectionWork.canvas.scenarioMoveDown")}
              icon={<ArrowDownOutlined />}
              onClick={data.onMoveDown}
            />
          </Tooltip>
        </div>
        <Dropdown
          trigger={["click"]}
          disabled={data.blocked}
          menu={{
            items: [
              { key: "exclude", label: t("inspectionWork.canvas.excludeScenario") },
              { key: "delete", label: t("inspectionWork.canvas.deleteScenario") },
            ],
            onClick: ({ key }) => {
              if (key === "exclude") {
                data.onExclude();
              } else if (key === "delete") {
                data.onDelete();
              }
            },
          }}
        >
          <Button
            size="small"
            className="nodrag inspection-canvas-scenario__more"
            disabled={data.blocked}
            autoInsertSpace={false}
            aria-label={t("inspectionWork.canvas.scenarioMoreLabel")}
          >
            {t("inspectionWork.canvas.scenarioMore")}
          </Button>
        </Dropdown>
      </div>
      {data.fieldError !== null && (
        <p className="inspection-canvas-scenario__error" role="alert">
          {data.fieldError}
        </p>
      )}
      <NodeErrorList errors={data.errors} />
      {!data.hasNodes && (
        <div className="inspection-canvas-scenario__body">
          <Button
            className="inspection-canvas-scenario__add"
            disabled={data.blocked}
            onClick={data.onAddFirstStep}
          >
            {t("inspectionWork.canvas.addFirstStep")}
          </Button>
        </div>
      )}
      <Handle type="target" position={Position.Left} isConnectable={false} />
      <Handle type="source" position={Position.Right} isConnectable={false} />
    </div>
  );
}

function OperationNode({ data }: NodeProps<OperationFlowNode>) {
  const { t } = useTranslation();
  const errorClass = data.errors.length > 0 ? " inspection-canvas-node--error" : "";
  return (
    <div className={`inspection-canvas-node inspection-canvas-node--operation${errorClass}`}>
      {data.pathState === "pending" && <PathPendingBadge />}
      <NodeTextArea
        text={data.text}
        blocked={data.blocked}
        textBlocked={data.textBlocked}
        label={t("inspectionWork.canvas.operationLabel")}
        placeholder={t("inspectionWork.canvas.operationPlaceholder")}
        onEdit={data.onEdit}
        onCommit={data.onCommit}
        fieldContext={data.fieldContext}
        figureContext={data.figureContext}
        onFieldValueInput={data.onFieldValueInput}
        onFieldValueCommit={data.onFieldValueCommit}
        onCreateField={data.onCreateField}
      />
      <NodeFigures
        target={data.figureTarget}
        groups={data.figureGroups}
        context={data.figureContext}
      />
      <div className="inspection-canvas-node__actions">
        <Dropdown
          trigger={["click"]}
          disabled={data.blocked}
          menu={{
            items: data.menuItems,
            onClick: ({ key }) => data.onAdd(key),
          }}
        >
          <Button
            size="small"
            className="nodrag"
            disabled={data.blocked}
            aria-label={t("inspectionWork.canvas.addNextLabel")}
          >
            ＋
          </Button>
        </Dropdown>
        {!data.isEntry && (
          <Button
            size="small"
            danger
            className="nodrag"
            disabled={data.blocked}
            onClick={data.onDelete}
          >
            {t("inspectionWork.canvas.deleteNode")}
          </Button>
        )}
      </div>
      <NodeErrorList errors={data.errors} />
      <InnerHandles source />
    </div>
  );
}

function ResultNode({ data }: NodeProps<ResultFlowNode>) {
  const { t } = useTranslation();
  const resultLabel =
    data.resultType === null ? "" : t(`inspectionWork.canvas.result.${data.resultType}`);
  const errorClass = data.errors.length > 0 ? " inspection-canvas-node--error" : "";
  return (
    <div className={`inspection-canvas-node inspection-canvas-node--result${errorClass}`}>
      {data.pathState === "pending" && <PathPendingBadge />}
      <span className="inspection-canvas-node__label">{resultLabel}</span>
      <NodeTextArea
        text={data.text}
        blocked={data.blocked}
        textBlocked={data.textBlocked}
        label={t("inspectionWork.canvas.resultLabel")}
        placeholder={t("inspectionWork.canvas.resultPlaceholder")}
        onEdit={data.onEdit}
        onCommit={data.onCommit}
        fieldContext={data.fieldContext}
        onFieldValueInput={data.onFieldValueInput}
        onFieldValueCommit={data.onFieldValueCommit}
        onCreateField={data.onCreateField}
      />
      <div className="inspection-canvas-node__actions">
        <Button
          size="small"
          danger
          className="nodrag"
          disabled={data.blocked}
          onClick={data.onDelete}
        >
          {t("inspectionWork.canvas.deleteNode")}
        </Button>
      </div>
      <NodeErrorList errors={data.errors} />
      <InnerHandles source={false} />
    </div>
  );
}

function DecisionNode({ data }: NodeProps<DecisionFlowNode>) {
  const { t } = useTranslation();
  const dragFromRef = useRef<number | null>(null);

  const errorClass = data.errors.length > 0 ? " inspection-canvas-node--error" : "";
  return (
    <div className={`inspection-canvas-node inspection-canvas-node--decision${errorClass}`}>
      {data.pathState === "pending" && <PathPendingBadge />}
      <span className="inspection-canvas-node__label">
        {t("inspectionWork.canvas.decisionQuestionLabel")}
      </span>
      <NodeTextInput
        className="inspection-canvas-node__question nodrag"
        value={data.question}
        aria-label={t("inspectionWork.canvas.decisionQuestionLabel")}
        placeholder={t("inspectionWork.canvas.decisionQuestionPlaceholder")}
        disabled={data.textBlocked}
        onEdit={data.onEditQuestion}
        onCommit={data.onCommit}
      />
      <div
        className="inspection-canvas-node__options"
        role="radiogroup"
        aria-label={t("inspectionWork.canvas.answerGroupLabel")}
      >
        {data.options.map((option, index) => (
          <div
            key={option.option_id}
            className="inspection-canvas-option nodrag"
            onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => {
              event.preventDefault();
              const from = dragFromRef.current;
              dragFromRef.current = null;
              if (from !== null && from !== index) {
                data.onReorderOption(from, index);
              }
            }}
          >
            <Radio
              checked={data.answer === option.option_id}
              aria-label={t("inspectionWork.canvas.optionAnswerLabel", {
                label:
                  option.text.trim() === ""
                    ? t("inspectionWork.canvas.optionLabel", { index: index + 1 })
                    : option.text,
              })}
              onChange={() => data.onAnswer(option.option_id)}
            />
            <span
              className="inspection-canvas-option__grip"
              draggable
              aria-hidden="true"
              title={t("inspectionWork.canvas.optionDragHandle")}
              onDragStart={(event) => {
                dragFromRef.current = index;
                event.dataTransfer.effectAllowed = "move";
                event.dataTransfer.setData("text/plain", String(index));
              }}
              onDragEnd={() => {
                dragFromRef.current = null;
              }}
            />
            <NodeTextInput
              className="inspection-canvas-option__text nodrag"
              value={option.text}
              aria-label={t("inspectionWork.canvas.optionLabel", { index: index + 1 })}
              placeholder={t("inspectionWork.canvas.optionPlaceholder")}
              disabled={data.textBlocked}
              onEdit={(next) => data.onEditOption(option.option_id, next)}
              onCommit={data.onCommit}
            />
            <Dropdown
              trigger={["click"]}
              disabled={data.blocked}
              menu={{
                items: data.optionMenuItems(option.option_id),
                onClick: ({ key }) => data.onAddOptionNode(option.option_id, key),
              }}
            >
              <Button
                size="small"
                className="nodrag"
                disabled={data.blocked}
                aria-label={t("inspectionWork.canvas.addNextLabel")}
              >
                ＋
              </Button>
            </Dropdown>
            <Button
              size="small"
              danger
              className="nodrag"
              disabled={data.blocked}
              onClick={() => data.onDeleteOption(option.option_id)}
            >
              {t("inspectionWork.canvas.deleteOption")}
            </Button>
            <Handle
              type="source"
              id={`option:${option.option_id}`}
              position={Position.Right}
              isConnectable={!data.blocked}
            />
          </div>
        ))}
      </div>
      <div className="inspection-canvas-node__actions">
        <Button size="small" className="nodrag" disabled={data.blocked} onClick={data.onAddOption}>
          {t("inspectionWork.canvas.addOption")}
        </Button>
        <Button
          size="small"
          danger
          className="nodrag"
          disabled={data.blocked}
          onClick={data.onDelete}
        >
          {t("inspectionWork.canvas.deleteNode")}
        </Button>
      </div>
      <NodeErrorList errors={data.errors} />
      <InnerHandles source={false} />
    </div>
  );
}

function AddCommonStepEntryNode({ data }: NodeProps<AddEntryFlowNode>) {
  const { t } = useTranslation();
  return (
    <div className="inspection-canvas-add-entry nodrag nopan">
      <Button block disabled={data.blocked} onClick={data.onAdd}>
        {t("inspectionWork.canvas.addFirstCommonStep")}
      </Button>
    </div>
  );
}

function ScenarioEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  selected,
  markerEnd,
  data,
}: EdgeProps<ScenarioFlowEdge>) {
  const { t } = useTranslation();
  const [path, labelX, labelY] = getSmoothStepPath({
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
    borderRadius: 12,
  });
  return (
    <>
      <BaseEdge id={id} path={path} markerEnd={markerEnd} />
      {data?.hasProblem === true && (
        <EdgeLabelRenderer>
          <div
            className="inspection-canvas-edge-problem nodrag nopan"
            style={{
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY - 16}px)`,
            }}
          >
            {t("inspectionWork.flow.edgeBadge")}
          </div>
        </EdgeLabelRenderer>
      )}
      {selected === true && data !== undefined && (
        <EdgeLabelRenderer>
          <div
            className="inspection-canvas-edge-label nodrag nopan"
            style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)` }}
          >
            <Button size="small" danger onClick={data.onDelete}>
              {t("inspectionWork.canvas.deleteConnection")}
            </Button>
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}

const nodeTypes: NodeTypes = {
  systemStart: StartNode,
  commonStep: CommonStepNode,
  scenarioFrame: ScenarioFrameNode,
  operation: OperationNode,
  decision: DecisionNode,
  result: ResultNode,
  systemFinal: FinalNode,
  addCommonStepEntry: AddCommonStepEntryNode,
};

const edgeTypes = {
  scenarioFlow: ScenarioEdge,
};

/** One Delete action over a multi-selection (ticket 17). */
export type CanvasDeleteSelection = {
  /** Deletable node and connection ids, applied as one page command. */
  ids: string[];
  /** Selected system entries that cannot be deleted and were skipped. */
  skipped: number;
};

export type InspectionWorkCanvasProps = {
  structure: WorkStructure;
  /** Live working result and missing items drawn on the final node (ticket 20). */
  judgment: { result: InspectionResultType; missing: string[] };
  /** Validation issues keyed by backend field path, e.g. scenarios.0.name. */
  fieldErrors: Record<string, string>;
  commandsBlocked: boolean;
  focusScenarioId: string | null;
  /** Live flow problems of the current structure (ticket 08). */
  flowProblems: FlowProblem[];
  flowProblemsExpanded: boolean;
  onToggleFlowProblems: () => void;
  locateRequest: FlowProblemLocateRequest | null;
  /** Test-item common field definitions in creation order. */
  commonFields: InspectionFieldDefinition[];
  /** Local (possibly unsaved) common field values of this work. */
  commonFieldValues: Record<string, string>;
  /** Figure group actions owned by the work editor (ticket 17). */
  figureActions: FigureActions;
  onFieldValueInput: (scope: FieldValueScope, fieldId: string, value: string) => void;
  onFieldValueCommit: () => void;
  onCreateField: (scope: FieldValueScope, name: string) => Promise<string>;
  onAddScenario: () => void;
  onRenameScenario: (scenarioId: string, name: string) => void;
  onCommitScenarioRename: () => void;
  onExcludeScenario: (scenarioId: string) => void;
  onRestoreScenario: (scenarioId: string) => void;
  onDeleteScenario: (scenarioId: string) => void;
  onReorderScenarios: (scenarioIds: string[]) => void;
  onAddCommonStep: () => void;
  onDeleteCommonStep: (nodeId: string) => void;
  onAddFirstStep: (scenarioId: string) => void;
  onEditText: (nodeId: string, text: string) => void;
  onCommitText: () => void;
  onAddNode: (
    scenarioId: string,
    sourceNodeId: string,
    kind: "operation" | "decision" | "result",
    resultType: InspectionResultType | null,
    sourceOptionId: string | null,
  ) => void;
  onEditQuestion: (nodeId: string, question: string) => void;
  onEditOption: (nodeId: string, optionId: string, text: string) => void;
  onAddOption: (scenarioId: string, nodeId: string) => void;
  onDeleteOption: (scenarioId: string, nodeId: string, optionId: string) => void;
  onReorderOption: (scenarioId: string, nodeId: string, fromIndex: number, toIndex: number) => void;
  onAnswer: (scenarioId: string, nodeId: string, optionId: string) => void;
  onDeleteNode: (scenarioId: string, nodeId: string) => void;
  onConnect: (scenarioId: string, candidate: NormalizedConnection) => void;
  onReconnect: (scenarioId: string, connectionId: string, candidate: NormalizedConnection) => void;
  onDeleteConnection: (scenarioId: string, connectionId: string) => void;
  /** Delete key over a real multi-selection; one page command for every item. */
  onDeleteSelection: (selection: CanvasDeleteSelection) => void;
  /** A Delete attempt on a scenario entry node; the page shows the header hint. */
  onEntryDeleteBlocked: () => void;
  onMoveNodes: (moves: CanvasNodeMove[]) => void;
  /** Session undo/redo of canvas commands; history lives in the page (ticket 09). */
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  /** One auto-layout run: the parent applies positions once and records once. */
  onAutoLayout: (scope: AutoLayoutScope, nodeSizes: Record<string, CanvasSize>) => void;
  /** Rightmost primary button; the completion command gates it (ticket 22). */
  onCompleteInspection: () => void;
  /** A failed save, an invalid draft or a busy request blocks completion. */
  completionBlocked: boolean;
  /** A completed work offers reopening instead of completing again. */
  locked: boolean;
  onReopenInspection: () => void;
};

export function InspectionWorkCanvas(props: InspectionWorkCanvasProps) {
  return (
    <ReactFlowProvider>
      <CanvasFlow {...props} />
    </ReactFlowProvider>
  );
}

function scenarioOfNode(structure: WorkStructure, nodeId: string) {
  return structure.scenarios.find((scenario) =>
    scenario.nodes.some((node) => node.node_id === nodeId),
  );
}

function CanvasFlow({
  structure,
  judgment,
  fieldErrors,
  commandsBlocked,
  focusScenarioId,
  flowProblems,
  flowProblemsExpanded,
  onToggleFlowProblems,
  locateRequest,
  commonFields,
  commonFieldValues,
  figureActions,
  onFieldValueInput,
  onFieldValueCommit,
  onCreateField,
  onAddScenario,
  onRenameScenario,
  onCommitScenarioRename,
  onExcludeScenario,
  onRestoreScenario,
  onDeleteScenario,
  onReorderScenarios,
  onAddCommonStep,
  onDeleteCommonStep,
  onAddFirstStep,
  onEditText,
  onCommitText,
  onAddNode,
  onEditQuestion,
  onEditOption,
  onAddOption,
  onDeleteOption,
  onReorderOption,
  onAnswer,
  onDeleteNode,
  onConnect,
  onReconnect,
  onDeleteConnection,
  onDeleteSelection,
  onEntryDeleteBlocked,
  onMoveNodes,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onAutoLayout,
  onCompleteInspection,
  completionBlocked,
  locked,
  onReopenInspection,
}: InspectionWorkCanvasProps) {
  const { t } = useTranslation();
  const flow = useReactFlow();
  const [dragPositions, setDragPositions] = useState<Record<string, CanvasPoint>>({});
  // React Flow reports real node sizes through dimension changes; frames are
  // sized from these instead of the estimated constants (ticket 27).
  const [measuredSizes, setMeasuredSizes] = useState<Record<string, CanvasSize>>({});
  // Session-only column origin shift: while a node is dragged the live pointer
  // position drives it, and after the drop the final shift is kept so the frame
  // does not snap back to its old left edge (ticket 08). The frame top never
  // moves, so there is no vertical component (ticket 20).
  const [columnShift, setColumnShift] = useState<{ left: number }>({ left: 0 });
  const layout = buildCanvasLayout(structure, {
    nodeSizes: measuredSizes,
    dragPositions,
    columnShift,
  });
  // Adding, deleting or reordering scenarios/nodes invalidates a kept shift;
  // moving existing nodes only changes positions, so the shift survives a save.
  const structureSignature = [
    ...structure.common_steps.map((step) => `c:${step.node_id}`),
    ...structure.scenarios.map(
      (scenario) =>
        `s:${scenario.scenario_id}:${scenario.nodes.map((node) => node.node_id).join(",")}`,
    ),
  ].join("|");
  useEffect(() => {
    setColumnShift({ left: 0 });
  }, [structureSignature]);
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(new Set());
  // Delete commands remove the element without a selection-change event, so a
  // stale id would make the next single selection look like a multi-selection.
  // Prune ids that disappeared from the structure, but keep the UI-owned
  // add-entry node: it is selectable and not deletable, so dropping it would
  // turn a real multi-selection into a single deletable node (ticket 12).
  const presentIds = useMemo(() => {
    const present = new Set<string>();
    if (structure.common_steps.length === 0) {
      present.add(ADD_COMMON_STEP_ID);
    }
    for (const step of structure.common_steps) {
      present.add(step.node_id);
    }
    for (const scenario of structure.scenarios) {
      for (const node of scenario.nodes) {
        present.add(node.node_id);
      }
      for (const connection of scenario.connections) {
        present.add(connection.connection_id);
      }
    }
    return present;
  }, [structure]);
  useEffect(() => {
    setSelectedIds((previous) => {
      let changed = false;
      const next = new Set<string>();
      for (const id of previous) {
        if (presentIds.has(id)) {
          next.add(id);
        } else {
          changed = true;
        }
      }
      return changed ? next : previous;
    });
  }, [presentIds]);
  const [reconnectId, setReconnectId] = useState<string | null>(null);
  const [removedOpen, setRemovedOpen] = useState(false);
  // Session view state: never persisted, reset on every mount (ticket 09).
  const [currentScenarioId, setCurrentScenarioId] = useState<string | null>(null);
  // Ctrl temporarily turns any canvas drag into panning; there is no stored
  // select/pan tool mode any more (ticket 07).
  const ctrlHeld = useCtrlHeld();
  const [ctrlPanning, setCtrlPanning] = useState(false);
  const panSession = useRef<{
    startPointer: CanvasPanPoint;
    viewport: CanvasPanViewport;
    active: boolean;
  } | null>(null);
  const panListeners = useRef<{
    move: (event: PointerEvent) => void;
    end: (event: PointerEvent) => void;
  } | null>(null);
  const suppressCanvasClick = useRef(false);
  const endCtrlPanRef = useRef<() => void>(() => {});

  function clearNativeTextSelection(): void {
    const selection = window.getSelection();
    if (selection !== null && !selection.isCollapsed) {
      selection.removeAllRanges();
    }
    const active = document.activeElement;
    if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) {
      if (active.selectionStart !== null && active.selectionStart !== active.selectionEnd) {
        active.setSelectionRange(active.selectionStart, active.selectionStart);
      }
    }
  }

  function applyCtrlPan(event: PointerEvent): void {
    const session = panSession.current;
    if (session === null) {
      return;
    }
    const currentPointer = { x: event.clientX, y: event.clientY };
    if (!session.active) {
      if (!panActivationReached(session.startPointer, currentPointer)) {
        return;
      }
      session.active = true;
      setCtrlPanning(true);
    }
    event.preventDefault();
    clearNativeTextSelection();
    flow.setViewport(panViewport(session.viewport, session.startPointer, currentPointer));
  }

  function endCtrlPan(): void {
    const session = panSession.current;
    if (session === null) {
      return;
    }
    panSession.current = null;
    const listeners = panListeners.current;
    panListeners.current = null;
    if (listeners !== null) {
      window.removeEventListener("pointermove", listeners.move);
      window.removeEventListener("pointerup", listeners.end);
      window.removeEventListener("pointercancel", listeners.end);
    }
    if (session.active) {
      clearNativeTextSelection();
      // A pan is not a click: keep the selection the user had before Ctrl+drag.
      suppressCanvasClick.current = true;
    }
    setCtrlPanning(false);
  }

  function handleCtrlPanEnd(event: PointerEvent): void {
    applyCtrlPan(event);
    endCtrlPan();
  }

  function handleCanvasPointerDownCapture(event: ReactPointerEvent<HTMLDivElement>): void {
    suppressCanvasClick.current = false;
    if (!ctrlHeld || event.button !== 0 || panSession.current !== null) {
      return;
    }
    const listeners = { move: applyCtrlPan, end: handleCtrlPanEnd };
    panListeners.current = listeners;
    panSession.current = {
      startPointer: { x: event.clientX, y: event.clientY },
      viewport: flow.getViewport(),
      active: false,
    };
    window.addEventListener("pointermove", listeners.move, { passive: false });
    window.addEventListener("pointerup", listeners.end);
    window.addEventListener("pointercancel", listeners.end);
  }

  function handleCanvasDragStartCapture(event: ReactDragEvent<HTMLDivElement>): void {
    if (!ctrlHeld) {
      return;
    }
    // Ctrl+drag pans even across images and selected text; native drag must not win.
    event.preventDefault();
    event.stopPropagation();
  }

  function handleCanvasClickCapture(event: ReactMouseEvent<HTMLDivElement>): void {
    if (!suppressCanvasClick.current) {
      return;
    }
    suppressCanvasClick.current = false;
    event.preventDefault();
    event.stopPropagation();
  }

  endCtrlPanRef.current = endCtrlPan;

  useEffect(() => {
    if (!ctrlHeld) {
      endCtrlPanRef.current();
    }
  }, [ctrlHeld]);

  useEffect(() => {
    return () => {
      const listeners = panListeners.current;
      if (listeners !== null) {
        window.removeEventListener("pointermove", listeners.move);
        window.removeEventListener("pointerup", listeners.end);
        window.removeEventListener("pointercancel", listeners.end);
        panListeners.current = null;
      }
      panSession.current = null;
    };
  }, []);

  const pathByScenario = new Map(
    structure.scenarios.map((scenario) => [scenario.scenario_id, computeScenarioPath(scenario)]),
  );
  const emptyPath: ScenarioPath = { nodes: {}, edges: {} };
  const pathOf = (scenarioId: string): ScenarioPath => pathByScenario.get(scenarioId) ?? emptyPath;

  const figureNumbersMap = figureNumbers(structure);

  function figureOptionLabel(groupId: string): string {
    const number = figureNumbersMap[groupId];
    if (number !== undefined) {
      return t("inspectionWork.figures.number", { number });
    }
    for (let index = 0; index < structure.common_steps.length; index += 1) {
      const groups = structure.common_steps[index]?.figure_groups ?? [];
      if (groups.some((entry) => entry.group_id === groupId)) {
        return t("inspectionWork.figures.unnumberedStep", {
          index: index + 1,
          group: groups.findIndex((entry) => entry.group_id === groupId) + 1,
        });
      }
    }
    for (const scenario of structure.scenarios) {
      for (const node of scenario.nodes) {
        const groups = node.figure_groups ?? [];
        if (groups.some((entry) => entry.group_id === groupId)) {
          return t("inspectionWork.figures.unnumberedScenario", {
            scenario: scenario.name || scenario.scenario_id,
            group: groups.findIndex((entry) => entry.group_id === groupId) + 1,
          });
        }
      }
    }
    return t("inspectionWork.figures.unnumbered");
  }

  function figureOptions(): FigureContext["options"] {
    const options: FigureContext["options"] = [];
    for (const step of structure.common_steps) {
      for (const group of step.figure_groups ?? []) {
        options.push({
          group_id: group.group_id,
          label: figureOptionLabel(group.group_id),
          target: { scenarioId: null, nodeId: step.node_id },
        });
      }
    }
    for (const scenario of structure.scenarios) {
      for (const node of scenario.nodes) {
        for (const group of node.figure_groups ?? []) {
          options.push({
            group_id: group.group_id,
            label: figureOptionLabel(group.group_id),
            target: { scenarioId: scenario.scenario_id, nodeId: node.node_id },
          });
        }
      }
    }
    return options;
  }

  const figureContext: FigureContext = {
    ...figureActions,
    numbers: figureNumbersMap,
    options: figureOptions(),
    unresolved: collectUnresolvedFigureIds(structure),
  };

  /** Flow problem messages keyed by the canvas element they mark (ticket 08). */
  const nodeProblems = new Map<string, string[]>();
  const scenarioProblems = new Map<string, string[]>();
  const problemEdgeIds = new Set<string>();
  for (const flowProblem of flowProblems) {
    const message = t(flowProblem.message_key, flowProblem.params ?? {});
    for (const elementId of flowProblem.element_ids ?? []) {
      if (flowProblem.element_kind === "connection") {
        problemEdgeIds.add(elementId);
      } else {
        const target = flowProblem.element_kind === "scenario" ? scenarioProblems : nodeProblems;
        target.set(elementId, [...(target.get(elementId) ?? []), message]);
      }
    }
  }

  const flowRef = useRef(flow);
  const structureRef = useRef(structure);
  useEffect(() => {
    flowRef.current = flow;
  }, [flow]);
  useEffect(() => {
    structureRef.current = structure;
  }, [structure]);

  useEffect(() => {
    if (focusScenarioId === null) {
      return;
    }
    void flowRef.current.fitView({ nodes: [{ id: focusScenarioId }], padding: 0.4, duration: 200 });
  }, [focusScenarioId]);

  /** Scenario quick-locate: moves the viewport and sets the current scenario. */
  function locateScenario(scenarioId: string): void {
    setCurrentScenarioId(scenarioId);
    void flow.fitView({ nodes: [{ id: scenarioId }], padding: 0.4, duration: 200 });
  }

  /** Ctrl+A selects every selectable node of the current canvas. */
  function selectAllNodes(): void {
    const ids = new Set<string>();
    for (const step of structure.common_steps) {
      ids.add(step.node_id);
    }
    for (const scenario of structure.scenarios) {
      if (scenario.excluded) {
        continue;
      }
      for (const node of scenario.nodes) {
        ids.add(node.node_id);
      }
    }
    setSelectedIds(ids);
  }

  /** Delete key: one selected item keeps its existing single-delete command. */
  function deleteSingleSelection(): void {
    if (commandsBlocked || selectedIds.size !== 1) {
      return;
    }
    const [id] = [...selectedIds];
    if (id === undefined || !presentIds.has(id)) {
      return;
    }
    if (structure.common_steps.some((step) => step.node_id === id)) {
      onDeleteCommonStep(id);
      return;
    }
    // The first step of a scenario is its entry (ticket 18). Blocking here keeps
    // the attempt in the frontend: no delete request, no generic save error.
    if (isScenarioEntryNode(structure, id)) {
      onEntryDeleteBlocked();
      return;
    }
    const scenario = scenarioOfNode(structure, id);
    if (scenario !== undefined) {
      onDeleteNode(scenario.scenario_id, id);
      return;
    }
    const edgeScenario = structure.scenarios.find(
      (entry) => !entry.excluded && entry.connections.some((link) => link.connection_id === id),
    );
    if (edgeScenario !== undefined) {
      onDeleteConnection(edgeScenario.scenario_id, id);
    }
  }

  /** Delete key over a multi-selection: one command for every deletable item.

    System-owned entries are not deletable and are skipped without blocking the
    rest. The page records the whole selection as one history entry and one save
    (ticket 17); the selection always clears after the action.
  */
  function deleteSelection(): void {
    if (commandsBlocked || selectedIds.size === 0) {
      return;
    }
    if (selectedIds.size === 1) {
      deleteSingleSelection();
      return;
    }
    const ids: string[] = [];
    let skipped = 0;
    for (const id of selectedIds) {
      if (id === SYSTEM_START_ID || id === ADD_COMMON_STEP_ID) {
        skipped += 1;
        continue;
      }
      if (!presentIds.has(id)) {
        continue;
      }
      if (structure.common_steps.some((step) => step.node_id === id)) {
        ids.push(id);
        continue;
      }
      const nodeScenario = scenarioOfNode(structure, id);
      if (nodeScenario !== undefined && !nodeScenario.excluded) {
        // Scenario entries are as undeletable as the system entries (ticket 18).
        if (nodeScenario.nodes[0]?.node_id === id) {
          skipped += 1;
          continue;
        }
        ids.push(id);
        continue;
      }
      const edgeScenario = structure.scenarios.find(
        (entry) => !entry.excluded && entry.connections.some((link) => link.connection_id === id),
      );
      if (edgeScenario !== undefined) {
        ids.push(id);
      }
    }
    setSelectedIds(new Set());
    onDeleteSelection({ ids, skipped });
  }

  /** Latest handlers for the document-scoped canvas keyboard listener. */
  const keyboardRef = useRef({
    undo: onUndo,
    redo: onRedo,
    deleteSelection,
    selectAll: selectAllNodes,
  });
  useEffect(() => {
    keyboardRef.current = {
      undo: onUndo,
      redo: onRedo,
      deleteSelection,
      selectAll: selectAllNodes,
    };
  });

  // Keyboard rules (US90-92): while a text field has focus every canvas
  // shortcut stays inert so text editing keeps its browser commands. The
  // Delete key also stays out of the way while a confirmation dialog is open.
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent): void {
      if (event.defaultPrevented || event.altKey) {
        return;
      }
      const active = document.activeElement;
      if (isTextEntryElement(active)) {
        return;
      }
      const keys = keyboardRef.current;
      const key = event.key.toLowerCase();
      if (event.ctrlKey || event.metaKey) {
        if (key === "z") {
          event.preventDefault();
          if (event.shiftKey) {
            keys.redo();
          } else {
            keys.undo();
          }
          return;
        }
        if (key === "y") {
          event.preventDefault();
          keys.redo();
          return;
        }
        if (key === "a") {
          event.preventDefault();
          keys.selectAll();
          return;
        }
        return;
      }
      if (key === "escape") {
        setSelectedIds(new Set());
        return;
      }
      if (key === "delete") {
        if (hasOpenModal()) {
          return;
        }
        event.preventDefault();
        keys.deleteSelection();
      }
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, []);

  /** One locate click: pan and zoom to the problem's elements, then select them. */
  useEffect(() => {
    if (locateRequest === null) {
      return;
    }
    const targets = locateTargets(structureRef.current, locateRequest.problem);
    if (targets.nodes.length === 0 && targets.edges.length === 0) {
      return;
    }
    setSelectedIds(new Set(targets.edges.length > 0 ? targets.edges : targets.nodes));
    void flowRef.current.fitView({
      nodes: targets.nodes.map((id) => ({ id })),
      padding: 0.4,
      duration: 200,
    });
  }, [locateRequest]);

  function applySelection(changes: readonly unknown[]): void {
    const selection: { id: string; selected: boolean }[] = [];
    for (const change of changes) {
      if (typeof change !== "object" || change === null) {
        continue;
      }
      const candidate = change as { id?: unknown; selected?: unknown };
      if (typeof candidate.id === "string" && typeof candidate.selected === "boolean") {
        selection.push({ id: candidate.id, selected: candidate.selected });
      }
    }
    if (selection.length === 0) {
      return;
    }
    setSelectedIds((previous) => {
      const next = new Set(previous);
      for (const change of selection) {
        if (change.selected) {
          next.add(change.id);
        } else {
          next.delete(change.id);
        }
      }
      return next;
    });
  }

  function handleNodesChange(changes: NodeChange<CanvasFlowNode>[]): void {
    // Only scenario content moves. Common steps form a fixed linear row, and the
    // start, add-entry, final result and scenario frame nodes are layout-owned,
    // so recording their drags would persist positions the layout ignores.
    const movableIds = new Set<string>();
    for (const scenario of structure.scenarios) {
      if (scenario.excluded) continue;
      for (const node of scenario.nodes) {
        movableIds.add(node.node_id);
      }
    }
    const positions: Record<string, CanvasPoint> = {};
    const sizes: Record<string, CanvasSize> = {};
    for (const change of changes) {
      if (
        change.type === "position" &&
        change.position !== undefined &&
        movableIds.has(change.id)
      ) {
        // A node may use the gap left of the scenario column, but stops at the
        // frame padding once that gap is exhausted (ticket 08). Storing the
        // clamped position keeps the drag under the pointer while there is
        // room and makes the saved relative position stay inside the frame.
        // A node dragged above the frame stops at the fixed top padding and
        // never moves the column upward (ticket 20).
        const scenario = scenarioOfNode(structure, change.id);
        const scenarioTop =
          scenario === undefined ? 0 : layout.scenarios[scenario.scenario_id]?.y ?? 0;
        positions[change.id] = {
          x: clampScenarioNodeX(structure, change.position.x),
          y: clampScenarioNodeY(scenarioTop, change.position.y),
        };
      }
      if (change.type === "dimensions" && change.dimensions !== undefined) {
        sizes[change.id] = change.dimensions;
      }
    }
    // Only commit sizes that actually changed, otherwise every React Flow
    // re-measure would schedule a render of our own.
    if (Object.keys(sizes).length > 0) {
      setMeasuredSizes((previous) => {
        let changed = false;
        for (const [id, size] of Object.entries(sizes)) {
          const known = previous[id];
          if (known === undefined || known.width !== size.width || known.height !== size.height) {
            changed = true;
            break;
          }
        }
        return changed ? { ...previous, ...sizes } : previous;
      });
    }
    if (Object.keys(positions).length > 0) {
      setDragPositions((previous) => ({ ...previous, ...positions }));
    }
    applySelection(changes);
  }

  function handleEdgesChange(changes: EdgeChange<Edge>[]): void {
    applySelection(changes);
  }

  function handleNodeDragStop(_event: unknown, node: CanvasFlowNode): void {
    // One gesture can move a whole selection: collect every applied drag state
    // so the parent persists the positions together in a single save entry.
    // The applied drag state wins over the store value, which can lag a render;
    // the dragged node itself falls back to the store position when the state
    // update has not committed yet.
    const appliedPositions: Record<string, CanvasPoint> = { ...dragPositions };
    if (appliedPositions[node.id] === undefined) {
      appliedPositions[node.id] = node.position;
    }
    // Keep the frame at the same left edge after release; the live drag shift is
    // recomputed from the final absolute positions (ticket 08). The top edge
    // never moves (ticket 20).
    setColumnShift(
      scenarioColumnShift(structure, {
        nodeSizes: measuredSizes,
        dragPositions: appliedPositions,
      }),
    );
    const moves: CanvasNodeMove[] = [];
    for (const [id, position] of Object.entries(appliedPositions)) {
      const scenario = scenarioOfNode(structure, id);
      const origin = scenario === undefined ? undefined : layout.scenarios[scenario.scenario_id];
      if (scenario !== undefined && origin !== undefined) {
        moves.push({
          nodeId: id,
          position: { x: position.x - origin.x, y: position.y - origin.y },
          scenarioId: scenario.scenario_id,
        });
      }
    }
    if (moves.length > 0) {
      onMoveNodes(moves);
    }
    setDragPositions({});
  }

  /** Move one participating scenario by one slot; the parent saves the order as
    a single command (ticket 14). */
  function moveScenario(scenarioId: string, offset: number): void {
    const order = participatingScenarios(structure.scenarios).map((entry) => entry.scenario_id);
    const from = order.indexOf(scenarioId);
    const to = from + offset;
    if (from < 0 || to < 0 || to >= order.length) {
      return;
    }
    const next = [...order];
    const [moved] = next.splice(from, 1);
    if (moved === undefined) {
      return;
    }
    next.splice(to, 0, moved);
    onReorderScenarios(next);
  }

  function isValidConnection(connection: Edge | Connection): boolean {
    return canConnect(
      structure,
      {
        source: connection.source,
        target: connection.target,
        sourceHandle: connection.sourceHandle,
        targetHandle: connection.targetHandle,
      },
      { ignoreConnectionId: reconnectId ?? undefined },
    );
  }

  function handleConnect(connection: Connection): void {
    const scenario = scenarioOfNode(structure, connection.source);
    if (scenario === undefined) {
      return;
    }
    onConnect(scenario.scenario_id, normalizeCandidate(connection));
  }

  function handleReconnect(oldEdge: Edge, connection: Connection): void {
    const scenario = scenarioOfNode(structure, oldEdge.source);
    setReconnectId(null);
    if (scenario === undefined) {
      return;
    }
    const candidate = normalizeCandidate(connection);
    if (!canConnect(structure, candidate, { ignoreConnectionId: oldEdge.id })) {
      return;
    }
    onReconnect(scenario.scenario_id, oldEdge.id, candidate);
  }

  function commonStepFieldContext(): FieldRenderContext {
    const definitions: Record<string, string> = {};
    const values: Record<string, string> = {};
    const scopes: Record<string, FieldValueScope> = {};
    const options: FieldOption[] = [];
    for (const field of commonFields) {
      definitions[field.field_id] = field.name;
      values[field.field_id] = commonFieldValues[field.field_id] ?? "";
      scopes[field.field_id] = { kind: "common" };
      options.push({ field_id: field.field_id, name: field.name });
    }
    return { definitions, values, scopes, options, allowCreateScenario: false, scenarioId: null };
  }

  function scenarioFieldContext(scenario: CanvasScenario): FieldRenderContext {
    const context = commonStepFieldContext();
    for (const [fieldId, definition] of Object.entries(scenario.fields)) {
      context.definitions[fieldId] = definition.name;
      context.values[fieldId] = scenario.field_values[fieldId] ?? "";
      context.scopes[fieldId] = { kind: "scenario", scenarioId: scenario.scenario_id };
      context.options.push({ field_id: fieldId, name: definition.name });
    }
    context.allowCreateScenario = true;
    context.scenarioId = scenario.scenario_id;
    return context;
  }

  const nodes: CanvasFlowNode[] = [];
  nodes.push({
    id: SYSTEM_START_ID,
    type: "systemStart",
    position: layout.start,
    data: {},
    zIndex: 1,
    deletable: false,
    draggable: false,
    selectable: false,
    width: CANVAS_LAYOUT.start.width,
    height: CANVAS_LAYOUT.start.height,
    style: { width: CANVAS_LAYOUT.start.width, height: CANVAS_LAYOUT.start.height },
  });
  structure.common_steps.forEach((step, index) => {
    const id = step.node_id;
    nodes.push({
      id,
      type: "commonStep",
      position: dragPositions[id] ?? layout.steps[id] ?? { x: 0, y: 0 },
      selected: selectedIds.has(id),
      data: {
        index,
        text: step.text,
        blocked: commandsBlocked,
        textBlocked: locked,
        errors: nodeProblems.get(id) ?? [],
        onEdit: (text: string) => onEditText(id, text),
        onCommit: onCommitText,
        onAddNext: onAddCommonStep,
        onDelete: () => onDeleteCommonStep(id),
        fieldContext: commonStepFieldContext(),
        figureContext,
        figureTarget: { scenarioId: null, nodeId: id },
        figureGroups: step.figure_groups ?? [],
        onFieldValueInput,
        onFieldValueCommit,
        onCreateField,
      },
      zIndex: 1,
      width: CANVAS_LAYOUT.step.width,
      // 共用步驟排成固定線性列，位置由 buildCanvasLayout 依順序算出；拖曳
      // 只會讓節點暫時移動後又回首，因此不提供拖曳（票 35 後續回報）。
      draggable: false,
      // US78: 固定寬度、高度依內容增高。initialHeight 只是量測前的預估值，
      // React Flow 量測到實際高度後會以 dimension change 回報（ticket 27）。
      initialHeight: CANVAS_LAYOUT.step.height + figureBlockHeight(step),
      measured: measuredSizes[id],
      style: { width: CANVAS_LAYOUT.step.width },
    });
  });
  if (structure.common_steps.length === 0) {
    nodes.push({
      id: ADD_COMMON_STEP_ID,
      type: "addCommonStepEntry",
      position: layout.addCommonStep,
      data: { blocked: commandsBlocked, onAdd: onAddCommonStep },
      zIndex: 1,
      deletable: false,
      draggable: false,
      width: CANVAS_LAYOUT.addEntry.width,
      height: CANVAS_LAYOUT.addEntry.height,
      style: { width: CANVAS_LAYOUT.addEntry.width, height: CANVAS_LAYOUT.addEntry.height },
    });
  }
  const scenarioOrder = participatingScenarios(structure.scenarios);
  structure.scenarios.forEach((scenario, index) => {
    if (scenario.excluded) {
      return;
    }
    const scenarioId = scenario.scenario_id;
    const orderIndex = scenarioOrder.findIndex((entry) => entry.scenario_id === scenarioId);
    nodes.push({
      id: scenarioId,
      type: "scenarioFrame",
      position: layout.scenarios[scenarioId] ?? { x: 0, y: 0 },
      draggable: false,
      selectable: false,
      data: {
        index,
        name: scenario.name,
        hasNodes: scenario.nodes.length > 0,
        blocked: commandsBlocked,
        textBlocked: locked,
        fieldError: fieldErrors[`scenarios.${index}.name`] ?? null,
        errors: scenarioProblems.get(scenarioId) ?? [],
        orderIndex,
        orderCount: scenarioOrder.length,
        onRename: (name: string) => onRenameScenario(scenarioId, name),
        onCommitRename: onCommitScenarioRename,
        onAddFirstStep: () => onAddFirstStep(scenarioId),
        onExclude: () => onExcludeScenario(scenarioId),
        onDelete: () => onDeleteScenario(scenarioId),
        onMoveUp: () => moveScenario(scenarioId, -1),
        onMoveDown: () => moveScenario(scenarioId, 1),
      },
      zIndex: 0,
      deletable: false,
      width: layout.scenarioSizes[scenarioId]?.width ?? CANVAS_LAYOUT.scenario.width,
      height: layout.scenarioSizes[scenarioId]?.height ?? CANVAS_LAYOUT.scenario.height,
      style: {
        width: layout.scenarioSizes[scenarioId]?.width ?? CANVAS_LAYOUT.scenario.width,
        height: layout.scenarioSizes[scenarioId]?.height ?? CANVAS_LAYOUT.scenario.height,
        // React Flow writes pointer-events inline on the node wrapper; this
        // node style is the only way to let blank frame space reach the pane.
        pointerEvents: "none",
      },
    });

    const existingResults = new Set(
      scenario.nodes
        .filter((node) => node.kind === "result" && node.result_type !== null)
        .map((node) => node.result_type)
        .filter((resultType) => resultType !== null),
    );
    const hasSuccessor = (nodeId: string, optionId: string | null): boolean =>
      scenario.connections.some(
        (link) =>
          link.source_node_id === nodeId &&
          (optionId === null
            ? link.source_option_id === null || link.source_option_id === undefined
            : link.source_option_id === optionId),
      );
    const menuItems = (nodeId: string, optionId: string | null): AddMenuItem[] => {
      if (hasSuccessor(nodeId, optionId)) {
        return [
          { key: "operation", label: t("inspectionWork.canvas.insertOperation") },
          { key: "decision", label: t("inspectionWork.canvas.insertDecision") },
        ];
      }
      return [
        { key: "operation", label: t("inspectionWork.canvas.addOperation") },
        { key: "decision", label: t("inspectionWork.canvas.addDecision") },
        ...RESULT_ORDER.map((resultType) => {
          const resultLabel = t(`inspectionWork.canvas.result.${resultType}`);
          return {
            key: `result:${resultType}`,
            label: existingResults.has(resultType)
              ? t("inspectionWork.canvas.connectResult", { result: resultLabel })
              : t("inspectionWork.canvas.addResult", { result: resultLabel }),
          };
        }),
      ];
    };
    const handleMenuAdd = (sourceId: string, key: string, sourceOptionId: string | null): void => {
      if (key === "operation" || key === "decision") {
        onAddNode(scenarioId, sourceId, key, null, sourceOptionId);
      } else if (key.startsWith("result:")) {
        onAddNode(
          scenarioId,
          sourceId,
          "result",
          key.slice("result:".length) as InspectionResultType,
          sourceOptionId,
        );
      }
    };
    const scenarioPath = pathOf(scenarioId);

    scenario.nodes.forEach((node) => {
      const id = node.node_id;
      const isEntry = scenario.nodes[0]?.node_id === id;
      const size = nodeSize(node.kind, node.options?.length ?? 0, figureBlockHeight(node));
      const pathState: PathState = scenarioPath.nodes[id] ?? "inactive";
      const base = {
        id,
        position: dragPositions[id] ?? layout.operations[id] ?? { x: 0, y: 0 },
        selected: selectedIds.has(id),
        className: `inspection-path--${pathState}`,
        zIndex: 1,
        // US78: 固定寬度、高度依內容增高。寬度寫死，高度只在量測前用
        // initialHeight 估算；量測後由 React Flow 回報的 dimension change 接管，
        // 情境框再依實測值擴張（ticket 27）。
        width: size.width,
        initialHeight: size.height,
        measured: measuredSizes[id],
        style: { width: size.width },
      };
      if (node.kind === "result") {
        nodes.push({
          ...base,
          type: "result",
          data: {
            text: node.text,
            blocked: commandsBlocked,
            textBlocked: locked,
            resultType: node.result_type ?? null,
            pathState,
            errors: nodeProblems.get(id) ?? [],
            onEdit: (text: string) => onEditText(id, text),
            onCommit: onCommitText,
            onDelete: () => onDeleteNode(scenarioId, id),
            fieldContext: scenarioFieldContext(scenario),
            onFieldValueInput,
            onFieldValueCommit,
            onCreateField,
          },
        });
      } else if (node.kind === "decision") {
        const options = node.options ?? [];
        const question = node.question ?? "";
        nodes.push({
          ...base,
          type: "decision",
          data: {
            nodeId: id,
            question,
            options,
            answer: scenario.answers[id] ?? null,
            pathState,
            errors: nodeProblems.get(id) ?? [],
            blocked: commandsBlocked,
            textBlocked: locked,
            onEditQuestion: (value: string) => onEditQuestion(id, value),
            onEditOption: (optionId: string, value: string) => onEditOption(id, optionId, value),
            onCommit: onCommitText,
            onAnswer: (optionId: string) => onAnswer(scenarioId, id, optionId),
            onAddOption: () => onAddOption(scenarioId, id),
            onDeleteOption: (optionId: string) => onDeleteOption(scenarioId, id, optionId),
            onReorderOption: (fromIndex: number, toIndex: number) =>
              onReorderOption(scenarioId, id, fromIndex, toIndex),
            optionMenuItems: (optionId: string) => menuItems(id, optionId),
            onAddOptionNode: (optionId: string, key: string) => handleMenuAdd(id, key, optionId),
            onDelete: () => onDeleteNode(scenarioId, id),
          },
        });
      } else {
        nodes.push({
          ...base,
          type: "operation",
          data: {
            text: node.text,
            blocked: commandsBlocked,
            textBlocked: locked,
            isEntry,
            pathState,
            errors: nodeProblems.get(id) ?? [],
            menuItems: menuItems(id, null),
            onAdd: (key: string) => handleMenuAdd(id, key, null),
            onEdit: (text: string) => onEditText(id, text),
            onCommit: onCommitText,
            onDelete: () => onDeleteNode(scenarioId, id),
            fieldContext: scenarioFieldContext(scenario),
            figureContext,
            figureTarget: { scenarioId, nodeId: id },
            figureGroups: node.figure_groups ?? [],
            onFieldValueInput,
            onFieldValueCommit,
            onCreateField,
          },
        });
      }
    });
  });
  nodes.push({
    id: SYSTEM_FINAL_ID,
    type: "systemFinal",
    position: layout.final,
    data: { result: judgment.result, missing: judgment.missing },
    zIndex: 1,
    deletable: false,
    draggable: false,
    selectable: false,
    width: CANVAS_LAYOUT.final.width,
    height: CANVAS_LAYOUT.final.height,
    style: { width: CANVAS_LAYOUT.final.width, height: CANVAS_LAYOUT.final.height },
  });

  const edges: Edge[] = buildCanvasEdges(structure).map((edge) => ({
    id: edge.id,
    source: edge.source,
    target: edge.target,
    type: "smoothstep",
    deletable: false,
    markerEnd: { type: MarkerType.ArrowClosed },
  }));
  for (const scenario of structure.scenarios) {
    if (scenario.excluded) {
      continue;
    }
    const scenarioPath = pathOf(scenario.scenario_id);
    for (const edge of buildInnerEdges(scenario)) {
      const id = edge.id;
      const hasProblem = problemEdgeIds.has(id);
      edges.push({
        id,
        source: edge.source,
        target: edge.target,
        sourceHandle: edge.sourceHandle,
        targetHandle: edge.targetHandle,
        type: "scenarioFlow",
        className: `inspection-path--${scenarioPath.edges[id] ?? "inactive"}${hasProblem ? " inspection-path--error" : ""}`,
        selected: selectedIds.has(id),
        reconnectable: !locked,
        markerEnd: { type: MarkerType.ArrowClosed },
        data: { onDelete: () => onDeleteConnection(scenario.scenario_id, id), hasProblem },
      });
    }
  }

  const scenarioOptions: ToolbarScenarioOption[] = participatingScenarios(structure.scenarios).map(
    (scenario) => ({
      value: scenario.scenario_id,
      label:
        scenario.name.trim() === "" ? t("inspectionWork.canvas.unnamedScenario") : scenario.name,
    }),
  );
  // Derived, not effectful: a current scenario that leaves the canvas stops
  // counting until it is located again, so layout never targets a ghost frame.
  const activeScenarioId =
    currentScenarioId !== null &&
    scenarioOptions.some((option) => option.value === currentScenarioId)
      ? currentScenarioId
      : null;

  return (
    <div className="inspection-work-canvas">
      <div
        className={`inspection-work-canvas__flow${ctrlHeld ? " inspection-work-canvas__flow--ctrl" : ""}${ctrlPanning ? " inspection-work-canvas__flow--panning" : ""}`}
        onPointerDownCapture={handleCanvasPointerDownCapture}
        onDragStartCapture={handleCanvasDragStartCapture}
        onClickCapture={handleCanvasClickCapture}
      >
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          onNodesChange={handleNodesChange}
          onEdgesChange={handleEdgesChange}
          onNodeDragStart={() => setDragPositions({})}
          onNodeDragStop={handleNodeDragStop}
          onConnect={handleConnect}
          isValidConnection={isValidConnection}
          onReconnect={handleReconnect}
          onReconnectStart={(_event, edge) => setReconnectId(edge.id)}
          onReconnectEnd={() => setReconnectId(null)}
          nodesDraggable={!locked && !ctrlHeld}
          nodesConnectable={!locked && !ctrlHeld}
          autoPanOnNodeDrag={false}
          // 票 19：框選也不得在靠近畫布邊緣時自行平移。情境框空白、共用步驟與
          // 鎖定作業的拖曳會走框選路徑，React Flow 預設開啟的
          // `autoPanOnSelection` 正是過去看起來「拖曳後視角被平移」的來源。
          autoPanOnSelection={false}
          selectionOnDrag={!ctrlHeld}
          selectionKeyCode={null}
          panOnDrag={false}
          fitView
          minZoom={0.2}
          deleteKeyCode={null}
          aria-label={t("inspectionWork.canvas.canvasLabel")}
        >
          {participatingScenarios(structure.scenarios).length === 0 && (
            <Panel position="top-center" className="inspection-work-canvas__hint">
              {t("inspectionWork.canvas.noScenario")}
            </Panel>
          )}
          <Panel position="bottom-left" className="inspection-work-canvas__legend">
            <p className="inspection-work-canvas__legend-title">
              {t("inspectionWork.canvas.pathLegendTitle")}
            </p>
            <ul>
              <li>
                <span
                  className="inspection-work-canvas__legend-line inspection-work-canvas__legend-line--active"
                  aria-hidden="true"
                />
                {t("inspectionWork.canvas.pathLegendActive")}
              </li>
              <li>
                <span
                  className="inspection-work-canvas__legend-line inspection-work-canvas__legend-line--pending"
                  aria-hidden="true"
                />
                {t("inspectionWork.canvas.pathLegendPending")}
              </li>
              <li>
                <span
                  className="inspection-work-canvas__legend-line inspection-work-canvas__legend-line--inactive"
                  aria-hidden="true"
                />
                {t("inspectionWork.canvas.pathLegendInactive")}
              </li>
              <li>
                <span
                  className="inspection-work-canvas__legend-line inspection-work-canvas__legend-line--error"
                  aria-hidden="true"
                />
                {t("inspectionWork.canvas.pathLegendError")}
              </li>
            </ul>
          </Panel>
        </ReactFlow>
      </div>
      <InspectionCanvasToolbar
        canUndo={canUndo}
        canRedo={canRedo}
        onUndo={onUndo}
        onRedo={onRedo}
        commandsBlocked={commandsBlocked}
        currentScenarioId={activeScenarioId}
        scenarioOptions={scenarioOptions}
        onLocateScenario={locateScenario}
        onAutoLayout={(scope) => {
          setColumnShift({ left: 0 });
          onAutoLayout(scope, measuredSizes);
        }}
        onAddScenario={onAddScenario}
        onOpenRemoved={() => setRemovedOpen(true)}
        flowProblemsCount={flowProblems.length}
        flowProblemsExpanded={flowProblemsExpanded}
        onToggleFlowProblems={onToggleFlowProblems}
        onCompleteInspection={onCompleteInspection}
        completionBlocked={completionBlocked}
        locked={locked}
        onReopenInspection={onReopenInspection}
      />
      {removedOpen && (
        <Modal
          open
          title={t("inspectionWork.canvas.removedScenarios")}
          footer={null}
          onCancel={() => setRemovedOpen(false)}
        >
          <p>{t("inspectionWork.canvas.removedScenariosHint")}</p>
          {participatingScenarios(structure.scenarios).length === structure.scenarios.length ? (
            <p>{t("inspectionWork.canvas.removedScenariosEmpty")}</p>
          ) : (
            <ul>
              {structure.scenarios
                .filter((scenario) => scenario.excluded)
                .map((scenario) => (
                  <li key={scenario.scenario_id} className="inspection-canvas-scenario__removed">
                    <span>
                      {scenario.name.trim() === ""
                        ? t("inspectionWork.canvas.unnamedScenario")
                        : scenario.name}
                    </span>
                    <Button
                      size="small"
                      autoInsertSpace={false}
                      disabled={commandsBlocked}
                      onClick={() => onRestoreScenario(scenario.scenario_id)}
                    >
                      {t("inspectionWork.canvas.restoreScenario")}
                    </Button>
                  </li>
                ))}
            </ul>
          )}
        </Modal>
      )}
    </div>
  );
}
