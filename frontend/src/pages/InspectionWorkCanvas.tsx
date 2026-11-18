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
import { Alert, Button, Dropdown, Input, Modal, Radio } from "antd";
import type { MenuProps } from "antd";
import { useEffect, useRef, useState } from "react";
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
  figureBlockHeight,
  nodeSize,
  participatingScenarios,
  scenarioOrderAfterDrag,
  SYSTEM_FINAL_ID,
  SYSTEM_START_ID,
  type CanvasPoint,
  type CanvasScenario,
  type WorkStructure,
} from "./inspectionCanvasLayout";
import { computeScenarioPath, type PathState, type ScenarioPath } from "./inspectionActivePath";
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
import {
  figureNumbers,
  collectUnresolvedFigureIds,
  type FigureActions,
  type FigureContext,
  type FigureTarget,
} from "./inspectionFigureNumbers";
import { NodeFigures } from "./InspectionNodeFigures";

type StartData = Record<string, never>;
type FinalData = Record<string, never>;

/** Node shape with the runtime-supported drag handle selector.

  The published `Node` type does not expose `dragHandle`, but React Flow reads
  it from the node object to restrict dragging to one element inside the node.
*/
type FlowNode<TData extends Record<string, unknown>, TType extends string> = Node<TData, TType> & {
  dragHandle?: string;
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
  onAddNext: () => void;
  onDelete: () => void;
};

type ScenarioData = {
  index: number;
  name: string;
  hasNodes: boolean;
  blocked: boolean;
  fieldError: string | null;
  onRename: (name: string) => void;
  onCommitRename: () => void;
  onAddFirstStep: () => void;
  onExclude: () => void;
  onDelete: () => void;
};

type OperationData = TextEditData & {
  isEntry: boolean;
  figureContext: FigureContext;
  figureTarget: FigureTarget;
  figureGroups: InspectionFigureGroup[];
  pathState: PathState;
  menuItems: AddMenuItem[];
  onAdd: (key: string) => void;
  onDelete: () => void;
};

