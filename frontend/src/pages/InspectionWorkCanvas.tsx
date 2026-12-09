import {
  BaseEdge,
  EdgeLabelRenderer,
  Handle,
  MarkerType,
  NodeResizeControl,
  Panel,
  Position,
  ReactFlow,
  ReactFlowProvider,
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
import type { TFunction } from "i18next";
import {
  memo,
  useCallback,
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

import type {
  InspectionCanvasNode,
  InspectionFieldDefinition,
  InspectionFieldsResponse,
  InspectionFigureGroup,
  InspectionResultType,
} from "../api/inspectionWork";
import {
  ADD_COMMON_STEP_ID,
  buildCanvasEdges,
  buildCanvasLayout,
  buildInnerEdges,
  canvasHandlePoint,
  CANVAS_LAYOUT,
  clampNodeWidth,
  clampScenarioNodeX,
  clampScenarioNodeY,
  figureBlockHeight,
  geometrySignature,
  NODE_WIDTH_MAX,
  NODE_WIDTH_MIN,
  nodeSize,
  nodeWidth,
  participatingScenarios,
  rectGeometryKey,
  scenarioColumnShift,
  scenarioNodeRect,
  SCENARIO_CONTENT_TOP,
  SYSTEM_FINAL_ID,
  SYSTEM_START_ID,
  type CanvasHandleNode,
  type CanvasPoint,
  type CanvasScenario,
  type CanvasSize,
  type WorkStructure,
} from "./inspectionCanvasLayout";
import {
  computeRouteCrossingGaps,
  orthogonalPathDataWithGaps,
  routeOrthogonalPath,
  routeOrthogonalPaths,
  routePathMidpoint,
  type OrthogonalRouteRequest,
  type RouteBounds,
  type RouteCrossingGap,
  type RoutePoint,
  type RouteRect,
  type RouteSide,
} from "./inspectionCanvasRouting";
import { computeScenarioPath, type PathState, type ScenarioPath } from "./inspectionActivePath";
import { isScenarioEntryNode } from "./inspectionCanvasDelete";
import { nodeToneClass } from "./inspectionNodeTone";
import {
  panActivationReached,
  panViewport,
  type CanvasPanPoint,
  type CanvasPanViewport,
} from "./inspectionCanvasPan";
import { canConnect, normalizeCandidate, type NormalizedConnection } from "./inspectionConnections";
import type { FieldOption, FieldValueScope } from "./inspectionFieldTokens";
import { draftInputProps, useNodeTextDraft } from "./inspectionTextDraft";
import {
  figureNumbers,
  collectUnresolvedFigureIds,
  type FigureActions,
  type FigureContext,
  type FigureGroupOption,
  type FigureTarget,
} from "./inspectionFigureNumbers";
import { NodeFigures } from "./InspectionNodeFigures";
import { StepTextEditor, type StepTextFieldContext } from "./StepTextEditor";
import { locateTargets, type FlowProblem, type ProblemLike } from "./inspectionFlowProblems";
import type { InspectionWorkProblem } from "./inspectionWorkProblems";
import {
  InspectionCanvasToolbar,
  type ToolbarScenarioOption,
  type ToolbarUploadWarning,
} from "./InspectionCanvasToolbar";
import type { AutoLayoutScope } from "./inspectionCanvasAutoLayout";

type StartData = Record<string, never>;
type FinalData = {
  result: InspectionResultType;
  missing: string[];
};

type AddMenuItem = { key: string; label: string };

/** Definitions, values and scopes visible from one node's text editor. */
type FieldRenderContext = StepTextFieldContext;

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

type WidthResizeData = {
  /** Stable node id addressed by the committed width command (ticket 04). */
  nodeId: string;
  /** Live resize and commit; `commit` marks the released gesture.

    The live width itself is applied on the node box (style/width), not through
    this data object, so a resize gesture does not rebuild every node's data.
  */
  onResizeWidth: (width: number, commit: boolean) => void;
};

type StepData = TextEditData &
  WidthResizeData & {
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

type OperationData = TextEditData &
  WidthResizeData & {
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

type ResultData = TextEditData &
  WidthResizeData & {
    resultType: InspectionResultType | null;
    pathState: PathState;
    errors: string[];
    onDelete: () => void;
  };

type DecisionOptionView = { option_id: string; text: string };

type DecisionData = WidthResizeData & {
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

/** One obstacle a committed route must keep 16px away from. */
type RouteObstacle = { id: string; rect: RouteRect };

type ScenarioEdgeData = {
  onDelete?: () => void;
  hasProblem?: boolean;
  /** Every card / frame near this edge; the router drops its own endpoints. */
  obstacleRects?: RouteObstacle[];
  /** Inner edges stay inside their frame content area; outer edges are free. */
  bounds?: RouteBounds;
  /** Handle anchors shared with layout frame bounds. */
  sourcePoint?: CanvasPoint;
  targetPoint?: CanvasPoint;
  sourceSide?: RouteSide;
  targetSide?: RouteSide;
  /** Precomputed multi-edge route, so every edge agrees on its lane. */
  routePoints?: RoutePoint[];
  /** Visible breaks this edge owns at proper crossings (ticket 09). */
  routeGaps?: RouteCrossingGap[];
};

/** Content key of a route, used to keep unchanged edges on their old data object. */
function routePointsKey(points: readonly RoutePoint[] | undefined): string {
  if (points === undefined) return "";
  return points.map((point) => `${point.x},${point.y}`).join(";");
}

/** Content key of the gaps one edge owns, so crossing moves invalidate its data. */
function routeGapsKey(gaps: readonly RouteCrossingGap[] | undefined): string {
  if (gaps === undefined || gaps.length === 0) return "";
  return gaps
    .map((gap) => `${gap.otherId}:${gap.start.x},${gap.start.y}:${gap.end.x},${gap.end.y}`)
    .join(";");
}

/** Assign each crossing gap to the edge that draws it. */
function groupRouteCrossingGaps(
  routes: ReadonlyArray<{ id: string; points: readonly RoutePoint[] }>,
): Map<string, RouteCrossingGap[]> {
  const grouped = new Map<string, RouteCrossingGap[]>();
  for (const gap of computeRouteCrossingGaps(routes)) {
    const list = grouped.get(gap.edgeId);
    if (list === undefined) {
      grouped.set(gap.edgeId, [gap]);
    } else {
      list.push(gap);
    }
  }
  return grouped;
}
type ScenarioFlowEdge = Edge<ScenarioEdgeData, "scenarioFlow">;

const ARROW_MARKER = { type: MarkerType.ArrowClosed } as const;

function routeSideOf(position: Position | string): RouteSide {
  if (position === "left" || position === "right" || position === "top" || position === "bottom") {
    return position;
  }
  return "right";
}

/** Per-node data built once per structure/state change, shared across drag frames. */
type CanvasNodeDataMaps = {
  steps: Map<string, StepData>;
  operations: Map<string, OperationData>;
  results: Map<string, ResultData>;
  decisions: Map<string, DecisionData>;
  scenarios: Map<string, ScenarioData>;
  final: FinalData;
  addEntry: AddEntryData;
};

/** Compare the wrapper fields a node or edge identity depends on. */
function sameProperties<T, K extends keyof T>(previous: T, next: T, keys: readonly K[]): boolean {
  return keys.every((key) => previous[key] === next[key]);
}

const NODE_IDENTITY_KEYS = [
  "type",
  "selected",
  "width",
  "height",
  "initialHeight",
  "draggable",
  "selectable",
  "deletable",
  "zIndex",
  "className",
] as const;

const EDGE_IDENTITY_KEYS = [
  "type",
  "source",
  "target",
  "sourceHandle",
  "targetHandle",
  "className",
  "selected",
  "reconnectable",
  "deletable",
] as const;

/** Whether two candidate nodes render the same React Flow wrapper and content.

  Data identity carries every callback and scalar a node component reads; the
  remaining fields are the React Flow wrapper contract. Reusing the previous
  node object when they all match lets React Flow keep its internal node and
  skip the wrapper for every node a drag did not move.
  */
function sameNodeRender(previous: CanvasFlowNode, next: CanvasFlowNode): boolean {
  if (previous.data !== next.data) return false;
  if (!sameProperties(previous, next, NODE_IDENTITY_KEYS)) {
    return false;
  }
  if (previous.position.x !== next.position.x || previous.position.y !== next.position.y) {
    return false;
  }
  if (previous.measured?.width !== next.measured?.width) return false;
  if (previous.measured?.height !== next.measured?.height) return false;
  const previousStyle = previous.style as Record<string, unknown> | undefined;
  const nextStyle = next.style as Record<string, unknown> | undefined;
  if (previousStyle?.width !== nextStyle?.width) return false;
  if (previousStyle?.height !== nextStyle?.height) return false;
  if (previousStyle?.pointerEvents !== nextStyle?.pointerEvents) return false;
  return true;
}

/** Whether a routed edge can reuse its previous object.

  Edge data carries the routing rectangle identities: when the geometry of an
  unaffected scenario did not change, its data object is reused and the edge
  identity stays stable through another node's drag frames.
  */
function sameEdgeRender(previous: Edge, next: Edge): boolean {
  return previous.data === next.data && sameProperties(previous, next, EDGE_IDENTITY_KEYS);
}

/** One locate click on a problem list item; `token` retriggers equal problems. */
export type WorkProblemLocateRequest = {
  problem: ProblemLike;
  token: number;
};

/** Persisted move of one node; multi-select drags submit several at once. */
export type CanvasNodeMove = {
  nodeId: string;
  position: CanvasPoint;
  scenarioId: string | null;
};

const RESULT_ORDER = [
  "pass",
  "fail",
  "not_applicable",
] as const satisfies readonly InspectionResultType[];

/** Shared empty references keep node data identity stable when a node has none. */
const EMPTY_ERRORS: string[] = [];
const EMPTY_FIGURE_GROUPS: InspectionFigureGroup[] = [];
const EMPTY_DECISION_OPTIONS: DecisionOptionView[] = [];
const EMPTY_MENU_ITEMS: AddMenuItem[] = [];
const EMPTY_SCENARIO_PATH: ScenarioPath = { nodes: {}, edges: {} };
const EMPTY_START_DATA: StartData = {};

/** Definitions, values and scopes visible from the shared-step editor. */
function buildCommonFieldContext(
  commonFields: InspectionFieldDefinition[],
  commonFieldValues: Record<string, string>,
): FieldRenderContext {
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

/** Shared-step context plus the scenario's own fields (one object per frame). */
function buildScenarioFieldContext(
  scenario: CanvasScenario,
  commonFields: InspectionFieldDefinition[],
  commonFieldValues: Record<string, string>,
): FieldRenderContext {
  const context = buildCommonFieldContext(commonFields, commonFieldValues);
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

/** Display label of one figure group: its number when it has one, else where it lives. */
function figureOptionLabel(
  structure: WorkStructure,
  numbers: Record<string, string>,
  groupId: string,
  t: TFunction,
): string {
  const number = numbers[groupId];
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

/** Every figure group of this work, in document order, with its label and owner. */
function buildFigureOptions(
  structure: WorkStructure,
  numbers: Record<string, string>,
  t: TFunction,
): FigureGroupOption[] {
  const options: FigureGroupOption[] = [];
  for (const step of structure.common_steps) {
    for (const group of step.figure_groups ?? []) {
      options.push({
        group_id: group.group_id,
        label: figureOptionLabel(structure, numbers, group.group_id, t),
        target: { scenarioId: null, nodeId: step.node_id },
      });
    }
  }
  for (const scenario of structure.scenarios) {
    for (const node of scenario.nodes) {
      for (const group of node.figure_groups ?? []) {
        options.push({
          group_id: group.group_id,
          label: figureOptionLabel(structure, numbers, group.group_id, t),
          target: { scenarioId: scenario.scenario_id, nodeId: node.node_id },
        });
      }
    }
  }
  return options;
}

type ProblemModel = {
  nodeProblems: Map<string, string[]>;
  scenarioProblems: Map<string, string[]>;
  problemEdgeIds: Set<string>;
};

/** Flow problem messages keyed by the canvas element they mark (ticket 08). */
function buildProblemModel(flowProblems: FlowProblem[], t: TFunction): ProblemModel {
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
  return { nodeProblems, scenarioProblems, problemEdgeIds };
}

/** Stable cache key of one add-menu: the node's own menu or one decision option. */
function menuKey(scenarioId: string, nodeId: string, optionId: string | null): string {
  return optionId === null
    ? `${scenarioId}\u0000${nodeId}`
    : `${scenarioId}\u0000${nodeId}\u0000${optionId}`;
}

/** Every add-next menu of this structure, built once per structure/language.

  Menus only depend on the saved flow (successors and used result types), so
  rebuilding them per pointer move was pure churn: the arrays now stay identical
  while only a position changes.
  */
function buildMenuItemsModel(structure: WorkStructure, t: TFunction): Map<string, AddMenuItem[]> {
  const menus = new Map<string, AddMenuItem[]>();
  for (const scenario of structure.scenarios) {
    if (scenario.excluded) {
      continue;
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
    const items = (nodeId: string, optionId: string | null): AddMenuItem[] => {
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
    for (const node of scenario.nodes) {
      menus.set(menuKey(scenario.scenario_id, node.node_id, null), items(node.node_id, null));
      for (const option of node.options ?? []) {
        menus.set(
          menuKey(scenario.scenario_id, node.node_id, option.option_id),
          items(node.node_id, option.option_id),
        );
      }
    }
  }
  return menus;
}

/** Text-entry controls keep their own browser shortcuts (US92). */
function isTextEntryElement(element: Element | null): boolean {
  if (!(element instanceof HTMLElement)) {
    return false;
  }
  // A focused field atom is a button inside the sentence editor: Delete and
  // shortcuts must stay with the sentence, not the canvas.
  if (element.closest(".inspection-step-text__content") !== null) {
    return true;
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

function InnerHandles({ source, connectable = true }: { source: boolean; connectable?: boolean }) {
  return (
    <>
      <Handle type="target" position={Position.Left} id="left" isConnectable={connectable} />
      {source && (
        <Handle type="source" position={Position.Right} id="right" isConnectable={connectable} />
      )}
    </>
  );
}

/** Bottom-right width handle for operation, result and shared-step nodes.

  Only the width changes; height stays content-driven. The live label shows the
  width while dragging, and the released width is committed as one canvas
  command through the page's existing auto-save path (ticket 04).
  */
function NodeWidthResizer({ data }: { data: WidthResizeData }) {
  const { t } = useTranslation();
  const [liveWidth, setLiveWidth] = useState<number | null>(null);
  return (
    <>
      <NodeResizeControl
        nodeId={data.nodeId}
        className="inspection-canvas-node__resizer"
        position="bottom-right"
        resizeDirection="horizontal"
        minWidth={NODE_WIDTH_MIN}
        maxWidth={NODE_WIDTH_MAX}
        onResize={(_event, params) => {
          const next = clampNodeWidth(params.width);
          setLiveWidth(next);
          data.onResizeWidth(next, false);
        }}
        onResizeEnd={(_event, params) => {
          setLiveWidth(null);
          data.onResizeWidth(clampNodeWidth(params.width), true);
        }}
      >
        <span className="inspection-canvas-node__resizer-grip" aria-hidden="true" />
      </NodeResizeControl>
      {liveWidth !== null && (
        <span className="inspection-canvas-node__width" role="status">
          {t("inspectionWork.canvas.nodeWidthLive", { width: liveWidth })}
        </span>
      )}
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

const FinalNode = memo(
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
  },
  (previous, next) => previous.data === next.data,
);

const CommonStepNode = memo(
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
        <StepTextEditor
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
        {!data.blocked && <NodeWidthResizer data={data} />}
        <Handle type="target" position={Position.Left} isConnectable={false} />
        <Handle type="source" position={Position.Right} isConnectable={false} />
      </div>
    );
  },
  (previous, next) => previous.data === next.data,
);

const ScenarioFrameNode = memo(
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
            <Tooltip
              title={t("inspectionWork.canvas.scenarioMoveDown")}
              trigger={["hover", "focus"]}
            >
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
  },
  (previous, next) => previous.data === next.data,
);

const OperationNode = memo(
  function OperationNode({ data }: NodeProps<OperationFlowNode>) {
    const { t } = useTranslation();
    const errorClass = data.errors.length > 0 ? " inspection-canvas-node--error" : "";
    const cardClass = nodeToneClass("operation", null);
    return (
      <div className={`${cardClass}${errorClass}`}>
        {data.pathState === "pending" && <PathPendingBadge />}
        <StepTextEditor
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
        {!data.blocked && <NodeWidthResizer data={data} />}
        <InnerHandles source />
      </div>
    );
  },
  (previous, next) => previous.data === next.data,
);

const ResultNode = memo(
  function ResultNode({ data }: NodeProps<ResultFlowNode>) {
    const { t } = useTranslation();
    const resultLabel =
      data.resultType === null ? "" : t(`inspectionWork.canvas.result.${data.resultType}`);
    const errorClass = data.errors.length > 0 ? " inspection-canvas-node--error" : "";
    const cardClass = nodeToneClass("result", data.resultType);
    return (
      <div className={`${cardClass}${errorClass}`}>
        {data.pathState === "pending" && <PathPendingBadge />}
        <span className="inspection-canvas-node__label">{resultLabel}</span>
        <StepTextEditor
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
        {!data.blocked && <NodeWidthResizer data={data} />}
        <InnerHandles source={false} />
      </div>
    );
  },
  (previous, next) => previous.data === next.data,
);

const DecisionNode = memo(
  function DecisionNode({ data }: NodeProps<DecisionFlowNode>) {
    const { t } = useTranslation();
    const dragFromRef = useRef<number | null>(null);

    const errorClass = data.errors.length > 0 ? " inspection-canvas-node--error" : "";
    const cardClass = nodeToneClass("decision", null);
    return (
      <div className={`${cardClass}${errorClass}`}>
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
          <Button
            size="small"
            className="nodrag"
            disabled={data.blocked}
            onClick={data.onAddOption}
          >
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
        {!data.blocked && <NodeWidthResizer data={data} />}
        <InnerHandles source={false} />
      </div>
    );
  },
  (previous, next) => previous.data === next.data,
);

const AddCommonStepEntryNode = memo(
  function AddCommonStepEntryNode({ data }: NodeProps<AddEntryFlowNode>) {
    const { t } = useTranslation();
    return (
      <div className="inspection-canvas-add-entry nodrag nopan">
        <Button block disabled={data.blocked} onClick={data.onAdd}>
          {t("inspectionWork.canvas.addFirstCommonStep")}
        </Button>
      </div>
    );
  },
  (previous, next) => previous.data === next.data,
);

function ScenarioEdge({
  id,
  source,
  target,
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
  const routePoints = useMemo<RoutePoint[]>(() => {
    if (data?.routePoints !== undefined) {
      return data.routePoints;
    }
    const candidates = data?.obstacleRects ?? [];
    const sourceCard = candidates.find((entry) => entry.id === source)?.rect;
    const targetCard = candidates.find((entry) => entry.id === target)?.rect;
    const obstacles = candidates
      .filter((entry) => entry.id !== source && entry.id !== target)
      .map((entry) => entry.rect);
    return routeOrthogonalPath({
      source: {
        point: data?.sourcePoint ?? { x: sourceX, y: sourceY },
        side: data?.sourceSide ?? routeSideOf(sourcePosition),
        card: sourceCard,
      },
      target: {
        point: data?.targetPoint ?? { x: targetX, y: targetY },
        side: data?.targetSide ?? routeSideOf(targetPosition),
        card: targetCard,
      },
      obstacles,
      bounds: data?.bounds,
    }).points;
  }, [data, source, sourcePosition, sourceX, sourceY, target, targetPosition, targetX, targetY]);
  const path = orthogonalPathDataWithGaps(routePoints, data?.routeGaps ?? []);
  const midpoint = routePathMidpoint(routePoints);
  const labelX = midpoint.x;
  const labelY = midpoint.y;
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
      {selected === true && data?.onDelete !== undefined && (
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
  /** Test item id of this work; figure numbers read `{testItemId}-{n}`. */
  testItemId: string;
  /** Live working result and missing items drawn on the final node (ticket 20). */
  judgment: { result: InspectionResultType; missing: string[] };
  /** Validation issues keyed by backend field path, e.g. scenarios.0.name. */
  fieldErrors: Record<string, string>;
  commandsBlocked: boolean;
  focusScenarioId: string | null;
  /** Live flow problems of the current structure (ticket 08). */
  flowProblems: FlowProblem[];
  /** Every live flow problem plus the last completion gaps (ticket 02). */
  workProblems: InspectionWorkProblem[];
  /** Field definitions decide whether a field problem still has a target. */
  fields?: InspectionFieldsResponse;
  workProblemsExpanded: boolean;
  onToggleWorkProblems: () => void;
  /** Locate one problem; false means nothing could be found and opened. */
  onLocateWorkProblem: (problem: InspectionWorkProblem) => boolean;
  locateRequest: WorkProblemLocateRequest | null;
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
  /** One released width gesture: persisted as one canvas command (ticket 04). */
  onResizeNode: (nodeId: string, width: number) => void;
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
  /** Unfinished uploads of this work; completion itself stays clickable. */
  uploadWarning?: ToolbarUploadWarning;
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
  testItemId,
  judgment,
  fieldErrors,
  commandsBlocked,
  focusScenarioId,
  flowProblems,
  workProblems,
  fields,
  workProblemsExpanded,
  onToggleWorkProblems,
  onLocateWorkProblem,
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
  onResizeNode,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onAutoLayout,
  onCompleteInspection,
  completionBlocked,
  locked,
  onReopenInspection,
  uploadWarning,
}: InspectionWorkCanvasProps) {
  const { t } = useTranslation();
  const flow = useReactFlow();
  const [dragPositions, setDragPositions] = useState<Record<string, CanvasPoint>>({});
  // React Flow reports real node sizes through dimension changes; frames are
  // sized from these instead of the estimated constants (ticket 27).
  const [measuredSizes, setMeasuredSizes] = useState<Record<string, CanvasSize>>({});
  // Live width while one node is being resized. The released width is
  // committed through onResizeNode; outside an active gesture the width comes
  // from the saved structure so undo, redo and save rollbacks all show the
  // stored value (ticket 04).
  const [resizeDrag, setResizeDrag] = useState<{ nodeId: string; width: number } | null>(null);
  const resizeWidthOf = (node: InspectionCanvasNode): number =>
    resizeDrag?.nodeId === node.node_id ? resizeDrag.width : nodeWidth(node);
  // Stable: node data keeps this callback across renders, so a live width
  // gesture only redraws the node whose width actually changed.
  const changeNodeWidth = useCallback(
    (nodeId: string, width: number, commit: boolean): void => {
      const next = clampNodeWidth(width);
      if (commit) {
        setResizeDrag(null);
        onResizeNode(nodeId, next);
        return;
      }
      setResizeDrag((previous) =>
        previous?.nodeId === nodeId && previous.width === next ? previous : { nodeId, width: next },
      );
    },
    [onResizeNode],
  );
  // Session-only column origin shift: while a node is dragged the live pointer
  // position drives it, and after the drop the final shift is kept so the frame
  // does not snap back to its old left edge (ticket 08). The frame top never
  // moves, so there is no vertical component (ticket 20).
  // Adding, deleting or reordering scenarios/nodes invalidates a kept shift;
  // moving existing nodes only changes positions, so the shift survives a save.
  const structureSignature = useMemo(
    () =>
      [
        ...structure.common_steps.map((step) => `c:${step.node_id}`),
        ...structure.scenarios.map(
          (scenario) =>
            `s:${scenario.scenario_id}:${scenario.nodes.map((node) => node.node_id).join(",")}`,
        ),
      ].join("|"),
    [structure],
  );
  const [shiftState, setShiftState] = useState<{ signature: string; left: number }>({
    signature: structureSignature,
    left: 0,
  });
  const columnShift = useMemo(
    () => (shiftState.signature === structureSignature ? { left: shiftState.left } : { left: 0 }),
    [shiftState, structureSignature],
  );
  const setColumnShift = (next: { left: number }): void => {
    setShiftState({ signature: structureSignature, left: next.left });
  };
  const [routeBoundsCache] = useState(
    () =>
      new Map<
        string,
        { signature: string; right: number; bottom: number; routes: Map<string, RoutePoint[]> }
      >(),
  );
  const layout = useMemo(
    () =>
      buildCanvasLayout(structure, {
        nodeSizes: measuredSizes,
        dragPositions,
        columnShift,
        routeBoundsCache,
      }),
    [structure, measuredSizes, dragPositions, columnShift, routeBoundsCache],
  );
  const [scenarioRoutingCache] = useState(
    () =>
      new Map<
        string,
        {
          signature: string;
          obstacleRects: RouteObstacle[];
          bounds: RouteBounds;
          entries: Map<string, CanvasHandleNode>;
          routes: Map<string, RoutePoint[]>;
          gaps: Map<string, RouteCrossingGap[]>;
        }
      >(),
  );
  const [outerRoutingCache] = useState(
    () =>
      new Map<
        string,
        {
          signature: string;
          obstacleRects: RouteObstacle[];
          routes: Map<string, RoutePoint[]>;
          gaps: Map<string, RouteCrossingGap[]>;
        }
      >(),
  );
  const [edgeDataCache] = useState(
    () => new Map<string, { key: string; data: ScenarioEdgeData }>(),
  );
  const [edgeObjectCache] = useState(() => new Map<string, Edge>());
  const deleteConnectionRef = useRef(onDeleteConnection);
  useEffect(() => {
    deleteConnectionRef.current = onDeleteConnection;
  }, [onDeleteConnection]);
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
  // React Flow also reports selection changes for UI-owned nodes (the system
  // start and the add-entry node) that never appear in the structure, so the
  // ids cannot be filtered at selection time. Pruning is tied to the structure
  // signature instead: within one structure the stored ids stay untouched, and
  // the first render after the structure changes drops the ids it lost.
  const presentSignature = useMemo(() => [...presentIds].sort().join("|"), [presentIds]);
  const [selectionState, setSelectionState] = useState<{
    signature: string;
    ids: ReadonlySet<string>;
  }>(() => ({ signature: presentSignature, ids: new Set() }));
  const presentStateRef = useRef({ signature: presentSignature, ids: presentIds });
  useEffect(() => {
    presentStateRef.current = { signature: presentSignature, ids: presentIds };
  });
  const selectedIds = useMemo(
    () =>
      selectionState.signature === presentSignature
        ? selectionState.ids
        : new Set([...selectionState.ids].filter((id) => presentIds.has(id))),
    [selectionState, presentSignature, presentIds],
  );
  // Stable setter: the structure values are read from the ref at call time, so
  // effects and keyboard handlers can call it without re-subscribing.
  const setSelectedIds = useCallback(
    (
      next: ReadonlySet<string> | ((previous: ReadonlySet<string>) => ReadonlySet<string>),
    ): void => {
      setSelectionState((previous) => {
        const present = presentStateRef.current;
        const base =
          previous.signature === present.signature
            ? previous.ids
            : new Set([...previous.ids].filter((id) => present.ids.has(id)));
        return {
          signature: present.signature,
          ids: typeof next === "function" ? next(base) : next,
        };
      });
    },
    [],
  );
  const [reconnectId, setReconnectId] = useState<string | null>(null);
  const [removedOpen, setRemovedOpen] = useState(false);
  // Session view state: never persisted, reset on every mount (ticket 09).
  const [currentScenarioId, setCurrentScenarioId] = useState<string | null>(null);
  // Ctrl or the middle button temporarily turns any canvas drag into panning;
  // there is no stored select/pan tool mode any more (ticket 07, ticket 05).
  const ctrlHeld = useCtrlHeld();
  const [panning, setPanning] = useState(false);
  const panSession = useRef<{
    startPointer: CanvasPanPoint;
    viewport: CanvasPanViewport;
    trigger: "ctrl" | "middle";
    active: boolean;
  } | null>(null);
  const panListeners = useRef<{
    move: (event: PointerEvent) => void;
    end: (event: PointerEvent) => void;
  } | null>(null);
  const suppressCanvasClick = useRef(false);
  const endPanRef = useRef<() => void>(() => {});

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

  function applyPan(event: PointerEvent): void {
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
      setPanning(true);
    }
    event.preventDefault();
    clearNativeTextSelection();
    flow.setViewport(panViewport(session.viewport, session.startPointer, currentPointer));
  }

  function endPan(): void {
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
      if (session.trigger === "ctrl") {
        suppressCanvasClick.current = true;
      }
    }
    setPanning(false);
  }

  function handlePanEnd(event: PointerEvent): void {
    applyPan(event);
    endPan();
  }

  function handleCanvasPointerDownCapture(event: ReactPointerEvent<HTMLDivElement>): void {
    suppressCanvasClick.current = false;
    if (panSession.current !== null) {
      return;
    }
    const middle = event.button === 1;
    if (!middle && !(ctrlHeld && event.button === 0)) {
      return;
    }
    if (middle) {
      // Do not start node drags, selection, text selection or autoscroll; the
      // window listeners below still receive the gesture.
      event.preventDefault();
      event.stopPropagation();
    }
    const listeners = { move: applyPan, end: handlePanEnd };
    panListeners.current = listeners;
    panSession.current = {
      startPointer: { x: event.clientX, y: event.clientY },
      viewport: flow.getViewport(),
      trigger: middle ? "middle" : "ctrl",
      active: false,
    };
    window.addEventListener("pointermove", listeners.move, { passive: false });
    window.addEventListener("pointerup", listeners.end);
    window.addEventListener("pointercancel", listeners.end);
  }

  function handleCanvasMouseDownCapture(event: ReactMouseEvent<HTMLDivElement>): void {
    if (event.button !== 1) {
      return;
    }
    // Middle-button autoscroll starts on mousedown; data URL images and text
    // editors must not win the gesture either.
    event.preventDefault();
    event.stopPropagation();
  }

  function handleCanvasAuxClickCapture(event: ReactMouseEvent<HTMLDivElement>): void {
    if (event.button !== 1) {
      return;
    }
    // X11 middle-click paste fires on auxclick; a pan is not a paste.
    event.preventDefault();
    event.stopPropagation();
  }

  function handleCanvasDragStartCapture(event: ReactDragEvent<HTMLDivElement>): void {
    if (!ctrlHeld && panSession.current === null) {
      return;
    }
    // Ctrl+drag and middle-drag pan even across images and selected text;
    // native drag must not win.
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

  useEffect(() => {
    endPanRef.current = endPan;
  });

  useEffect(() => {
    if (!ctrlHeld && panSession.current?.trigger === "ctrl") {
      endPanRef.current();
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

  const pathByScenario = useMemo(
    () =>
      new Map(
        structure.scenarios.map((scenario) => [
          scenario.scenario_id,
          computeScenarioPath(scenario),
        ]),
      ),
    [structure],
  );

  const figureNumbersMap = useMemo(
    () => figureNumbers(structure, testItemId),
    [structure, testItemId],
  );
  const figureOptions = useMemo(
    () => buildFigureOptions(structure, figureNumbersMap, t),
    [structure, figureNumbersMap, t],
  );
  const unresolvedFigureIds = useMemo(() => collectUnresolvedFigureIds(structure), [structure]);
  const figureContext = useMemo<FigureContext>(
    () => ({
      ...figureActions,
      numbers: figureNumbersMap,
      options: figureOptions,
      unresolved: unresolvedFigureIds,
    }),
    [figureActions, figureNumbersMap, figureOptions, unresolvedFigureIds],
  );

  const commonFieldContext = useMemo(
    () => buildCommonFieldContext(commonFields, commonFieldValues),
    [commonFields, commonFieldValues],
  );
  const scenarioFieldContexts = useMemo(() => {
    const contexts = new Map<string, FieldRenderContext>();
    for (const scenario of structure.scenarios) {
      contexts.set(
        scenario.scenario_id,
        buildScenarioFieldContext(scenario, commonFields, commonFieldValues),
      );
    }
    return contexts;
  }, [structure, commonFields, commonFieldValues]);

  const problemModel = useMemo(() => buildProblemModel(flowProblems, t), [flowProblems, t]);
  const menuItemsModel = useMemo(() => buildMenuItemsModel(structure, t), [structure, t]);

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
  }, [setSelectedIds]);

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
  }, [locateRequest, setSelectedIds]);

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
          scenario === undefined ? 0 : (layout.scenarios[scenario.scenario_id]?.y ?? 0);
        positions[change.id] = {
          x: clampScenarioNodeX(structure, change.position.x, { nodeSizes: measuredSizes }),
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

  /** Node data is rebuilt only when its inputs change, never per drag frame. */
  const nodeData = useMemo<CanvasNodeDataMaps>(() => {
    const moveScenario = (scenarioId: string, offset: number): void => {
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
    };
    const handleMenuAdd = (
      scenarioId: string,
      sourceId: string,
      key: string,
      sourceOptionId: string | null,
    ): void => {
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

    const steps = new Map<string, StepData>();
    structure.common_steps.forEach((step, index) => {
      const id = step.node_id;
      steps.set(id, {
        index,
        text: step.text,
        blocked: commandsBlocked,
        textBlocked: locked,
        nodeId: id,
        onResizeWidth: (next, commit) => changeNodeWidth(id, next, commit),
        errors: problemModel.nodeProblems.get(id) ?? EMPTY_ERRORS,
        onEdit: (text) => onEditText(id, text),
        onCommit: onCommitText,
        onAddNext: onAddCommonStep,
        onDelete: () => onDeleteCommonStep(id),
        fieldContext: commonFieldContext,
        figureContext,
        figureTarget: { scenarioId: null, nodeId: id },
        figureGroups: step.figure_groups ?? EMPTY_FIGURE_GROUPS,
        onFieldValueInput,
        onFieldValueCommit,
        onCreateField,
      });
    });

    const scenarios = new Map<string, ScenarioData>();
    const operations = new Map<string, OperationData>();
    const results = new Map<string, ResultData>();
    const decisions = new Map<string, DecisionData>();
    const order = participatingScenarios(structure.scenarios);
    const orderIndexById = new Map(order.map((entry, index) => [entry.scenario_id, index]));

    structure.scenarios.forEach((scenario, index) => {
      if (scenario.excluded) {
        return;
      }
      const scenarioId = scenario.scenario_id;
      const fieldContext = scenarioFieldContexts.get(scenarioId) ?? commonFieldContext;
      scenarios.set(scenarioId, {
        index,
        name: scenario.name,
        hasNodes: scenario.nodes.length > 0,
        blocked: commandsBlocked,
        textBlocked: locked,
        fieldError: fieldErrors[`scenarios.${index}.name`] ?? null,
        errors: problemModel.scenarioProblems.get(scenarioId) ?? EMPTY_ERRORS,
        orderIndex: orderIndexById.get(scenarioId) ?? 0,
        orderCount: order.length,
        onRename: (name) => onRenameScenario(scenarioId, name),
        onCommitRename: onCommitScenarioRename,
        onAddFirstStep: () => onAddFirstStep(scenarioId),
        onExclude: () => onExcludeScenario(scenarioId),
        onDelete: () => onDeleteScenario(scenarioId),
        onMoveUp: () => moveScenario(scenarioId, -1),
        onMoveDown: () => moveScenario(scenarioId, 1),
      });

      const scenarioPath = pathByScenario.get(scenarioId) ?? EMPTY_SCENARIO_PATH;
      scenario.nodes.forEach((node) => {
        const id = node.node_id;
        const pathState: PathState = scenarioPath.nodes[id] ?? "inactive";
        const errors = problemModel.nodeProblems.get(id) ?? EMPTY_ERRORS;
        if (node.kind === "result") {
          results.set(id, {
            text: node.text,
            blocked: commandsBlocked,
            textBlocked: locked,
            nodeId: id,
            onResizeWidth: (next, commit) => changeNodeWidth(id, next, commit),
            resultType: node.result_type ?? null,
            pathState,
            errors,
            onEdit: (text) => onEditText(id, text),
            onCommit: onCommitText,
            onDelete: () => onDeleteNode(scenarioId, id),
            fieldContext,
            onFieldValueInput,
            onFieldValueCommit,
            onCreateField,
          });
        } else if (node.kind === "decision") {
          decisions.set(id, {
            nodeId: id,
            onResizeWidth: (next, commit) => changeNodeWidth(id, next, commit),
            question: node.question ?? "",
            options: node.options ?? EMPTY_DECISION_OPTIONS,
            answer: scenario.answers[id] ?? null,
            pathState,
            errors,
            blocked: commandsBlocked,
            textBlocked: locked,
            onEditQuestion: (value) => onEditQuestion(id, value),
            onEditOption: (optionId, value) => onEditOption(id, optionId, value),
            onCommit: onCommitText,
            onAnswer: (optionId) => onAnswer(scenarioId, id, optionId),
            onAddOption: () => onAddOption(scenarioId, id),
            onDeleteOption: (optionId) => onDeleteOption(scenarioId, id, optionId),
            onReorderOption: (fromIndex, toIndex) =>
              onReorderOption(scenarioId, id, fromIndex, toIndex),
            optionMenuItems: (optionId) =>
              menuItemsModel.get(menuKey(scenarioId, id, optionId)) ?? EMPTY_MENU_ITEMS,
            onAddOptionNode: (optionId, key) => handleMenuAdd(scenarioId, id, key, optionId),
            onDelete: () => onDeleteNode(scenarioId, id),
          });
        } else {
          operations.set(id, {
            text: node.text,
            blocked: commandsBlocked,
            textBlocked: locked,
            nodeId: id,
            onResizeWidth: (next, commit) => changeNodeWidth(id, next, commit),
            isEntry: scenario.nodes[0]?.node_id === id,
            pathState,
            errors,
            menuItems: menuItemsModel.get(menuKey(scenarioId, id, null)) ?? EMPTY_MENU_ITEMS,
            onAdd: (key) => handleMenuAdd(scenarioId, id, key, null),
            onEdit: (text) => onEditText(id, text),
            onCommit: onCommitText,
            onDelete: () => onDeleteNode(scenarioId, id),
            fieldContext,
            figureContext,
            figureTarget: { scenarioId, nodeId: id },
            figureGroups: node.figure_groups ?? EMPTY_FIGURE_GROUPS,
            onFieldValueInput,
            onFieldValueCommit,
            onCreateField,
          });
        }
      });
    });

    return {
      steps,
      operations,
      results,
      decisions,
      scenarios,
      final: { result: judgment.result, missing: judgment.missing },
      addEntry: { blocked: commandsBlocked, onAdd: onAddCommonStep },
    };
  }, [
    structure,
    judgment,
    fieldErrors,
    commandsBlocked,
    locked,
    pathByScenario,
    figureContext,
    commonFieldContext,
    scenarioFieldContexts,
    problemModel,
    menuItemsModel,
    changeNodeWidth,
    onEditText,
    onCommitText,
    onFieldValueInput,
    onFieldValueCommit,
    onCreateField,
    onAddCommonStep,
    onDeleteCommonStep,
    onAddFirstStep,
    onAddNode,
    onEditQuestion,
    onEditOption,
    onAddOption,
    onDeleteOption,
    onReorderOption,
    onAnswer,
    onDeleteNode,
    onRenameScenario,
    onCommitScenarioRename,
    onExcludeScenario,
    onDeleteScenario,
    onReorderScenarios,
  ]);

  // A node object survives every render whose render-significant values are
  // unchanged. The cache lives on the component instance (lazy state, never
  // set), so React Flow can keep internal node identity between drag frames.
  const [nodeCache] = useState(() => new Map<string, CanvasFlowNode>());
  const nodes: CanvasFlowNode[] = [];
  const pushNode = (candidate: CanvasFlowNode): void => {
    const previous = nodeCache.get(candidate.id);
    if (previous !== undefined && sameNodeRender(previous, candidate)) {
      nodes.push(previous);
      return;
    }
    nodeCache.set(candidate.id, candidate);
    nodes.push(candidate);
  };

  pushNode({
    id: SYSTEM_START_ID,
    type: "systemStart",
    position: layout.start,
    data: EMPTY_START_DATA,
    zIndex: 1,
    deletable: false,
    draggable: false,
    selectable: false,
    width: CANVAS_LAYOUT.start.width,
    height: CANVAS_LAYOUT.start.height,
    style: { width: CANVAS_LAYOUT.start.width, height: CANVAS_LAYOUT.start.height },
  });
  structure.common_steps.forEach((step) => {
    const id = step.node_id;
    const data = nodeData.steps.get(id);
    if (data === undefined) {
      return;
    }
    const width = resizeWidthOf(step);
    pushNode({
      id,
      type: "commonStep",
      position: dragPositions[id] ?? layout.steps[id] ?? { x: 0, y: 0 },
      selected: selectedIds.has(id),
      data,
      zIndex: 1,
      width,
      // 共用步驟排成固定線性列，位置由 buildCanvasLayout 依順序算出；拖曳
      // 只會讓節點暫時移動後又回首，因此不提供拖曳（票 35 後續回報）。
      draggable: false,
      // US78: 高度依內容增高。initialHeight 只是量測前的預估值，
      // React Flow 量測到實際高度後會以 dimension change 回報（ticket 27）。
      initialHeight: CANVAS_LAYOUT.step.height + figureBlockHeight(step),
      measured: measuredSizes[id],
      style: { width },
    });
  });
  if (structure.common_steps.length === 0) {
    pushNode({
      id: ADD_COMMON_STEP_ID,
      type: "addCommonStepEntry",
      position: layout.addCommonStep,
      data: nodeData.addEntry,
      zIndex: 1,
      deletable: false,
      draggable: false,
      width: CANVAS_LAYOUT.addEntry.width,
      height: CANVAS_LAYOUT.addEntry.height,
      style: { width: CANVAS_LAYOUT.addEntry.width, height: CANVAS_LAYOUT.addEntry.height },
    });
  }
  structure.scenarios.forEach((scenario) => {
    if (scenario.excluded) {
      return;
    }
    const scenarioId = scenario.scenario_id;
    const frameData = nodeData.scenarios.get(scenarioId);
    if (frameData === undefined) {
      return;
    }
    const frameWidth = layout.scenarioSizes[scenarioId]?.width ?? CANVAS_LAYOUT.scenario.width;
    const frameHeight = layout.scenarioSizes[scenarioId]?.height ?? CANVAS_LAYOUT.scenario.height;
    pushNode({
      id: scenarioId,
      type: "scenarioFrame",
      position: layout.scenarios[scenarioId] ?? { x: 0, y: 0 },
      draggable: false,
      selectable: false,
      data: frameData,
      zIndex: 0,
      deletable: false,
      width: frameWidth,
      height: frameHeight,
      style: {
        width: frameWidth,
        height: frameHeight,
        // React Flow writes pointer-events inline on the node wrapper; this
        // node style is the only way to let blank frame space reach the pane.
        pointerEvents: "none",
      },
    });

    const scenarioPath = pathByScenario.get(scenarioId) ?? EMPTY_SCENARIO_PATH;

    scenario.nodes.forEach((node) => {
      const id = node.node_id;
      const width = resizeWidthOf(node);
      const size = nodeSize(node.kind, node.options?.length ?? 0, figureBlockHeight(node), width);
      const pathState: PathState = scenarioPath.nodes[id] ?? "inactive";
      const base = {
        id,
        position: dragPositions[id] ?? layout.operations[id] ?? { x: 0, y: 0 },
        selected: selectedIds.has(id),
        className: `inspection-path--${pathState}`,
        zIndex: 1,
        // US78: 高度依內容增高。寬度使用儲存值或該種類預設；高度只在量測前
        // 用 initialHeight 估算，量測後由 React Flow 回報的 dimension change
        // 接管，情境框再依實測值擴張（ticket 27、ticket 04）。
        width: size.width,
        initialHeight: size.height,
        measured: measuredSizes[id],
        style: { width: size.width },
      };
      if (node.kind === "result") {
        const data = nodeData.results.get(id);
        if (data === undefined) {
          return;
        }
        pushNode({ ...base, type: "result", data });
      } else if (node.kind === "decision") {
        const data = nodeData.decisions.get(id);
        if (data === undefined) {
          return;
        }
        pushNode({ ...base, type: "decision", data });
      } else {
        const data = nodeData.operations.get(id);
        if (data === undefined) {
          return;
        }
        pushNode({ ...base, type: "operation", data });
      }
    });
  });
  pushNode({
    id: SYSTEM_FINAL_ID,
    type: "systemFinal",
    position: layout.final,
    data: nodeData.final,
    zIndex: 1,
    deletable: false,
    draggable: false,
    selectable: false,
    width: CANVAS_LAYOUT.final.width,
    height: CANVAS_LAYOUT.final.height,
    style: { width: CANVAS_LAYOUT.final.width, height: CANVAS_LAYOUT.final.height },
  });

  const edges = useMemo<Edge[]>(() => {
    const cardSizeOf = (node: InspectionCanvasNode): CanvasSize => {
      const measured = measuredSizes[node.node_id];
      const width = resizeDrag?.nodeId === node.node_id ? resizeDrag.width : nodeWidth(node);
      if (measured !== undefined && measured.height > 0) {
        return { width, height: measured.height };
      }
      return nodeSize(node.kind, node.options?.length ?? 0, figureBlockHeight(node), width);
    };

    const stepSizeOf = (step: InspectionCanvasNode): CanvasSize => {
      const measured = measuredSizes[step.node_id];
      return {
        width: measured?.width ?? nodeWidth(step),
        height: measured?.height ?? CANVAS_LAYOUT.step.height + figureBlockHeight(step),
      };
    };

    /** Routing cards and frame content bounds of one scenario, cached by geometry.

      A drag only changes one scenario; every other scenario keeps the same
      obstacle array and bounds object, so its edges keep their data identity.
      */
    const scenarioRoutingFor = (
      scenario: CanvasScenario,
    ): {
      signature: string;
      obstacleRects: RouteObstacle[];
      bounds: RouteBounds;
      entries: Map<string, CanvasHandleNode>;
      routes: Map<string, RoutePoint[]>;
      gaps: Map<string, RouteCrossingGap[]>;
    } | null => {
      const scenarioId = scenario.scenario_id;
      const origin = layout.scenarios[scenarioId];
      const size = layout.scenarioSizes[scenarioId];
      if (origin === undefined || size === undefined) {
        return null;
      }
      const entries: Array<CanvasHandleNode & { id: string }> = scenario.nodes.flatMap((node) => {
        const position = layout.operations[node.node_id];
        if (position === undefined) {
          return [];
        }
        return [
          {
            id: node.node_id,
            position,
            size: cardSizeOf(node),
            optionIds: node.options?.map((option) => option.option_id),
          },
        ];
      });
      const signature = geometrySignature(entries, scenario.connections, [
        origin.x,
        origin.y,
        size.width,
        size.height,
      ]);
      const cached = scenarioRoutingCache.get(scenarioId);
      if (cached !== undefined && cached.signature === signature) {
        return cached;
      }
      const obstacleRects = entries.map((entry) => ({
        id: entry.id,
        rect: scenarioNodeRect(entry),
      }));
      const bounds: RouteBounds = {
        left: origin.x + CANVAS_LAYOUT.routeContentLeft,
        top: origin.y + SCENARIO_CONTENT_TOP,
        right: origin.x + size.width - CANVAS_LAYOUT.routeContentLeft,
        bottom: origin.y + size.height - CANVAS_LAYOUT.routeContentLeft,
      };
      const entriesById = new Map(entries.map((entry) => [entry.id, entry]));
      // Layout already routed this frame to size it; translate those frame-relative
      // points instead of running the same multi-edge pass a second time.
      const routes = new Map<string, RoutePoint[]>();
      const relativeRoutes = layout.scenarioRoutes[scenarioId];
      if (relativeRoutes !== undefined) {
        for (const [connectionId, points] of relativeRoutes) {
          routes.set(
            connectionId,
            points.map((point) => ({ x: origin.x + point.x, y: origin.y + point.y })),
          );
        }
      }
      const value = {
        signature,
        obstacleRects,
        bounds,
        entries: entriesById,
        routes,
        gaps: groupRouteCrossingGaps([...routes].map(([id, points]) => ({ id, points }))),
      };
      scenarioRoutingCache.set(scenarioId, value);
      return value;
    };

    /** Outer edges avoid common-step cards and every frame except their own. */
    const startNode: CanvasHandleNode = {
      position: layout.start,
      size: CANVAS_LAYOUT.start,
    };
    const finalNode: CanvasHandleNode = {
      position: layout.final,
      size: CANVAS_LAYOUT.final,
    };
    const stepNodes = structure.common_steps.flatMap((step) => {
      const position = layout.steps[step.node_id];
      if (position === undefined) {
        return [];
      }
      return [
        {
          id: step.node_id,
          position,
          size: stepSizeOf(step),
        } satisfies CanvasHandleNode & { id: string },
      ];
    });
    const frameNodes = participatingScenarios(structure.scenarios).flatMap((scenario) => {
      const position = layout.scenarios[scenario.scenario_id];
      const size = layout.scenarioSizes[scenario.scenario_id];
      if (position === undefined || size === undefined) {
        return [];
      }
      return [
        {
          id: scenario.scenario_id,
          position,
          size,
        } satisfies CanvasHandleNode & { id: string },
      ];
    });
    const nodeById = new Map<string, CanvasHandleNode>([
      [SYSTEM_START_ID, startNode],
      [SYSTEM_FINAL_ID, finalNode],
      ...stepNodes.map((entry) => [entry.id, entry] as const),
      ...frameNodes.map((entry) => [entry.id, entry] as const),
    ]);
    const frameRects: Record<string, RouteRect> = {};
    for (const frame of frameNodes) {
      frameRects[frame.id] = scenarioNodeRect(frame);
    }
    const stepRects: Record<string, RouteRect> = {};
    for (const step of stepNodes) {
      stepRects[step.id] = scenarioNodeRect(step);
    }
    const systemRects: Record<string, RouteRect> = {
      [SYSTEM_START_ID]: scenarioNodeRect(startNode),
      [SYSTEM_FINAL_ID]: scenarioNodeRect(finalNode),
    };
    const outerObstacles: RouteObstacle[] = [...stepNodes, ...frameNodes].map((entry) => ({
      id: entry.id,
      rect: scenarioNodeRect(entry),
    }));
    const outerEdges = buildCanvasEdges(structure);
    const outerSignature = [
      ...Object.keys(stepRects)
        .sort()
        .map((id) => rectGeometryKey(id, stepRects[id]!)),
      ...Object.keys(frameRects)
        .sort()
        .map((id) => rectGeometryKey(id, frameRects[id]!)),
      ...Object.keys(systemRects)
        .sort()
        .map((id) => rectGeometryKey(id, systemRects[id]!)),
      ...outerEdges.map((edge) => `${edge.id}:${edge.source}>${edge.target}`),
    ].join("|");
    const cachedOuter = outerRoutingCache.get("outer");
    let outerRoutes: Map<string, RoutePoint[]>;
    let outerRouteGaps: Map<string, RouteCrossingGap[]>;
    let outerObstacleRects = outerObstacles;
    if (cachedOuter !== undefined && cachedOuter.signature === outerSignature) {
      outerRoutes = cachedOuter.routes;
      outerRouteGaps = cachedOuter.gaps;
      outerObstacleRects = cachedOuter.obstacleRects;
    } else {
      const requests: OrthogonalRouteRequest[] = [];
      for (const edge of outerEdges) {
        const sourceNode = nodeById.get(edge.source);
        const targetNode = nodeById.get(edge.target);
        if (sourceNode === undefined || targetNode === undefined) {
          continue;
        }
        requests.push({
          id: edge.id,
          source: { point: canvasHandlePoint(sourceNode, "right"), side: "right" },
          target: { point: canvasHandlePoint(targetNode, "left"), side: "left" },
          obstacles: outerObstacles
            .filter((entry) => entry.id !== edge.source && entry.id !== edge.target)
            .map((entry) => entry.rect),
        });
      }
      outerRoutes = new Map(
        routeOrthogonalPaths(requests).map((route) => [route.id, route.points] as const),
      );
      outerRouteGaps = groupRouteCrossingGaps(
        [...outerRoutes].map(([id, points]) => ({ id, points })),
      );
      outerRoutingCache.set("outer", {
        signature: outerSignature,
        obstacleRects: outerObstacleRects,
        routes: outerRoutes,
        gaps: outerRouteGaps,
      });
    }

    const edgeDataFor = (
      edgeId: string,
      key: string,
      create: () => ScenarioEdgeData,
    ): ScenarioEdgeData => {
      const cached = edgeDataCache.get(edgeId);
      if (cached !== undefined && cached.key === key) {
        return cached.data;
      }
      const data = create();
      edgeDataCache.set(edgeId, { key, data });
      return data;
    };

    const nextEdges: Edge[] = [];
    const pushEdge = (candidate: Edge): void => {
      const previous = edgeObjectCache.get(candidate.id);
      if (previous !== undefined && sameEdgeRender(previous, candidate)) {
        nextEdges.push(previous);
        return;
      }
      edgeObjectCache.set(candidate.id, candidate);
      nextEdges.push(candidate);
    };

    for (const edge of outerEdges) {
      const sourceNode = nodeById.get(edge.source);
      const targetNode = nodeById.get(edge.target);
      const sourcePoint =
        sourceNode === undefined ? undefined : canvasHandlePoint(sourceNode, "right");
      const targetPoint =
        targetNode === undefined ? undefined : canvasHandlePoint(targetNode, "left");
      const routePoints = outerRoutes.get(edge.id);
      const routeGaps = outerRouteGaps.get(edge.id);
      const data = edgeDataFor(
        `outer:${edge.id}`,
        `${routePoints === undefined ? `fallback:${sourcePoint?.x},${sourcePoint?.y},${targetPoint?.x},${targetPoint?.y}` : routePointsKey(routePoints)}|gaps:${routeGapsKey(routeGaps)}`,
        () => ({
          obstacleRects: outerObstacleRects,
          sourcePoint,
          targetPoint,
          sourceSide: "right",
          targetSide: "left",
          routePoints,
          routeGaps,
        }),
      );
      pushEdge({
        id: edge.id,
        source: edge.source,
        target: edge.target,
        type: "scenarioFlow",
        deletable: false,
        markerEnd: ARROW_MARKER,
        data,
      });
    }
    for (const scenario of structure.scenarios) {
      if (scenario.excluded) {
        continue;
      }
      const scenarioPath = pathByScenario.get(scenario.scenario_id) ?? EMPTY_SCENARIO_PATH;
      const routing = scenarioRoutingFor(scenario);
      if (routing === null) {
        continue;
      }
      const scenarioId = scenario.scenario_id;
      for (const edge of buildInnerEdges(scenario)) {
        const id = edge.id;
        const hasProblem = problemModel.problemEdgeIds.has(id);
        const optionId = edge.sourceHandle.startsWith("option:")
          ? edge.sourceHandle.slice("option:".length)
          : null;
        const sourceEntry = routing.entries.get(edge.source);
        const targetEntry = routing.entries.get(edge.target);
        const routePoints = routing.routes.get(id);
        const routeGaps = routing.gaps.get(id);
        const data = edgeDataFor(
          id,
          `${routePoints === undefined ? routing.signature : routePointsKey(routePoints)}|${hasProblem ? "problem" : "ok"}|gaps:${routeGapsKey(routeGaps)}`,
          () => ({
            onDelete: () => deleteConnectionRef.current(scenarioId, id),
            hasProblem,
            obstacleRects: routing.obstacleRects,
            bounds: routing.bounds,
            sourcePoint:
              sourceEntry === undefined
                ? undefined
                : canvasHandlePoint(sourceEntry, "right", optionId),
            targetPoint:
              targetEntry === undefined ? undefined : canvasHandlePoint(targetEntry, "left"),
            sourceSide: "right",
            targetSide: "left",
            routePoints,
            routeGaps,
          }),
        );
        pushEdge({
          id,
          source: edge.source,
          target: edge.target,
          sourceHandle: edge.sourceHandle,
          targetHandle: edge.targetHandle,
          type: "scenarioFlow",
          className: `inspection-path--${scenarioPath.edges[id] ?? "inactive"}${hasProblem ? " inspection-path--error" : ""}`,
          selected: selectedIds.has(id),
          reconnectable: !locked,
          markerEnd: ARROW_MARKER,
          data,
        });
      }
    }
    return nextEdges;
  }, [
    structure,
    layout,
    pathByScenario,
    problemModel,
    selectedIds,
    locked,
    measuredSizes,
    resizeDrag,
    scenarioRoutingCache,
    outerRoutingCache,
    edgeDataCache,
    edgeObjectCache,
  ]);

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
        className={`inspection-work-canvas__flow${ctrlHeld ? " inspection-work-canvas__flow--ctrl" : ""}${panning ? " inspection-work-canvas__flow--panning" : ""}`}
        onPointerDownCapture={handleCanvasPointerDownCapture}
        onMouseDownCapture={handleCanvasMouseDownCapture}
        onAuxClickCapture={handleCanvasAuxClickCapture}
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
        workProblems={workProblems}
        structure={structure}
        fields={fields}
        workProblemsExpanded={workProblemsExpanded}
        onToggleWorkProblems={onToggleWorkProblems}
        onLocateWorkProblem={onLocateWorkProblem}
        onCompleteInspection={onCompleteInspection}
        completionBlocked={completionBlocked}
        locked={locked}
        onReopenInspection={onReopenInspection}
        uploadWarning={uploadWarning}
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
