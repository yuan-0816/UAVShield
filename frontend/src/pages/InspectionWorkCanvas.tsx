import {
  Handle,
  MarkerType,
  Panel,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
} from "@xyflow/react";
import type { Edge, Node, NodeProps, NodeTypes } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { Alert, Button, Input } from "antd";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";

import {
  ADD_COMMON_STEP_ID,
  buildCanvasEdges,
  buildCanvasLayout,
  CANVAS_LAYOUT,
  SYSTEM_FINAL_ID,
  SYSTEM_START_ID,
  type WorkStructure,
} from "./inspectionCanvasLayout";

type StartData = Record<string, never>;
type FinalData = Record<string, never>;

type StepData = {
  index: number;
  text: string;
  blocked: boolean;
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
};

type OperationData = {
  text: string;
};

type AddEntryData = {
  blocked: boolean;
  onAdd: () => void;
};

type StartFlowNode = Node<StartData, "systemStart">;
type StepFlowNode = Node<StepData, "commonStep">;
type ScenarioFlowNode = Node<ScenarioData, "scenarioFrame">;
type OperationFlowNode = Node<OperationData, "operation">;
type FinalFlowNode = Node<FinalData, "systemFinal">;
type AddEntryFlowNode = Node<AddEntryData, "addCommonStepEntry">;

type CanvasFlowNode =
  | StartFlowNode
  | StepFlowNode
  | ScenarioFlowNode
  | OperationFlowNode
  | FinalFlowNode
  | AddEntryFlowNode;

function StartNode() {
  const { t } = useTranslation();
  return (
    <div className="inspection-canvas-node inspection-canvas-node--start">
      <span>{t("inspectionWork.canvas.start")}</span>
      <Handle type="source" position={Position.Right} />
    </div>
  );
}

function FinalNode() {
  const { t } = useTranslation();
  return (
    <div className="inspection-canvas-node inspection-canvas-node--final">
      <Handle type="target" position={Position.Left} />
      <span>{t("inspectionWork.canvas.finalResult")}</span>
    </div>
  );
}

function CommonStepNode({ data }: NodeProps<StepFlowNode>) {
  const { t } = useTranslation();
  return (
    <div className="inspection-canvas-node inspection-canvas-node--step nodrag nopan">
      <span className="inspection-canvas-node__label">
        {`${t("inspectionWork.canvas.commonStep")} ${data.index + 1}`}
      </span>
      {data.text !== "" && <p className="inspection-canvas-node__text">{data.text}</p>}
      <div className="inspection-canvas-node__actions">
        <Button size="small" disabled={data.blocked} onClick={data.onAddNext}>
          {t("inspectionWork.canvas.addNextCommonStep")}
        </Button>
        <Button size="small" danger disabled={data.blocked} onClick={data.onDelete}>
          {t("inspectionWork.canvas.deleteCommonStep")}
        </Button>
      </div>
      <Handle type="target" position={Position.Left} />
      <Handle type="source" position={Position.Right} />
    </div>
  );
}

function ScenarioFrameNode({ data }: NodeProps<ScenarioFlowNode>) {
  const { t } = useTranslation();
  return (
    <div className="inspection-canvas-scenario nodrag nopan">
      <div className="inspection-canvas-scenario__header">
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
      <Handle type="target" position={Position.Left} />
      <Handle type="source" position={Position.Right} />
    </div>
  );
}