type ResultData = TextEditData & {
  resultType: InspectionResultType | null;
  referenced: boolean;
  pathState: PathState;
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

type StartFlowNode = FlowNode<StartData, "systemStart">;
type StepFlowNode = FlowNode<StepData, "commonStep">;
type ScenarioFlowNode = FlowNode<ScenarioData, "scenarioFrame">;
type OperationFlowNode = FlowNode<OperationData, "operation">;
type ResultFlowNode = FlowNode<ResultData, "result">;
type DecisionFlowNode = FlowNode<DecisionData, "decision">;
type FinalFlowNode = FlowNode<FinalData, "systemFinal">;
type AddEntryFlowNode = FlowNode<AddEntryData, "addCommonStepEntry">;

type CanvasFlowNode =
  | StartFlowNode
  | StepFlowNode
  | ScenarioFlowNode
  | OperationFlowNode
  | ResultFlowNode
  | DecisionFlowNode
  | FinalFlowNode
  | AddEntryFlowNode;

type ScenarioEdgeData = { onDelete: () => void };
type ScenarioFlowEdge = Edge<ScenarioEdgeData, "scenarioFlow">;

const DRAG_HANDLE_SELECTOR = ".inspection-canvas-node__drag";
const SCENARIO_DRAG_SELECTOR = ".inspection-canvas-scenario__drag";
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

function DragGrip() {
  const { t } = useTranslation();
  return (
    <div
      className="inspection-canvas-node__drag"
      aria-hidden="true"
      title={t("inspectionWork.canvas.dragHandle")}
    />
  );
}

function PathPendingBadge() {
  const { t } = useTranslation();
  return (
    <span className="inspection-canvas-node__path-state">
      {t("inspectionWork.canvas.pathPendingBadge")}
    </span>
  );
}

function NodeTextArea({
  text,
  blocked,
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
  const segments = parseFieldText(text);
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

  function trackCursor(
    event: { currentTarget: HTMLTextAreaElement },
    segmentIndex: number,
    commit: boolean,
  ): void {
    cursorRef.current = {
      segmentIndex,
      offset: event.currentTarget.selectionStart ?? 0,
    };
    if (commit) {
      onCommit();
    }
  }

  function insertField(fieldId: string): void {
    const cursor = cursorRef.current;
    const next = insertFieldSegment(segments, cursor.segmentIndex, cursor.offset, fieldId);
    if (next === segments) {
      return;
    }
    onEdit(serializeFieldSegments(next));
    onCommit();
    cursorRef.current = { segmentIndex: cursor.segmentIndex + 2, offset: 0 };
  }

  function insertFigure(groupId: string): void {
    const cursor = cursorRef.current;
    const next = insertFigureSegment(segments, cursor.segmentIndex, cursor.offset, groupId);
    if (next === segments) {
      return;
    }
    onEdit(serializeFieldSegments(next));
    onCommit();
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
              <input
                className="inspection-field-token__value nodrag"
                aria-label={t("inspectionWork.fields.valueLabel", { name })}
                value={fieldContext.values[segment.fieldId] ?? ""}
                disabled={blocked}
                onChange={(event) => {
                  if (scope !== undefined) {
                    onFieldValueInput(scope, segment.fieldId, event.target.value);
                  }
                }}
                onBlur={onFieldValueCommit}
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
                  onEdit(serializeFieldSegments(next));
                  onCommit();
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
                  onEdit(serializeFieldSegments(next));
                  onCommit();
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
            disabled={blocked}
            onChange={(event) => {
              const next = [...segments];
              next[index] = { type: "text", value: event.target.value };
              onEdit(serializeFieldSegments(next));
            }}
            onSelect={(event) => trackCursor(event, index, false)}
            onBlur={(event) => trackCursor(event, index, true)}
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

function FinalNode() {
  const { t } = useTranslation();
  return (
    <div className="inspection-canvas-node inspection-canvas-node--final">
      <Handle type="target" position={Position.Left} isConnectable={false} />
      <span>{t("inspectionWork.canvas.finalResult")}</span>
    </div>
  );
}

function CommonStepNode({ data }: NodeProps<StepFlowNode>) {
  const { t } = useTranslation();
  return (
    <div className="inspection-canvas-node inspection-canvas-node--step nodrag nopan">
      <DragGrip />
      <span className="inspection-canvas-node__label">
        {`${t("inspectionWork.canvas.commonStep")} ${data.index + 1}`}
      </span>
      <NodeTextArea
        text={data.text}
        blocked={data.blocked}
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
        <Button size="small" disabled={data.blocked} onClick={data.onAddNext}>
          {t("inspectionWork.canvas.addNextCommonStep")}
        </Button>
        <Button size="small" danger disabled={data.blocked} onClick={data.onDelete}>
          {t("inspectionWork.canvas.deleteCommonStep")}
        </Button>
      </div>
      <Handle type="target" position={Position.Left} isConnectable={false} />
      <Handle type="source" position={Position.Right} isConnectable={false} />
    </div>
  );
}

function ScenarioFrameNode({ data }: NodeProps<ScenarioFlowNode>) {
  const { t } = useTranslation();
  return (
    <div className="inspection-canvas-scenario nopan">
      <div className="inspection-canvas-scenario__bar">
        <div
          className="inspection-canvas-scenario__grip inspection-canvas-scenario__drag"
          aria-hidden="true"
          title={t("inspectionWork.canvas.scenarioDragHandle")}
        />
        <div className="inspection-canvas-scenario__header nodrag">
          <Input
            size="small"
            value={data.name}
            placeholder={t("inspectionWork.canvas.scenarioPlaceholder")}
            aria-label={t("inspectionWork.canvas.scenarioNameLabel")}
            disabled={data.blocked}
            status={data.fieldError === null ? undefined : "error"}
            onChange={(event) => data.onRename(event.target.value)}
            onBlur={data.onCommitRename}
          />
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
            className="nodrag"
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
      {!data.hasNodes && (
        <div className="inspection-canvas-scenario__body">
          <Button disabled={data.blocked} onClick={data.onAddFirstStep}>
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
  return (
    <div className="inspection-canvas-node inspection-canvas-node--operation">
      <DragGrip />
      {data.pathState === "pending" && <PathPendingBadge />}
      <NodeTextArea
        text={data.text}
        blocked={data.blocked}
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
            disabled={data.blocked}
            aria-label={t("inspectionWork.canvas.addNextLabel")}
          >
            ＋
          </Button>
        </Dropdown>
        {!data.isEntry && (
          <Button size="small" danger disabled={data.blocked} onClick={data.onDelete}>
            {t("inspectionWork.canvas.deleteNode")}
          </Button>
        )}
      </div>
      <InnerHandles source />
    </div>
  );
}

function ResultNode({ data }: NodeProps<ResultFlowNode>) {
  const { t } = useTranslation();
  const resultLabel =
    data.resultType === null ? "" : t(`inspectionWork.canvas.result.${data.resultType}`);
  return (
    <div className="inspection-canvas-node inspection-canvas-node--result">
      <DragGrip />
      {data.pathState === "pending" && <PathPendingBadge />}
      <span className="inspection-canvas-node__label">{resultLabel}</span>
      <NodeTextArea
        text={data.text}
        blocked={data.blocked}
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
          disabled={data.blocked || data.referenced}
          onClick={data.onDelete}
        >
          {t("inspectionWork.canvas.deleteNode")}
        </Button>
      </div>
      <InnerHandles source={false} />
    </div>
  );
}

function DecisionNode({ data }: NodeProps<DecisionFlowNode>) {
  const { t } = useTranslation();
  const dragFromRef = useRef<number | null>(null);

  const errorClass = data.errors.length > 0 ? " inspection-canvas-node--error" : "";
  return (
    <div className={`inspection-canvas-node inspection-canvas-node--decision nodrag${errorClass}`}>
      <DragGrip />
      {data.pathState === "pending" && <PathPendingBadge />}
      <span className="inspection-canvas-node__label">
        {t("inspectionWork.canvas.decisionQuestionLabel")}
      </span>
      <input
        className="inspection-canvas-node__question nodrag"
        value={data.question}
        aria-label={t("inspectionWork.canvas.decisionQuestionLabel")}
        placeholder={t("inspectionWork.canvas.decisionQuestionPlaceholder")}
        disabled={data.blocked}
        onChange={(event) => data.onEditQuestion(event.target.value)}
        onBlur={data.onCommit}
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
            <input
              className="inspection-canvas-option__text nodrag"
              value={option.text}
              aria-label={t("inspectionWork.canvas.optionLabel", { index: index + 1 })}
              placeholder={t("inspectionWork.canvas.optionPlaceholder")}
              disabled={data.blocked}
              onBlur={data.onCommit}
              onChange={(event) => data.onEditOption(option.option_id, event.target.value)}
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
                disabled={data.blocked}
                aria-label={t("inspectionWork.canvas.addNextLabel")}
              >
                ＋
              </Button>
            </Dropdown>
            <Button
              size="small"
              danger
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
        <Button size="small" disabled={data.blocked} onClick={data.onAddOption}>
          {t("inspectionWork.canvas.addOption")}
        </Button>
        <Button size="small" danger disabled={data.blocked} onClick={data.onDelete}>
          {t("inspectionWork.canvas.deleteNode")}
        </Button>
      </div>
      {data.errors.length > 0 && (
        <ul className="inspection-canvas-node__errors">
          {data.errors.map((error) => (
            <li key={error} role="alert">
              {error}
            </li>
          ))}
        </ul>
      )}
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

export type InspectionWorkCanvasProps = {
  structure: WorkStructure;
  /** Validation issues keyed by backend field path, e.g. scenarios.0.name. */
  fieldErrors: Record<string, string>;
  commandError: string | null;
  commandsBlocked: boolean;
  focusScenarioId: string | null;
  /** Test-item common field definitions in creation order. */
  commonFields: InspectionFieldDefinition[];
  /** Local (possibly unsaved) common field values of this work. */
  commonFieldValues: Record<string, string>;
  /** Figure group actions owned by the work editor (ticket 17). */
  figureActions: FigureActions;
  onDismissCommandError: () => void;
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
  onMoveNode: (nodeId: string, position: CanvasPoint, scenarioId: string | null) => void;
  infoMessage: string | null;
  onDismissInfo: () => void;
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
  fieldErrors,
  commandError,
  commandsBlocked,
  focusScenarioId,
  commonFields,
  commonFieldValues,
  figureActions,
  onDismissCommandError,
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
  onMoveNode,
  infoMessage,
  onDismissInfo,
}: InspectionWorkCanvasProps) {
  const { t } = useTranslation();
  const flow = useReactFlow();
  const layout = buildCanvasLayout(structure);
  const [dragPositions, setDragPositions] = useState<Record<string, CanvasPoint>>({});
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(new Set());
  const [reconnectId, setReconnectId] = useState<string | null>(null);
  const [removedOpen, setRemovedOpen] = useState(false);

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

  /** Structure errors drawn on the decision node while editing (ticket 07). */
  const decisionErrors = (question: string, options: { text: string }[]): string[] => {
    const errors: string[] = [];
    const clean = (value: string): string => value.trim().replace(/\s+/g, " ");
    if (clean(question) === "") {
      errors.push(t("inspectionWork.canvas.decisionErrorQuestionBlank"));
    }
    if (options.length < 2) {
      errors.push(t("inspectionWork.canvas.decisionErrorOptionCount"));
    }
    const texts = options.map((option) => clean(option.text));
    if (texts.some((text) => text === "")) {
      errors.push(t("inspectionWork.canvas.decisionErrorOptionBlank"));
    }
    const seen = new Set<string>();
    for (const text of texts) {
      if (text === "") {
        continue;
      }
      const key = text.toLowerCase();
      if (seen.has(key)) {
        errors.push(t("inspectionWork.canvas.decisionErrorOptionDuplicate"));
        break;
      }
      seen.add(key);
    }
    return errors;
  };

  useEffect(() => {
    if (focusScenarioId === null) {
      return;
    }
    void flow.fitView({ nodes: [{ id: focusScenarioId }], padding: 0.4, duration: 200 });
  }, [focusScenarioId, flow]);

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
    const positions: Record<string, CanvasPoint> = {};
    for (const change of changes) {
      if (change.type === "position" && change.position !== undefined) {
        positions[change.id] = change.position;
      }
    }
    // While a scenario frame is dragged by its title bar, its inner nodes
    // follow with the same offset so the whole frame moves as one piece.
    for (const [id, position] of Object.entries(positions)) {
      const scenario = structure.scenarios.find((entry) => entry.scenario_id === id);
      if (scenario === undefined || scenario.excluded) {
        continue;
      }
      const base = dragPositions[id] ?? layout.scenarios[id];
      if (base === undefined) {
        continue;
      }
      const delta = { x: position.x - base.x, y: position.y - base.y };
      for (const node of scenario.nodes) {
        const innerBase = dragPositions[node.node_id] ?? layout.operations[node.node_id];
        if (innerBase === undefined) {
          continue;
        }
        positions[node.node_id] = { x: innerBase.x + delta.x, y: innerBase.y + delta.y };
      }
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
    const frame = structure.scenarios.find(
      (entry) => entry.scenario_id === node.id && !entry.excluded,
    );
    if (frame !== undefined) {
      // Title-bar drag of a scenario frame: only the explicit order changes.
      const finalPosition = dragPositions[node.id] ?? node.position;
      const nextOrder = scenarioOrderAfterDrag(structure.scenarios, layout, node.id, finalPosition);
      const currentOrder = participatingScenarios(structure.scenarios).map(
        (entry) => entry.scenario_id,
      );
      if (nextOrder.some((id, index) => id !== currentOrder[index])) {
        onReorderScenarios(nextOrder);
      }
      setDragPositions((previous) => {
        const next = { ...previous };
        delete next[node.id];
        for (const inner of frame.nodes) {
          delete next[inner.node_id];
        }
        return next;
      });
      return;
    }
    // Prefer the applied drag state: the store value can lag one render behind.
    const position = dragPositions[node.id] ?? node.position;
    const scenario = scenarioOfNode(structure, node.id);
    const origin = scenario === undefined ? undefined : layout.scenarios[scenario.scenario_id];
    if (scenario !== undefined && origin !== undefined) {
      onMoveNode(
        node.id,
        { x: position.x - origin.x, y: position.y - origin.y },
        scenario.scenario_id,
      );
    } else if (structure.common_steps.some((step) => step.node_id === node.id)) {
      onMoveNode(node.id, position, null);
    }
    setDragPositions((previous) => {
      const next = { ...previous };
      delete next[node.id];
      return next;
    });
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
      dragHandle: DRAG_HANDLE_SELECTOR,
      data: {
        index,
        text: step.text,
        blocked: commandsBlocked,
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
      height: CANVAS_LAYOUT.step.height + figureBlockHeight(step),
      style: {
        width: CANVAS_LAYOUT.step.width,
        height: CANVAS_LAYOUT.step.height + figureBlockHeight(step),
      },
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
  structure.scenarios.forEach((scenario, index) => {
    if (scenario.excluded) {
      return;
    }
    const scenarioId = scenario.scenario_id;
    nodes.push({
      id: scenarioId,
      type: "scenarioFrame",
      position: dragPositions[scenarioId] ?? layout.scenarios[scenarioId] ?? { x: 0, y: 0 },
      dragHandle: SCENARIO_DRAG_SELECTOR,
      draggable: !commandsBlocked,
      data: {
        index,
        name: scenario.name,
        hasNodes: scenario.nodes.length > 0,
        blocked: commandsBlocked,
        fieldError: fieldErrors[`scenarios.${index}.name`] ?? null,
        onRename: (name: string) => onRenameScenario(scenarioId, name),
        onCommitRename: onCommitScenarioRename,
        onAddFirstStep: () => onAddFirstStep(scenarioId),
        onExclude: () => onExcludeScenario(scenarioId),
        onDelete: () => onDeleteScenario(scenarioId),
      },
      zIndex: 0,
      deletable: false,
      width: layout.scenarioSizes[scenarioId]?.width ?? CANVAS_LAYOUT.scenario.width,
      height: layout.scenarioSizes[scenarioId]?.height ?? CANVAS_LAYOUT.scenario.height,
      style: {
        width: layout.scenarioSizes[scenarioId]?.width ?? CANVAS_LAYOUT.scenario.width,
        height: layout.scenarioSizes[scenarioId]?.height ?? CANVAS_LAYOUT.scenario.height,
      },
    });

    const incomingCounts = new Map<string, number>();
    for (const link of scenario.connections) {
      incomingCounts.set(link.target_node_id, (incomingCounts.get(link.target_node_id) ?? 0) + 1);
    }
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
        dragHandle: DRAG_HANDLE_SELECTOR,
        className: `inspection-path--${pathState}`,
        zIndex: 1,
        width: size.width,
        height: size.height,
        style: { width: size.width, height: size.height },
      };
      if (node.kind === "result") {
        nodes.push({
          ...base,
          type: "result",
          data: {
            text: node.text,
            blocked: commandsBlocked,
            resultType: node.result_type ?? null,
            referenced: (incomingCounts.get(id) ?? 0) > 0,
            pathState,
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
            errors: decisionErrors(question, options),
            blocked: commandsBlocked,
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
            isEntry,
            pathState,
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
    data: {},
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
      edges.push({
        id,
        source: edge.source,
        target: edge.target,
        sourceHandle: edge.sourceHandle,
        targetHandle: edge.targetHandle,
        type: "scenarioFlow",
        className: `inspection-path--${scenarioPath.edges[id] ?? "inactive"}`,
        selected: selectedIds.has(id),
        reconnectable: true,
        markerEnd: { type: MarkerType.ArrowClosed },
        data: { onDelete: () => onDeleteConnection(scenario.scenario_id, id) },
      });
    }
  }

  return (
    <div className="inspection-work-canvas">
      <div className="inspection-work-canvas__flow">
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          onNodesChange={handleNodesChange}
          onEdgesChange={handleEdgesChange}
          onNodeDragStop={handleNodeDragStop}
          onConnect={handleConnect}
          isValidConnection={isValidConnection}
          onReconnect={handleReconnect}
          onReconnectStart={(_event, edge) => setReconnectId(edge.id)}
          onReconnectEnd={() => setReconnectId(null)}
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
      {infoMessage !== null && (
        <Alert type="info" message={infoMessage} showIcon closable onClose={onDismissInfo} />
      )}
      {commandError !== null && (
        <Alert
          type="error"
          message={commandError}
          showIcon
          closable
          onClose={onDismissCommandError}
        />
      )}
      <div className="inspection-canvas-toolbar">
        <Button disabled={commandsBlocked} onClick={onAddScenario}>
          {t("inspectionWork.canvas.addScenario")}
        </Button>
        <Button onClick={() => setRemovedOpen(true)}>
          {t("inspectionWork.canvas.removedScenarios")}
        </Button>
      </div>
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