function OperationNode({ data }: NodeProps<OperationFlowNode>) {
  const { t } = useTranslation();
  return (
    <div className="inspection-canvas-node inspection-canvas-node--operation nodrag nopan">
      <span>{data.text !== "" ? data.text : t("inspectionWork.canvas.operationNode")}</span>
      <Handle type="target" position={Position.Left} />
      <Handle type="source" position={Position.Right} />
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

const nodeTypes: NodeTypes = {
  systemStart: StartNode,
  commonStep: CommonStepNode,
  scenarioFrame: ScenarioFrameNode,
  operation: OperationNode,
  systemFinal: FinalNode,
  addCommonStepEntry: AddCommonStepEntryNode,
};

export type InspectionWorkCanvasProps = {
  structure: WorkStructure;
  /** Validation issues keyed by backend field path, e.g. scenarios.0.name. */
  fieldErrors: Record<string, string>;
  commandError: string | null;
  commandsBlocked: boolean;
  focusScenarioId: string | null;
  onDismissCommandError: () => void;
  onAddScenario: () => void;
  onRenameScenario: (scenarioId: string, name: string) => void;
  onCommitScenarioRename: () => void;
  onAddCommonStep: () => void;
  onDeleteCommonStep: (nodeId: string) => void;
  onAddFirstStep: (scenarioId: string) => void;
};

export function InspectionWorkCanvas(props: InspectionWorkCanvasProps) {
  return (
    <ReactFlowProvider>
      <CanvasFlow {...props} />
    </ReactFlowProvider>
  );
}

function CanvasFlow({
  structure,
  fieldErrors,
  commandError,
  commandsBlocked,
  focusScenarioId,
  onDismissCommandError,
  onAddScenario,
  onRenameScenario,
  onCommitScenarioRename,
  onAddCommonStep,
  onDeleteCommonStep,
  onAddFirstStep,
}: InspectionWorkCanvasProps) {
  const { t } = useTranslation();
  const flow = useReactFlow();
  const layout = buildCanvasLayout(structure);

  useEffect(() => {
    if (focusScenarioId === null) {
      return;
    }
    void flow.fitView({ nodes: [{ id: focusScenarioId }], padding: 0.4, duration: 200 });
  }, [focusScenarioId, flow]);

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
    nodes.push({
      id: step.node_id,
      type: "commonStep",
      position: layout.steps[step.node_id] ?? { x: 0, y: 0 },
      data: {
        index,
        text: step.text,
        blocked: commandsBlocked,
        onAddNext: onAddCommonStep,
        onDelete: () => onDeleteCommonStep(step.node_id),
      },
      zIndex: 1,
      draggable: false,
      width: CANVAS_LAYOUT.step.width,
      height: CANVAS_LAYOUT.step.height,
      style: { width: CANVAS_LAYOUT.step.width, height: CANVAS_LAYOUT.step.height },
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
    nodes.push({
      id: scenario.scenario_id,
      type: "scenarioFrame",
      position: layout.scenarios[scenario.scenario_id] ?? { x: 0, y: 0 },
      data: {
        index,
        name: scenario.name,
        hasNodes: scenario.nodes.length > 0,
        blocked: commandsBlocked,
        fieldError: fieldErrors[`scenarios.${index}.name`] ?? null,
        onRename: (name: string) => onRenameScenario(scenario.scenario_id, name),
        onCommitRename: onCommitScenarioRename,
        onAddFirstStep: () => onAddFirstStep(scenario.scenario_id),
      },
      zIndex: 0,
      deletable: false,
      draggable: false,
      width: CANVAS_LAYOUT.scenario.width,
      height: CANVAS_LAYOUT.scenario.height,
      style: { width: CANVAS_LAYOUT.scenario.width, height: CANVAS_LAYOUT.scenario.height },
    });
    scenario.nodes.forEach((node) => {
      nodes.push({
        id: node.node_id,
        type: "operation",
        position: layout.operations[node.node_id] ?? { x: 0, y: 0 },
        data: { text: node.text },
        zIndex: 1,
        draggable: false,
        width: CANVAS_LAYOUT.operation.width,
        height: CANVAS_LAYOUT.operation.height,
        style: { width: CANVAS_LAYOUT.operation.width, height: CANVAS_LAYOUT.operation.height },
      });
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

  return (
    <div className="inspection-work-canvas">
      <div className="inspection-work-canvas__flow">
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          fitView
          minZoom={0.2}
          nodesConnectable={false}
          nodesDraggable={false}
          deleteKeyCode={null}
          aria-label={t("inspectionWork.canvas.canvasLabel")}
        >
          {structure.scenarios.length === 0 && (
            <Panel position="top-center" className="inspection-work-canvas__hint">
              {t("inspectionWork.canvas.noScenario")}
            </Panel>
          )}
        </ReactFlow>
      </div>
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
      </div>
    </div>
  );
}
