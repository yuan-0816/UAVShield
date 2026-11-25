// PROTOTYPE — three integrated inspection-workspace layouts, selected with ?variant=A|B|C.
import {
  Background,
  BackgroundVariant,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  ReactFlowProvider,
  SelectionMode,
  addEdge,
  applyNodeChanges,
  reconnectEdge,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Edge,
  type Connection,
  type Node,
  type NodeChange,
  type NodeProps,
  type NodeTypes,
} from "@xyflow/react";
import {
  Button,
  Checkbox,
  Dropdown,
  Input,
  Modal,
  Popover,
  Progress,
  QRCode,
  Segmented,
  Select,
  Switch,
  Tabs,
  Tag,
} from "antd";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";

import "@xyflow/react/dist/style.css";
import "./InspectionWorkbenchPrototype.css";

type ScreenKey = "overview" | "information" | "tools" | "inspection";
type TargetKey = "UAV" | "GCS" | "UAV＋GCS";
type CanvasMode = "select" | "pan";
type AddableNodeKind = "operation" | "decision" | "pass" | "fail" | "na";
type OverlayPanel = "items" | "materials";

function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches);

  useEffect(() => {
    const mediaQuery = window.matchMedia(query);
    const update = (event: MediaQueryListEvent) => setMatches(event.matches);
    mediaQuery.addEventListener("change", update);
    return () => mediaQuery.removeEventListener("change", update);
  }, [query]);

  return matches;
}

type FlowIssue = {
  id: string;
  label: string;
  nodeId: string;
};

type ImageGroup = {
  id: string;
  caption: string;
  photos: string[];
};

type FlowNodeData = Record<string, unknown> & {
  kind: "start" | "operation" | "decision" | "result" | "frame";
  text?: string;
  scenarioName?: string;
  groups?: ImageGroup[];
  compact?: boolean;
  resultTone?: "success" | "danger" | "neutral";
  resultKind?: "pass" | "fail" | "na" | "work";
  inactive?: boolean;
  terminal?: boolean;
  empty?: boolean;
  onOpenPhoto?: (name: string) => void;
  onCreateFirstStep?: (frameId: string) => void;
  onAddNext?: (sourceId: string, kind: AddableNodeKind, sourceHandle?: string) => void;
  onScenarioNameChange?: (frameId: string, name: string) => void;
  onArchiveScenario?: (frameId: string) => void;
  onDeleteScenario?: (frameId: string) => void;
};

type PrototypeNode = Node<FlowNodeData>;

type RemovedScenario = {
  id: string;
  label: string;
  nodes: PrototypeNode[];
  edges: Edge[];
};

const FRAME_MIN_WIDTH = 700;
const FRAME_MIN_HEIGHT = 250;
const FRAME_GAP = 50;
const FRAME_RIGHT_CLEARANCE = 64;
const FRAME_BOTTOM_CLEARANCE = 64;

function numericStyleSize(value: unknown, fallback: number) {
  if (typeof value === "number") return value;
  if (typeof value === "string") {
    const parsed = Number.parseFloat(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function estimatedNodeSize(node: PrototypeNode) {
  const measuredWidth = node.measured?.width;
  const measuredHeight = node.measured?.height;
  const fallback =
    node.type === "operation"
      ? { width: node.data.compact ? 250 : 330, height: node.data.compact ? 116 : 210 }
      : node.type === "decision"
        ? { width: 170, height: 112 }
        : { width: 160, height: 112 };
  return {
    width: measuredWidth ?? fallback.width,
    height: measuredHeight ?? fallback.height,
  };
}

function normalizeScenarioFrames(nodes: PrototypeNode[]) {
  const frames = nodes
    .filter((node) => node.type === "frame")
    .sort((left, right) => left.position.y - right.position.y);
  if (frames.length === 0) return nodes;

  let sharedWidth = FRAME_MIN_WIDTH;
  const frameHeights = new Map<string, number>();
  for (const frame of frames) {
    const currentWidth = numericStyleSize(frame.style?.width, FRAME_MIN_WIDTH);
    const currentHeight = numericStyleSize(frame.style?.height, FRAME_MIN_HEIGHT);
    const children = nodes.filter((node) => node.parentId === frame.id);
    const contentRight = children.reduce((maximum, node) => {
      const size = estimatedNodeSize(node);
      return Math.max(maximum, node.position.x + size.width);
    }, 0);
    const contentBottom = children.reduce((maximum, node) => {
      const size = estimatedNodeSize(node);
      return Math.max(maximum, node.position.y + size.height);
    }, 0);
    sharedWidth = Math.max(sharedWidth, currentWidth, contentRight + FRAME_RIGHT_CLEARANCE);
    frameHeights.set(
      frame.id,
      Math.max(FRAME_MIN_HEIGHT, currentHeight, contentBottom + FRAME_BOTTOM_CLEARANCE),
    );
  }

  const frameLayout = new Map<string, { y: number; height: number }>();
  let previousBottom: number | null = null;
  for (const frame of frames) {
    const height = frameHeights.get(frame.id) ?? FRAME_MIN_HEIGHT;
    const y: number =
      previousBottom === null
        ? frame.position.y
        : Math.max(frame.position.y, previousBottom + FRAME_GAP);
    frameLayout.set(frame.id, { y, height });
    previousBottom = y + height;
  }

  return nodes.map((node) => {
    if (node.type !== "frame") return node;
    const layout = frameLayout.get(node.id);
    if (!layout) return node;
    return {
      ...node,
      position: { ...node.position, y: layout.y },
      style: { ...node.style, width: sharedWidth, height: layout.height },
    };
  });
}

type PhotoAsset = {
  id: string;
  name: string;
  used: boolean;
  tone: "teal" | "blue" | "amber" | "slate";
};

const photoAssets: PhotoAsset[] = [
  { id: "photo-001", name: "照片_001_流量擷取畫面", used: true, tone: "teal" },
  { id: "photo-002", name: "照片_002_異常封包分析", used: true, tone: "blue" },
  { id: "photo-003", name: "照片_003_告警畫面", used: false, tone: "amber" },
  { id: "photo-004", name: "照片_004_阻擋結果", used: false, tone: "slate" },
];

const photoNameById = new Map(photoAssets.map((asset) => [asset.id, asset.name]));

function StartNode() {
  const { t } = useTranslation();
  return (
    <div className="flow-start-node">
      <span>{t("inspectionPrototype.canvas.start")}</span>
      <Handle id="source" type="source" position={Position.Right} />
    </div>
  );
}

function ScenarioFrameNode({ id, data }: NodeProps<PrototypeNode>) {
  const { t } = useTranslation();
  return (
    <div className="scenario-frame-node">
      <div className="scenario-frame-heading nodrag nopan">
        <span>{t("inspectionPrototype.canvas.scenario")}</span>
        <Input
          size="small"
          value={data.scenarioName ?? ""}
          placeholder={t("inspectionPrototype.canvas.scenarioNamePlaceholder")}
          aria-label={t("inspectionPrototype.canvas.scenarioName")}
          onChange={(event) => data.onScenarioNameChange?.(id, event.target.value)}
        />
        <Tag>{t("inspectionPrototype.inProgress")}</Tag>
        <Dropdown
          trigger={["click"]}
          menu={{
            items: [
              { key: "archive", label: t("inspectionPrototype.canvas.archiveScenario") },
              {
                key: "delete",
                label: t("inspectionPrototype.canvas.deleteScenario"),
                danger: true,
              },
            ],
            onClick: ({ key }) => {
              if (key === "archive") data.onArchiveScenario?.(id);
              if (key === "delete") data.onDeleteScenario?.(id);
            },
          }}
        >
          <button
            type="button"
            className="scenario-more-action"
            aria-label={t("inspectionPrototype.canvas.moreActions")}
            onClick={(event) => event.stopPropagation()}
          >
            {t("inspectionPrototype.canvas.moreActions")}
          </button>
        </Dropdown>
      </div>
      {data.empty && (
        <button
          type="button"
          className="scenario-empty-action nodrag nopan"
          onClick={() => data.onCreateFirstStep?.(id)}
        >
          <strong>{t("inspectionPrototype.canvas.addFirstStep")}</strong>
          <span>{t("inspectionPrototype.canvas.addFirstStepHint")}</span>
        </button>
      )}
    </div>
  );
}

function PhotoThumb({ name, onOpen }: { name: string; onOpen?: (name: string) => void }) {
  return (
    <button type="button" className="node-photo-thumb" onClick={() => onOpen?.(name)}>
      <span className="node-photo-grid" />
      <small>{name}</small>
    </button>
  );
}

function NodeDragHandle() {
  const { t } = useTranslation();
  return (
    <div className="node-drag-handle" title={t("inspectionPrototype.canvas.dragNode")}>
      <span className="node-drag-grip" aria-hidden="true" />
      <span>{t("inspectionPrototype.canvas.drag")}</span>
    </div>
  );
}

function NodeAddButton({
  onSelect,
  compact = false,
}: {
  onSelect: (kind: AddableNodeKind) => void;
  compact?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <Dropdown
      trigger={["click"]}
      menu={{
        items: [
          { key: "operation", label: t("inspectionPrototype.canvas.addOperationNode") },
          { key: "decision", label: t("inspectionPrototype.canvas.addDecisionNode") },
          { type: "divider" },
          { key: "pass", label: t("inspectionPrototype.canvas.addPassResult") },
          { key: "fail", label: t("inspectionPrototype.canvas.addFailResult") },
          { key: "na", label: t("inspectionPrototype.canvas.addNaResult") },
        ],
        onClick: ({ key }) => onSelect(key as AddableNodeKind),
      }}
    >
      <button
        type="button"
        className={`node-add-next nodrag nopan${compact ? " is-compact" : ""}`}
        aria-label={t("inspectionPrototype.canvas.addFollowingNode")}
        onClick={(event) => event.stopPropagation()}
      >
        ＋
      </button>
    </Dropdown>
  );
}

function OperationNode({ id, data, selected }: NodeProps<PrototypeNode>) {
  const { t } = useTranslation();
  const [text, setText] = useState(data.text ?? "");
  const [groups, setGroups] = useState<ImageGroup[]>(data.groups ?? []);

  const addPhoto = (groupIndex: number, photoName: string) => {
    setGroups((current) =>
      current.map((group, index) =>
        index === groupIndex && !group.photos.includes(photoName)
          ? { ...group, photos: [...group.photos, photoName] }
          : group,
      ),
    );
  };

  const addGroup = () => {
    setGroups((current) => [
      ...current,
      { id: `group-${current.length + 1}`, caption: "", photos: [] },
    ]);
  };

  return (
    <div
      className={`flow-operation-node${selected ? " is-selected" : ""}${
        data.compact ? " is-compact" : ""
      }`}
    >
      <Handle id="target" type="target" position={Position.Left} />
      <NodeDragHandle />
      <textarea
        className="node-direct-editor nodrag nopan"
        value={text}
        placeholder={t("inspectionPrototype.canvas.stepPlaceholder")}
        onChange={(event) => setText(event.target.value)}
      />
      {!data.compact && (
        <>
          <div className="node-inline-actions nodrag nopan">
            <button
              type="button"
              onClick={() =>
                setText(
                  (current) =>
                    `${current}${current.trim() ? " " : ""}${t(
                      "inspectionPrototype.canvas.figureReferenceExample",
                    )}`,
                )
              }
            >
              {t("inspectionPrototype.canvas.insertFigureReference")}
            </button>
            <button type="button" onClick={addGroup}>
              {t("inspectionPrototype.canvas.addImageGroup")}
            </button>
          </div>
          <div className="node-image-groups nodrag nopan">
            {groups.map((group, groupIndex) => (
              <section
                key={group.id}
                className="node-image-group"
                onDragOver={(event) => event.preventDefault()}
                onDrop={(event) => {
                  event.preventDefault();
                  const assetId = event.dataTransfer.getData("application/x-uavshield-photo");
                  const photoName = photoNameById.get(assetId);
                  if (photoName) addPhoto(groupIndex, photoName);
                }}
              >
                <div className="node-image-group-heading">
                  <strong>
                    {t("inspectionPrototype.canvas.imageGroupNumber", {
                      number: groupIndex + 1,
                    })}
                  </strong>
                  <button
                    type="button"
                    onClick={() =>
                      addPhoto(groupIndex, t("inspectionPrototype.canvas.pastedImage"))
                    }
                  >
                    {t("inspectionPrototype.pasteScreenshot")}
                  </button>
                </div>
                <div className="node-photo-row">
                  {group.photos.length === 0 ? (
                    <span className="node-photo-empty">{t("inspectionPrototype.dropPhotos")}</span>
                  ) : (
                    group.photos.map((photo) => (
                      <PhotoThumb key={photo} name={photo} onOpen={data.onOpenPhoto} />
                    ))
                  )}
                </div>
                <Input
                  size="small"
                  defaultValue={group.caption}
                  placeholder={t("inspectionPrototype.caption")}
                  aria-label={t("inspectionPrototype.caption")}
                />
              </section>
            ))}
          </div>
        </>
      )}
      <NodeAddButton onSelect={(kind) => data.onAddNext?.(id, kind)} />
      <Handle id="source" type="source" position={Position.Right} />
    </div>
  );
}

function DecisionNode({ id, data }: NodeProps<PrototypeNode>) {
  const { t } = useTranslation();
  const [answer, setAnswer] = useState("yes");
  return (
    <div className="flow-decision-node">
      <Handle id="target" type="target" position={Position.Left} />
      <NodeDragHandle />
      <strong>{t("inspectionPrototype.canvas.decisionQuestion")}</strong>
      <div className="decision-option-row nodrag nopan">
        <label>
          <input
            type="radio"
            name={`prototype-answer-${id}`}
            checked={answer === "yes"}
            onChange={() => setAnswer("yes")}
          />
          {t("inspectionPrototype.canvas.yes")}
        </label>
        <NodeAddButton compact onSelect={(kind) => data.onAddNext?.(id, kind, "yes")} />
        <Handle id="yes" type="source" position={Position.Right} />
      </div>
      <div className="decision-option-row nodrag nopan">
        <label>
          <input
            type="radio"
            name={`prototype-answer-${id}`}
            checked={answer === "no"}
            onChange={() => setAnswer("no")}
          />
          {t("inspectionPrototype.canvas.no")}
        </label>
        <NodeAddButton compact onSelect={(kind) => data.onAddNext?.(id, kind, "no")} />
        <Handle id="no" type="source" position={Position.Right} />
      </div>
    </div>
  );
}

function ResultNode({ data }: NodeProps<PrototypeNode>) {
  const { t } = useTranslation();
  const resultLabel = data.resultKind
    ? data.resultKind === "work"
      ? t("inspectionPrototype.results.work")
      : t(`inspectionPrototype.results.${data.resultKind}`)
    : null;
  return (
    <div
      className={`flow-result-node tone-${data.resultTone ?? "neutral"}${
        data.inactive ? " is-inactive" : ""
      }`}
    >
      <Handle id="target" type="target" position={Position.Left} />
      {!data.terminal && <NodeDragHandle />}
      {resultLabel && <strong className="result-node-label">{resultLabel}</strong>}
      <textarea className="node-direct-editor nodrag nopan" defaultValue={data.text} />
      {!data.terminal && <Handle id="source" type="source" position={Position.Right} />}
    </div>
  );
}

const nodeTypes: NodeTypes = {
  start: StartNode,
  operation: OperationNode,
  decision: DecisionNode,
  result: ResultNode,
  frame: ScenarioFrameNode,
};

function createNodes(onOpenPhoto: (name: string) => void): PrototypeNode[] {
  return [
    {
      id: "start",
      type: "start",
      position: { x: 20, y: 330 },
      data: { kind: "start" },
      draggable: false,
    },
    {
      id: "common",
      type: "operation",
      position: { x: 160, y: 292 },
      data: {
        kind: "operation",
        text: "查驗廠商提供之說明文件，確認流量擷取介面。",
        compact: true,
      },
    },
    {
      id: "rf-frame",
      type: "frame",
      position: { x: 470, y: 30 },
      style: { width: 700, height: 250 },
      data: { kind: "frame", scenarioName: "RF 通訊" },
      draggable: false,
      selectable: true,
      zIndex: 0,
    },
    {
      id: "rf-operation",
      type: "operation",
      parentId: "rf-frame",
      extent: "parent",
      position: { x: 24, y: 64 },
      data: {
        kind: "operation",
        text: "擷取 RF 通訊流量，發送異常封包並觀察 UAV 反應。",
        groups: [
          {
            id: "rf-group-1",
            caption: "RF 異常流量檢測畫面",
            photos: ["照片_001_流量擷取畫面"],
          },
        ],
        onOpenPhoto,
      },
    },
    {
      id: "rf-result",
      type: "result",
      parentId: "rf-frame",
      extent: "parent",
      position: { x: 470, y: 88 },
      data: {
        kind: "result",
        resultKind: "pass",
        text: "系統可辨識 RF 異常流量並啟動故障處理機制。",
        resultTone: "success",
      },
    },
    {
      id: "wifi-frame",
      type: "frame",
      position: { x: 470, y: 330 },
      style: { width: 700, height: 360 },
      data: { kind: "frame", scenarioName: "Wi-Fi 通訊" },
      draggable: false,
      selectable: true,
      zIndex: 0,
    },
    {
      id: "wifi-operation",
      type: "operation",
      parentId: "wifi-frame",
      extent: "parent",
      position: { x: 24, y: 64 },
      data: {
        kind: "operation",
        text: "使用 Wireshark 擷取 Wi-Fi 流量並產生異常封包，如圖 6.2.3-1 所示。",
        groups: [
          {
            id: "wifi-group-1",
            caption: "Wi-Fi 異常封包擷取結果",
            photos: ["照片_001_流量擷取畫面", "照片_002_異常封包分析"],
          },
          {
            id: "wifi-group-2",
            caption: "系統告警與阻擋結果",
            photos: ["照片_003_告警畫面"],
          },
        ],
        onOpenPhoto,
      },
    },
    {
      id: "wifi-decision",
      type: "decision",
      parentId: "wifi-frame",
      extent: "parent",
      position: { x: 386, y: 110 },
      data: { kind: "decision" },
    },
    {
      id: "wifi-pass",
      type: "result",
      parentId: "wifi-frame",
      extent: "parent",
      position: { x: 530, y: 78 },
      data: {
        kind: "result",
        resultKind: "pass",
        text: "異常流量已被辨識並處理。",
        resultTone: "success",
      },
    },
    {
      id: "wifi-fail",
      type: "result",
      parentId: "wifi-frame",
      extent: "parent",
      position: { x: 530, y: 222 },
      data: {
        kind: "result",
        resultKind: "fail",
        text: "系統未能辨識或處理異常流量。",
        resultTone: "danger",
        inactive: true,
      },
    },
    {
      id: "final",
      type: "result",
      position: { x: 1250, y: 320 },
      data: {
        kind: "result",
        resultKind: "work",
        text: "目前作業判定：通過",
        resultTone: "success",
        terminal: true,
      },
      draggable: false,
    },
  ];
}

const initialEdges: Edge[] = [
  { id: "e-start-common", source: "start", target: "common" },
  { id: "e-common-rf", source: "common", target: "rf-operation" },
  { id: "e-common-wifi", source: "common", target: "wifi-operation" },
  { id: "e-rf-result", source: "rf-operation", target: "rf-result" },
  { id: "e-rf-final", source: "rf-result", target: "final" },
  { id: "e-wifi-decision", source: "wifi-operation", target: "wifi-decision" },
  { id: "e-wifi-pass", source: "wifi-decision", sourceHandle: "yes", target: "wifi-pass" },
  {
    id: "e-wifi-fail",
    source: "wifi-decision",
    sourceHandle: "no",
    target: "wifi-fail",
    animated: true,
  },
  { id: "e-wifi-pass-final", source: "wifi-pass", target: "final" },
  { id: "e-wifi-fail-final", source: "wifi-fail", target: "final" },
].map((edge) => ({
  ...edge,
  markerEnd: { type: MarkerType.ArrowClosed },
  style: { strokeWidth: 2 },
}));

function CanvasToolbar({
  mode,
  onModeChange,
  onComplete,
  onAddScenario,
  onOpenRemovedScenarios,
  onArrangeCurrent,
  onArrangeAll,
  onOpenIssues,
  onScenarioChange,
  removedScenarioCount,
  flowIssueCount,
  currentScenario,
  scenarioOptions,
}: {
  mode: CanvasMode;
  onModeChange: (mode: CanvasMode) => void;
  onComplete: () => void;
  onAddScenario: () => void;
  onOpenRemovedScenarios: () => void;
  onArrangeCurrent: () => void;
  onArrangeAll: () => void;
  onOpenIssues: () => void;
  onScenarioChange: (scenarioId: string) => void;
  removedScenarioCount: number;
  flowIssueCount: number;
  currentScenario?: string;
  scenarioOptions: Array<{ value: string; label: string }>;
}) {
  const { t } = useTranslation();
  const { zoomIn, zoomOut, fitView, setViewport, getNode } = useReactFlow();
  return (
    <div className="canvas-toolbar nodrag nopan">
      <div className="canvas-tool-group">
        <button
          type="button"
          className={mode === "select" ? "is-active" : ""}
          onClick={() => onModeChange("select")}
        >
          {t("inspectionPrototype.toolbar.select")}
        </button>
        <button
          type="button"
          className={mode === "pan" ? "is-active" : ""}
          onClick={() => onModeChange("pan")}
        >
          {t("inspectionPrototype.toolbar.pan")}
        </button>
      </div>
      <div className="canvas-tool-group toolbar-secondary">
        <button type="button">{t("inspectionPrototype.toolbar.undo")}</button>
        <button type="button">{t("inspectionPrototype.toolbar.redo")}</button>
      </div>
      <div className="canvas-tool-group compact">
        <button
          type="button"
          className="toolbar-zoom-secondary"
          onClick={() => void zoomOut()}
          aria-label={t("inspectionPrototype.toolbar.zoomOut")}
        >
          −
        </button>
        <button
          type="button"
          className="toolbar-zoom-secondary"
          onClick={() => void setViewport({ x: 0, y: 0, zoom: 1 })}
        >
          100%
        </button>
        <button
          type="button"
          className="toolbar-zoom-secondary"
          onClick={() => void zoomIn()}
          aria-label={t("inspectionPrototype.toolbar.zoomIn")}
        >
          ＋
        </button>
        <button type="button" onClick={() => void fitView({ padding: 0.08 })}>
          {t("inspectionPrototype.toolbar.fit")}
        </button>
      </div>
      <div className="canvas-tool-group toolbar-secondary">
        <button type="button" onClick={onArrangeCurrent}>
          {t("inspectionPrototype.toolbar.arrangeCurrent")}
        </button>
        <Dropdown
          trigger={["click"]}
          menu={{
            items: [
              { key: "current", label: t("inspectionPrototype.toolbar.arrangeCurrent") },
              { key: "all", label: t("inspectionPrototype.toolbar.arrangeAll") },
            ],
            onClick: ({ key }) => (key === "all" ? onArrangeAll() : onArrangeCurrent()),
          }}
        >
          <button type="button" aria-label={t("inspectionPrototype.toolbar.arrangeMenu")}>
            ⌄
          </button>
        </Dropdown>
      </div>
      <div className="canvas-tool-group compact scenario-tool-group">
        <Select
          size="small"
          className="scenario-locator"
          placeholder={t("inspectionPrototype.toolbar.locateScenario")}
          aria-label={t("inspectionPrototype.toolbar.locateScenario")}
          value={currentScenario}
          options={scenarioOptions}
          onChange={(nodeId) => {
            onScenarioChange(nodeId);
            const node = getNode(nodeId);
            if (node) void fitView({ nodes: [node], padding: 0.18, duration: 300 });
          }}
        />
        <button type="button" onClick={onAddScenario}>
          {t("inspectionPrototype.toolbar.addScenario")}
        </button>
        <button
          type="button"
          className="toolbar-context-secondary"
          onClick={onOpenRemovedScenarios}
        >
          {t("inspectionPrototype.toolbar.removedScenarios", {
            count: removedScenarioCount,
          })}
        </button>
      </div>
      <div className="canvas-tool-group flow-issue-tool-group toolbar-secondary">
        <button
          type="button"
          className={flowIssueCount > 0 ? "has-issues" : ""}
          onClick={onOpenIssues}
        >
          {t("inspectionPrototype.toolbar.flowIssues", { count: flowIssueCount })}
        </button>
      </div>
      <Dropdown
        trigger={["click"]}
        menu={{
          items: [
            { key: "select", label: t("inspectionPrototype.toolbar.select") },
            { key: "pan", label: t("inspectionPrototype.toolbar.pan") },
            { key: "undo", label: t("inspectionPrototype.toolbar.undo") },
            { key: "redo", label: t("inspectionPrototype.toolbar.redo") },
            { key: "arrange-current", label: t("inspectionPrototype.toolbar.arrangeCurrent") },
            { key: "arrange-all", label: t("inspectionPrototype.toolbar.arrangeAll") },
            {
              key: "removed",
              label: t("inspectionPrototype.toolbar.removedScenarios", {
                count: removedScenarioCount,
              }),
            },
            {
              key: "issues",
              label: t("inspectionPrototype.toolbar.flowIssues", { count: flowIssueCount }),
            },
          ],
          onClick: ({ key }) => {
            if (key === "select") onModeChange("select");
            if (key === "pan") onModeChange("pan");
            if (key === "arrange-current") onArrangeCurrent();
            if (key === "arrange-all") onArrangeAll();
            if (key === "removed") onOpenRemovedScenarios();
            if (key === "issues") onOpenIssues();
          },
        }}
      >
        <button type="button" className="canvas-toolbar-more">
          {t("inspectionPrototype.canvas.moreActions")}
        </button>
      </Dropdown>
      <Button type="primary" size="small" onClick={onComplete}>
        {t("inspectionPrototype.completeInspection")}
      </Button>
    </div>
  );
}

function InspectionCanvas({
  completed,
  onComplete,
  onFlowIssuesChange,
  onOpenIssues,
}: {
  completed: boolean;
  onComplete: () => void;
  onFlowIssuesChange: (issues: FlowIssue[]) => void;
  onOpenIssues: () => void;
}) {
  const { t } = useTranslation();
  const { fitView } = useReactFlow();
  const [mode, setMode] = useState<CanvasMode>("select");
  const [photoEditor, setPhotoEditor] = useState<string | null>(null);
  const [removedScenarios, setRemovedScenarios] = useState<RemovedScenario[]>([]);
  const [removedScenariosOpen, setRemovedScenariosOpen] = useState(false);
  const [currentScenario, setCurrentScenario] = useState<string | undefined>("wifi-frame");
  const initialNodes = useMemo(() => createNodes(setPhotoEditor), []);
  const [nodes, setNodes] = useNodesState(initialNodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState(initialEdges);
  const nodesRef = useRef(nodes);
  const edgesRef = useRef(edges);

  useEffect(() => {
    nodesRef.current = nodes;
  }, [nodes]);

  useEffect(() => {
    edgesRef.current = edges;
  }, [edges]);

  const flowIssues = useMemo<FlowIssue[]>(() => {
    const issues: FlowIssue[] = [];
    for (const frame of nodes.filter((node) => node.type === "frame")) {
      const children = nodes.filter((node) => node.parentId === frame.id);
      if (!String(frame.data.scenarioName ?? "").trim()) {
        issues.push({
          id: `${frame.id}-name`,
          label: t("inspectionPrototype.flowIssues.missingScenarioName"),
          nodeId: frame.id,
        });
      }
      if (!children.some((node) => node.type === "operation")) {
        issues.push({
          id: `${frame.id}-entry`,
          label: t("inspectionPrototype.flowIssues.missingEntry"),
          nodeId: frame.id,
        });
      }
      if (!children.some((node) => node.type === "result")) {
        issues.push({
          id: `${frame.id}-result`,
          label: t("inspectionPrototype.flowIssues.missingResult"),
          nodeId: frame.id,
        });
      }
      for (const child of children) {
        if (!edges.some((edge) => edge.target === child.id)) {
          issues.push({
            id: `${child.id}-connection`,
            label: t("inspectionPrototype.flowIssues.missingConnection"),
            nodeId: child.id,
          });
        }
      }
    }
    return issues;
  }, [edges, nodes, t]);
  const renderedNodes = useMemo(() => {
    const issueNodeIds = new Set(flowIssues.map((issue) => issue.nodeId));
    return nodes.map((node) => ({
      ...node,
      className:
        `${node.className ?? ""}${issueNodeIds.has(node.id) ? " has-flow-issue" : ""}`.trim(),
    }));
  }, [flowIssues, nodes]);

  useEffect(() => {
    onFlowIssuesChange(flowIssues);
  }, [flowIssues, onFlowIssuesChange]);

  const addFollowingNodeRef = useRef<
    (sourceId: string, kind: AddableNodeKind, sourceHandle?: string) => void
  >(() => undefined);
  const addFollowingNodeProxy = useCallback(
    (sourceId: string, kind: AddableNodeKind, sourceHandle?: string) =>
      addFollowingNodeRef.current(sourceId, kind, sourceHandle),
    [],
  );

  const createFirstStep = useCallback(
    (frameId: string) => {
      setNodes((current) =>
        normalizeScenarioFrames([
          ...current.map((node) =>
            node.id === frameId ? { ...node, data: { ...node.data, empty: false } } : node,
          ),
          {
            id: `${frameId}-operation-1`,
            type: "operation",
            parentId: frameId,
            extent: "parent",
            position: { x: 24, y: 70 },
            data: {
              kind: "operation",
              text: "",
              groups: [],
              onOpenPhoto: setPhotoEditor,
              onAddNext: addFollowingNodeProxy,
            },
          },
        ]),
      );
    },
    [addFollowingNodeProxy, setNodes],
  );

  const changeScenarioName = useCallback(
    (frameId: string, name: string) => {
      setNodes((current) =>
        current.map((node) =>
          node.id === frameId ? { ...node, data: { ...node.data, scenarioName: name } } : node,
        ),
      );
    },
    [setNodes],
  );

  const archiveScenario = useCallback(
    (frameId: string) => {
      const currentNodes = nodesRef.current;
      const currentEdges = edgesRef.current;
      const scenarioNodes = currentNodes.filter(
        (node) => node.id === frameId || node.parentId === frameId,
      );
      const scenarioNodeIds = new Set(scenarioNodes.map((node) => node.id));
      const scenarioEdges = currentEdges.filter(
        (edge) => scenarioNodeIds.has(edge.source) || scenarioNodeIds.has(edge.target),
      );
      const frame = scenarioNodes.find((node) => node.id === frameId);
      if (!frame) return;
      setRemovedScenarios((current) => [
        ...current.filter((scenario) => scenario.id !== frameId),
        {
          id: frameId,
          label: String(
            frame.data.scenarioName ?? t("inspectionPrototype.canvas.scenarioNamePlaceholder"),
          ),
          nodes: scenarioNodes,
          edges: scenarioEdges,
        },
      ]);
      setNodes((current) =>
        normalizeScenarioFrames(
          current.filter((node) => node.id !== frameId && node.parentId !== frameId),
        ),
      );
      setEdges((current) =>
        current.filter(
          (edge) => !scenarioNodeIds.has(edge.source) && !scenarioNodeIds.has(edge.target),
        ),
      );
    },
    [setEdges, setNodes, t],
  );

  const deleteScenario = useCallback(
    (frameId: string) => {
      Modal.confirm({
        title: t("inspectionPrototype.canvas.deleteScenarioTitle"),
        content: t("inspectionPrototype.canvas.deleteScenarioWarning"),
        okText: t("inspectionPrototype.canvas.deleteScenarioConfirm"),
        okButtonProps: { danger: true },
        cancelText: t("inspectionPrototype.canvas.cancel"),
        onOk: () => {
          const scenarioNodeIds = new Set(
            nodesRef.current
              .filter((node) => node.id === frameId || node.parentId === frameId)
              .map((node) => node.id),
          );
          setNodes((current) =>
            normalizeScenarioFrames(
              current.filter((node) => node.id !== frameId && node.parentId !== frameId),
            ),
          );
          setEdges((current) =>
            current.filter(
              (edge) => !scenarioNodeIds.has(edge.source) && !scenarioNodeIds.has(edge.target),
            ),
          );
        },
      });
    },
    [setEdges, setNodes, t],
  );

  const restoreScenario = useCallback(
    (scenario: RemovedScenario) => {
      const activeFrames = nodesRef.current.filter((node) => node.type === "frame");
      const nextFrameY = activeFrames.reduce(
        (maximum, frame) =>
          Math.max(
            maximum,
            frame.position.y + numericStyleSize(frame.style?.height, FRAME_MIN_HEIGHT) + FRAME_GAP,
          ),
        30,
      );
      const restoredNodes = scenario.nodes.map((node) =>
        node.id === scenario.id ? { ...node, position: { ...node.position, y: nextFrameY } } : node,
      );
      setNodes((current) => normalizeScenarioFrames([...current, ...restoredNodes]));
      setEdges((current) => [
        ...current,
        ...scenario.edges.filter((edge) => !current.some((candidate) => candidate.id === edge.id)),
      ]);
      setRemovedScenarios((current) => current.filter((item) => item.id !== scenario.id));
    },
    [setEdges, setNodes],
  );

  useEffect(() => {
    setNodes((current) =>
      current.map((node) =>
        node.type === "frame"
          ? {
              ...node,
              data: {
                ...node.data,
                onCreateFirstStep: createFirstStep,
                onScenarioNameChange: changeScenarioName,
                onArchiveScenario: archiveScenario,
                onDeleteScenario: deleteScenario,
              },
            }
          : node,
      ),
    );
  }, [archiveScenario, changeScenarioName, createFirstStep, deleteScenario, setNodes]);

  const handleNodesChange = useCallback(
    (changes: NodeChange<PrototypeNode>[]) => {
      setNodes((current) => normalizeScenarioFrames(applyNodeChanges(changes, current)));
    },
    [setNodes],
  );

  const handleNodesDelete = useCallback(
    (deletedNodes: PrototypeNode[]) => {
      const deletedNodeIds = new Set(deletedNodes.map((node) => node.id));
      const removedCommonStep = deletedNodes.some(
        (node) =>
          node.type === "operation" && !node.parentId && node.id !== "start" && node.id !== "final",
      );
      if (!removedCommonStep) return;

      const remainingNodes = nodesRef.current.filter((node) => !deletedNodeIds.has(node.id));
      const firstScenarioSteps = remainingNodes
        .filter((node) => node.parentId && node.type === "operation")
        .filter((node) => {
          const siblings = remainingNodes.filter(
            (candidate) => candidate.parentId === node.parentId && candidate.type === "operation",
          );
          return !siblings.some((candidate) => candidate.position.x < node.position.x);
        });

      setEdges((current) => [
        ...current.filter(
          (edge) => !deletedNodeIds.has(edge.source) && !deletedNodeIds.has(edge.target),
        ),
        ...firstScenarioSteps
          .filter(
            (step) =>
              !current.some(
                (edge) =>
                  !deletedNodeIds.has(edge.source) &&
                  !deletedNodeIds.has(edge.target) &&
                  edge.source === "start" &&
                  edge.target === step.id,
              ),
          )
          .map((step) => ({
            id: `edge-start-${step.id}`,
            source: "start",
            target: step.id,
            markerEnd: { type: MarkerType.ArrowClosed },
            style: { strokeWidth: 2 },
          })),
      ]);
    },
    [setEdges],
  );

  const handleConnect = useCallback(
    (connection: Connection) => {
      setEdges((current) =>
        addEdge(
          {
            ...connection,
            markerEnd: { type: MarkerType.ArrowClosed },
            style: { strokeWidth: 2 },
          },
          current,
        ),
      );
    },
    [setEdges],
  );

  const handleReconnect = useCallback(
    (oldEdge: Edge, connection: Connection) => {
      setEdges((current) => reconnectEdge(oldEdge, connection, current));
    },
    [setEdges],
  );

  const arrangeScenario = useCallback(
    (frameId: string) => {
      setNodes((current) => {
        const children = current
          .filter((node) => node.parentId === frameId)
          .sort(
            (left, right) =>
              left.position.x - right.position.x || left.position.y - right.position.y,
          );
        const arranged = current.map((node) => {
          const index = children.findIndex((child) => child.id === node.id);
          if (index < 0) return node;
          return {
            ...node,
            position: {
              x: 28 + index * 300,
              y: 72 + (node.data.inactive ? 170 : 0),
            },
          };
        });
        return normalizeScenarioFrames(arranged);
      });
      const frame = nodesRef.current.find((node) => node.id === frameId);
      if (frame) window.setTimeout(() => void fitView({ nodes: [frame], padding: 0.18 }), 0);
    },
    [fitView, setNodes],
  );

  const arrangeAll = useCallback(() => {
    setNodes((current) => {
      let nextY = 30;
      let next = current;
      for (const frame of current
        .filter((node) => node.type === "frame")
        .sort((left, right) => left.position.y - right.position.y)) {
        const children = next
          .filter((node) => node.parentId === frame.id)
          .sort(
            (left, right) =>
              left.position.x - right.position.x || left.position.y - right.position.y,
          );
        next = next.map((node) => {
          if (node.id === frame.id) return { ...node, position: { ...node.position, y: nextY } };
          const index = children.findIndex((child) => child.id === node.id);
          return index < 0
            ? node
            : {
                ...node,
                position: { x: 28 + index * 300, y: 72 + (node.data.inactive ? 170 : 0) },
              };
        });
        nextY += numericStyleSize(frame.style?.height, FRAME_MIN_HEIGHT) + FRAME_GAP;
      }
      return normalizeScenarioFrames(next);
    });
    window.setTimeout(() => void fitView({ padding: 0.08 }), 0);
  }, [fitView, setNodes]);

  const addCommonStep = useCallback(() => {
    const commonNode: PrototypeNode = {
      id: `common-${Date.now()}`,
      type: "operation",
      position: { x: 160, y: 292 },
      data: {
        kind: "operation",
        text: "",
        compact: true,
        onOpenPhoto: setPhotoEditor,
        onAddNext: addFollowingNodeProxy,
      },
    };
    const firstScenarioSteps = nodesRef.current
      .filter((node) => node.parentId && node.type === "operation")
      .filter((node) => {
        const siblings = nodesRef.current.filter(
          (candidate) => candidate.parentId === node.parentId && candidate.type === "operation",
        );
        return !siblings.some((candidate) => candidate.position.x < node.position.x);
      });
    setNodes((current) => [...current, commonNode]);
    setEdges((current) => [
      ...current.filter((edge) => edge.source !== "start"),
      {
        id: `edge-start-${commonNode.id}`,
        source: "start",
        target: commonNode.id,
        markerEnd: { type: MarkerType.ArrowClosed },
      },
      ...firstScenarioSteps.map((step) => ({
        id: `edge-${commonNode.id}-${step.id}`,
        source: commonNode.id,
        target: step.id,
        markerEnd: { type: MarkerType.ArrowClosed },
      })),
    ]);
  }, [addFollowingNodeProxy, setEdges, setNodes]);

  const addFollowingNode = useCallback(
    (sourceId: string, kind: AddableNodeKind, sourceHandle?: string) => {
      const newNodeId = `prototype-${kind}-${Date.now()}`;
      setNodes((current) => {
        const source = current.find((node) => node.id === sourceId);
        if (!source) return current;
        const isResult = kind === "pass" || kind === "fail" || kind === "na";
        const newNode: PrototypeNode = {
          id: newNodeId,
          type: isResult ? "result" : kind,
          parentId: source.parentId,
          extent: source.parentId ? "parent" : undefined,
          position: {
            x: source.position.x + (kind === "decision" ? 380 : 350),
            y: source.position.y + (sourceHandle === "no" ? 120 : 0),
          },
          data:
            kind === "operation"
              ? {
                  kind,
                  text: "",
                  groups: [],
                  onOpenPhoto: setPhotoEditor,
                  onAddNext: addFollowingNodeProxy,
                }
              : kind === "decision"
                ? { kind, onAddNext: addFollowingNodeProxy }
                : {
                    kind: "result",
                    text: t("inspectionPrototype.canvas.resultPlaceholder"),
                    resultKind: kind,
                    resultTone:
                      kind === "pass" ? "success" : kind === "fail" ? "danger" : "neutral",
                  },
        };
        return normalizeScenarioFrames([...current, newNode]);
      });
      setEdges((current) => [
        ...current,
        {
          id: `edge-${sourceId}-${newNodeId}`,
          source: sourceId,
          sourceHandle,
          target: newNodeId,
          markerEnd: { type: MarkerType.ArrowClosed },
          style: { strokeWidth: 2 },
        },
      ]);
    },
    [addFollowingNodeProxy, setEdges, setNodes, t],
  );

  useEffect(() => {
    addFollowingNodeRef.current = addFollowingNode;
  }, [addFollowingNode]);

  useEffect(() => {
    setNodes((current) =>
      current.map((node) =>
        node.type === "operation" || node.type === "decision"
          ? { ...node, data: { ...node.data, onAddNext: addFollowingNode } }
          : node,
      ),
    );
  }, [addFollowingNode, setNodes]);

  return (
    <section className="inspection-canvas-shell">
      {completed && (
        <div className="canvas-complete-notice">
          {t("inspectionPrototype.canvas.completedNotice")}
        </div>
      )}
      <ReactFlow
        nodes={renderedNodes}
        edges={edges}
        nodeTypes={nodeTypes}
        onNodesChange={handleNodesChange}
        onNodesDelete={handleNodesDelete}
        onEdgesChange={onEdgesChange}
        onConnect={handleConnect}
        onReconnect={handleReconnect}
        fitView
        fitViewOptions={{ padding: 0.08 }}
        minZoom={0.35}
        maxZoom={1.5}
        panOnDrag={mode === "pan"}
        nodesDraggable={mode === "select"}
        selectionOnDrag={mode === "select"}
        selectionMode={SelectionMode.Partial}
        deleteKeyCode="Delete"
      >
        <Background variant={BackgroundVariant.Dots} gap={22} size={1.2} color="#9aa6b2" />
        <CanvasToolbar
          mode={mode}
          onModeChange={setMode}
          onComplete={() => {
            if (flowIssues.length > 0) onOpenIssues();
            else onComplete();
          }}
          onArrangeCurrent={() => {
            if (currentScenario) arrangeScenario(currentScenario);
          }}
          onArrangeAll={arrangeAll}
          onOpenIssues={onOpenIssues}
          currentScenario={currentScenario}
          onScenarioChange={setCurrentScenario}
          flowIssueCount={flowIssues.length}
          removedScenarioCount={removedScenarios.length}
          onOpenRemovedScenarios={() => setRemovedScenariosOpen(true)}
          scenarioOptions={nodes
            .filter((node) => node.type === "frame")
            .map((node) => ({
              value: node.id,
              label: String(node.data.scenarioName ?? t("inspectionPrototype.canvas.newScenario")),
            }))}
          onAddScenario={() => {
            const frameId = `scenario-frame-${Date.now()}`;
            const nextFrameY = nodes
              .filter((node) => node.type === "frame")
              .reduce(
                (maximum, frame) =>
                  Math.max(
                    maximum,
                    frame.position.y +
                      numericStyleSize(frame.style?.height, FRAME_MIN_HEIGHT) +
                      FRAME_GAP,
                  ),
                30,
              );
            const newFrame: PrototypeNode = {
              id: frameId,
              type: "frame",
              position: { x: 470, y: nextFrameY },
              style: {
                width: Math.max(
                  FRAME_MIN_WIDTH,
                  ...nodes
                    .filter((node) => node.type === "frame")
                    .map((node) => numericStyleSize(node.style?.width, FRAME_MIN_WIDTH)),
                ),
                height: FRAME_MIN_HEIGHT,
              },
              data: {
                kind: "frame",
                empty: true,
                onCreateFirstStep: createFirstStep,
                onScenarioNameChange: changeScenarioName,
                onArchiveScenario: archiveScenario,
                onDeleteScenario: deleteScenario,
              },
              draggable: false,
              selectable: true,
              zIndex: 0,
            };
            setNodes((current) => normalizeScenarioFrames([...current, newFrame]));
            window.setTimeout(() => {
              void fitView({ nodes: [newFrame], padding: 0.18, duration: 300 });
            }, 0);
          }}
        />
      </ReactFlow>
      {!nodes.some((node) => node.id === "common" || node.id.startsWith("common-")) && (
        <button type="button" className="canvas-add-common-step" onClick={addCommonStep}>
          {t("inspectionPrototype.canvas.addCommonStep")}
        </button>
      )}
      <Modal
        open={removedScenariosOpen}
        title={t("inspectionPrototype.toolbar.removedScenariosTitle")}
        footer={null}
        onCancel={() => setRemovedScenariosOpen(false)}
      >
        <div className="removed-scenario-list">
          {removedScenarios.length === 0 ? (
            <p>{t("inspectionPrototype.toolbar.noRemovedScenarios")}</p>
          ) : (
            removedScenarios.map((scenario) => (
              <article key={scenario.id}>
                <div>
                  <strong>{scenario.label}</strong>
                  <span>{t("inspectionPrototype.toolbar.removedScenarioPreserved")}</span>
                </div>
                <Button size="small" onClick={() => restoreScenario(scenario)}>
                  {t("inspectionPrototype.toolbar.restoreScenario")}
                </Button>
              </article>
            ))
          )}
        </div>
      </Modal>
      <Modal
        open={photoEditor !== null}
        title={t("inspectionPrototype.photoEditor.title")}
        width={820}
        onCancel={() => setPhotoEditor(null)}
        footer={
          <Button onClick={() => setPhotoEditor(null)}>
            {t("inspectionPrototype.photoEditor.close")}
          </Button>
        }
      >
        <div className="photo-editor-prototype">
          <div className="photo-editor-stage">
            <span>{photoEditor}</span>
            <i className="annotation-box annotation-one" />
            <i className="annotation-box annotation-two" />
          </div>
          <div className="photo-editor-tools">
            <Button>{t("inspectionPrototype.photoEditor.crop")}</Button>
            <Button>{t("inspectionPrototype.photoEditor.rotate")}</Button>
            <Button>{t("inspectionPrototype.photoEditor.rectangle")}</Button>
            <Button>{t("inspectionPrototype.photoEditor.reset")}</Button>
          </div>
        </div>
      </Modal>
    </section>
  );
}

function MaterialPanel({
  placement = "side",
  target,
  flowIssues,
  issuesOpen,
  onIssuesOpenChange,
  onClose,
}: {
  placement?: "side" | "bottom";
  target: TargetKey;
  flowIssues: FlowIssue[];
  issuesOpen: boolean;
  onIssuesOpenChange: (open: boolean) => void;
  onClose?: () => void;
}) {
  const { t } = useTranslation();
  const { fitView, getNode, setNodes } = useReactFlow();
  const [qrOpen, setQrOpen] = useState(false);
  const [activeTab, setActiveTab] = useState("photos");
  const [copied, setCopied] = useState(false);
  const [selectedTools, setSelectedTools] = useState<string[]>(["Wireshark 4.4.5"]);
  const [notApplicable, setNotApplicable] = useState(false);
  const [criteria, setCriteria] = useState([true, true, false]);
  const uploadUrl = "http://192.168.1.12:5173/upload/prototype-session";

  return (
    <aside className={`material-panel material-panel-${placement}`}>
      <div className="material-panel-heading">
        <div>
          <span>{t("inspectionPrototype.currentDestination")}</span>
          <strong>6.2.3／{target}</strong>
        </div>
        <div className="material-panel-heading-actions">
          <Button size="small" onClick={() => setQrOpen(true)}>
            {t("inspectionPrototype.otherDeviceUpload")}
          </Button>
          {onClose && (
            <Button size="small" onClick={onClose}>
              {t("inspectionPrototype.flowIssues.collapse")}
            </Button>
          )}
        </div>
      </div>
      {issuesOpen && (
        <section className="flow-issues-panel">
          <div>
            <strong>{t("inspectionPrototype.flowIssues.title")}</strong>
            <button type="button" onClick={() => onIssuesOpenChange(false)}>
              {t("inspectionPrototype.flowIssues.collapse")}
            </button>
          </div>
          {flowIssues.length === 0 ? (
            <p>{t("inspectionPrototype.flowIssues.none")}</p>
          ) : (
            flowIssues.map((issue) => (
              <button
                type="button"
                key={issue.id}
                onClick={() => {
                  const node = getNode(issue.nodeId);
                  if (!node) return;
                  setNodes((current) =>
                    current.map((candidate) => ({
                      ...candidate,
                      selected: candidate.id === issue.nodeId,
                    })),
                  );
                  void fitView({ nodes: [node], padding: 0.28, duration: 300 });
                }}
              >
                {issue.label}
              </button>
            ))
          )}
        </section>
      )}
      <section className="work-tools">
        <div>
          <strong>{t("inspectionPrototype.workTools")}</strong>
          <small>{t("inspectionPrototype.workToolsHint")}</small>
        </div>
        {["Wireshark 4.4.5", "Zenmap 7.95"].map((tool) => (
          <Checkbox
            key={tool}
            checked={selectedTools.includes(tool)}
            onChange={(event) =>
              setSelectedTools((current) =>
                event.target.checked
                  ? [...current.filter((value) => value !== "N/A" && value !== tool), tool]
                  : current.filter((value) => value !== tool),
              )
            }
          >
            {tool}
          </Checkbox>
        ))}
        <Checkbox
          checked={selectedTools.includes("N/A")}
          onChange={(event) => setSelectedTools(event.target.checked ? ["N/A"] : [])}
        >
          {t("inspectionPrototype.na")}
        </Checkbox>
      </section>
      <section className="work-judgement">
        <div>
          <strong>{t("inspectionPrototype.judgement.title")}</strong>
          <small>{t("inspectionPrototype.judgement.logic")}</small>
        </div>
        <Checkbox
          checked={notApplicable}
          onChange={(event) => setNotApplicable(event.target.checked)}
        >
          {t("inspectionPrototype.judgement.notApplicable")}
        </Checkbox>
        {[
          t("inspectionPrototype.judgement.condition1"),
          t("inspectionPrototype.judgement.condition2"),
          t("inspectionPrototype.judgement.condition3"),
        ].map((label, index) => (
          <Checkbox
            key={label}
            disabled={notApplicable}
            checked={criteria[index]}
            onChange={(event) =>
              setCriteria((current) =>
                current.map((value, candidateIndex) =>
                  candidateIndex === index ? event.target.checked : value,
                ),
              )
            }
          >
            {label}
          </Checkbox>
        ))}
        <div className="judgement-summary">
          <span>{t("inspectionPrototype.judgement.current")}</span>
          <Tag color={notApplicable ? "default" : criteria.every(Boolean) ? "success" : "warning"}>
            {notApplicable
              ? t("inspectionPrototype.results.na")
              : criteria.every(Boolean)
                ? t("inspectionPrototype.results.pass")
                : t("inspectionPrototype.results.inProgress")}
          </Tag>
        </div>
      </section>
      <Tabs
        size="small"
        activeKey={activeTab}
        onChange={setActiveTab}
        items={[
          { key: "photos", label: t("inspectionPrototype.photos") },
          { key: "files", label: t("inspectionPrototype.fileRoom") },
          { key: "trash", label: t("inspectionPrototype.trash") },
        ]}
      />
      {activeTab === "photos" && (
        <div className="material-photo-grid">
          {photoAssets.map((asset, index) => (
            <article
              key={asset.id}
              className="material-photo-card"
              draggable
              onDragStart={(event) => {
                event.dataTransfer.setData("application/x-uavshield-photo", asset.id);
                event.dataTransfer.effectAllowed = "copy";
              }}
            >
              <div className={`material-photo-preview tone-${asset.tone}`}>
                {String(index + 1).padStart(2, "0")}
              </div>
              <div>
                <strong>{asset.name}</strong>
                <Tag color={asset.used ? "processing" : "default"}>
                  {asset.used ? t("inspectionPrototype.used") : t("inspectionPrototype.unused")}
                </Tag>
              </div>
            </article>
          ))}
        </div>
      )}
      {activeTab === "files" && (
        <div className="material-file-list">
          <article>
            <strong>檔案_001_Wireshark封包</strong>
            <span>capture-uav-wifi.pcapng · 1.8 GB</span>
            <Tag color="success">{t("inspectionPrototype.normal")}</Tag>
          </article>
          <article>
            <strong>檔案_002_掃描結果</strong>
            <span>scan-result.xml · 12 MB</span>
            <Tag color="success">{t("inspectionPrototype.normal")}</Tag>
          </article>
        </div>
      )}
      {activeTab === "trash" && (
        <div className="material-trash-view">
          <strong>2026-11-16</strong>
          <span>{t("inspectionPrototype.trashSummary")}</span>
          <Button size="small">{t("inspectionPrototype.openTrash")}</Button>
        </div>
      )}
      <Modal
        open={qrOpen}
        title={t("inspectionPrototype.qr.title")}
        onCancel={() => setQrOpen(false)}
        footer={null}
      >
        <div className="qr-upload-modal">
          <QRCode value={uploadUrl} size={210} />
          <p>{t("inspectionPrototype.qr.validity")}</p>
          <Input value={uploadUrl} readOnly />
          <Button
            type="primary"
            onClick={() => {
              void navigator.clipboard?.writeText(uploadUrl);
              setCopied(true);
            }}
          >
            {copied ? t("inspectionPrototype.qr.copied") : t("inspectionPrototype.qr.copy")}
          </Button>
        </div>
      </Modal>
    </aside>
  );
}

function ProjectNavigation({
  screen,
  onScreenChange,
  compact = false,
  collapsed = false,
  onCollapsedChange,
}: {
  screen: ScreenKey;
  onScreenChange: (screen: ScreenKey) => void;
  compact?: boolean;
  collapsed?: boolean;
  onCollapsedChange?: (collapsed: boolean) => void;
}) {
  const { t } = useTranslation();
  const entries: Array<{ key: ScreenKey; label: string; short: string; meta?: string }> = [
    {
      key: "overview",
      label: t("inspectionPrototype.navigation.overview"),
      short: t("inspectionPrototype.navigation.shortOverview"),
    },
    {
      key: "information",
      label: t("inspectionPrototype.navigation.information"),
      short: t("inspectionPrototype.navigation.shortInformation"),
    },
    {
      key: "tools",
      label: t("inspectionPrototype.navigation.tools"),
      short: t("inspectionPrototype.navigation.shortTools"),
    },
    {
      key: "inspection",
      label: t("inspectionPrototype.navigation.inspection"),
      short: t("inspectionPrototype.navigation.shortInspection"),
      meta: "12 / 18",
    },
  ];
  return (
    <nav
      aria-label={t("projectWorkspace.mainNav.label")}
      className={`project-navigation${compact ? " is-compact" : ""}${
        collapsed ? " is-collapsed" : ""
      }`}
    >
      {!compact && onCollapsedChange && (
        <button
          type="button"
          className="project-navigation-toggle"
          onClick={() => onCollapsedChange(!collapsed)}
        >
          {collapsed
            ? t("inspectionPrototype.navigation.expand")
            : t("inspectionPrototype.navigation.collapse")}
        </button>
      )}
      {!compact && !collapsed && (
        <div className="project-navigation-heading">
          <span>{t("inspectionPrototype.projectLabel")}</span>
          <strong>{t("inspectionPrototype.projectName")}</strong>
          <small>{t("inspectionPrototype.standardName")}</small>
        </div>
      )}
      {entries.map((entry) => (
        <button
          type="button"
          key={entry.key}
          aria-label={entry.label}
          className={screen === entry.key ? "is-active" : ""}
          onClick={() => onScreenChange(entry.key)}
        >
          <span className="project-navigation-short">{entry.short}</span>
          <span className="project-navigation-label">{entry.label}</span>
          {entry.meta && <small className="project-navigation-meta">{entry.meta}</small>}
        </button>
      ))}
    </nav>
  );
}

function ItemNavigation({
  horizontal = false,
  joint,
  onClose,
  onSelectItem,
}: {
  horizontal?: boolean;
  joint: boolean;
  onClose?: () => void;
  onSelectItem?: () => void;
}) {
  const { t } = useTranslation();
  const [expandedChapters, setExpandedChapters] = useState(() => new Set(["6"]));
  const groups = [
    {
      id: "6",
      name: t("inspectionPrototype.chapter6"),
      rows: [
        {
          id: "6.2.1",
          name: t("inspectionPrototype.item621"),
          status: "complete",
          targetStates: joint
            ? [
                {
                  target: "UAV＋GCS",
                  state: t("inspectionPrototype.complete"),
                  tone: "complete",
                },
              ]
            : [
                { target: "UAV", state: t("inspectionPrototype.complete"), tone: "complete" },
                { target: "GCS", state: t("inspectionPrototype.complete"), tone: "complete" },
              ],
        },
        {
          id: "6.2.3",
          name: t("inspectionPrototype.itemTitle"),
          status: "active",
          targetStates: joint
            ? [
                {
                  target: "UAV＋GCS",
                  state: t("inspectionPrototype.inProgress"),
                  tone: "active",
                },
              ]
            : [
                { target: "UAV", state: t("inspectionPrototype.inProgress"), tone: "active" },
                { target: "GCS", state: t("inspectionPrototype.notStarted"), tone: "waiting" },
              ],
        },
        {
          id: "6.4.1",
          name: t("inspectionPrototype.item641"),
          status: "waiting",
          targetStates: [
            {
              target: "UAV＋GCS",
              state: t("inspectionPrototype.notStarted"),
              tone: "waiting",
            },
          ],
        },
      ],
    },
    {
      id: "8.1",
      name: t("inspectionPrototype.chapter81"),
      rows: [
        {
          id: "8.1.1",
          name: t("inspectionPrototype.item811"),
          status: "waiting",
          targetStates: [
            { target: "UAV", state: t("inspectionPrototype.notStarted"), tone: "waiting" },
          ],
        },
      ],
    },
    {
      id: "8.2",
      name: t("inspectionPrototype.chapter82"),
      rows: [
        {
          id: "8.2.1",
          name: t("inspectionPrototype.item821"),
          status: "waiting",
          targetStates: joint
            ? [
                {
                  target: "UAV＋GCS",
                  state: t("inspectionPrototype.notStarted"),
                  tone: "waiting",
                },
              ]
            : [
                { target: "UAV", state: t("inspectionPrototype.notStarted"), tone: "waiting" },
                { target: "GCS", state: t("inspectionPrototype.notStarted"), tone: "waiting" },
              ],
        },
      ],
    },
  ];

  const renderRow = (row: {
    id: string;
    name: string;
    status: string;
    targetStates: Array<{ target: string; state: string; tone: string }>;
  }) => (
    <button
      key={row.id}
      type="button"
      className={`item-entry${row.status === "active" ? " is-active" : ""}`}
      onClick={onSelectItem}
    >
      <small>{row.id}</small>
      <span>{row.name}</span>
      <div className="item-target-statuses">
        {row.targetStates.map((targetState) => (
          <span key={targetState.target} className={`target-status tone-${targetState.tone}`}>
            <strong>{targetState.target}</strong>
            {targetState.state}
          </span>
        ))}
      </div>
    </button>
  );

  if (horizontal) {
    return (
      <nav className="item-navigation is-horizontal">
        {groups.flatMap((group) => group.rows).map(renderRow)}
      </nav>
    );
  }

  return (
    <nav className="item-navigation">
      <div className="item-navigation-heading">
        <strong>{t("inspectionPrototype.itemNavigation")}</strong>
        {onClose && (
          <button type="button" onClick={onClose}>
            {t("inspectionPrototype.flowIssues.collapse")}
          </button>
        )}
      </div>
      {groups.map((group) => {
        const expanded = expandedChapters.has(group.id);
        return (
          <section key={group.id} className="item-chapter-group">
            <button
              type="button"
              className="item-chapter-toggle"
              aria-expanded={expanded}
              onClick={() =>
                setExpandedChapters((current) => {
                  const next = new Set(current);
                  if (next.has(group.id)) next.delete(group.id);
                  else next.add(group.id);
                  return next;
                })
              }
            >
              <span>{group.name}</span>
              <small>{expanded ? "−" : "＋"}</small>
            </button>
            {expanded && <div className="item-chapter-items">{group.rows.map(renderRow)}</div>}
          </section>
        );
      })}
    </nav>
  );
}

function ProgressSummary({ style = "cards" }: { style?: "cards" | "table" | "lanes" }) {
  const { t } = useTranslation();
  const targets = [
    { name: "UAV", completed: 7, total: 10, inProgress: 2, percent: 70 },
    { name: "GCS", completed: 5, total: 8, inProgress: 1, percent: 63 },
  ];
  const chapters = [
    { name: t("inspectionPrototype.chapter6"), completed: 5, total: 8, inProgress: 2, percent: 63 },
    {
      name: t("inspectionPrototype.chapter81"),
      completed: 2,
      total: 4,
      inProgress: 1,
      percent: 50,
    },
    { name: t("inspectionPrototype.chapter82"), completed: 0, total: 6, inProgress: 0, percent: 0 },
  ];
  return (
    <div className={`progress-summary progress-summary-${style}`}>
      <section className="target-progress-section">
        <div className="section-heading">
          <span>{t("inspectionPrototype.overview.targetProgress")}</span>
          <small>{t("inspectionPrototype.overview.displayOnly")}</small>
        </div>
        <div className="target-progress-list">
          {targets.map((target) => (
            <article key={target.name}>
              <div className="progress-label-row">
                <strong>{target.name}</strong>
                <span>
                  {target.completed}／{target.total}
                </span>
              </div>
              <Progress percent={target.percent} showInfo={false} />
              <small>
                {t("inspectionPrototype.overview.inProgressCount", { count: target.inProgress })}
              </small>
            </article>
          ))}
        </div>
      </section>
      <section className="chapter-progress-section">
        <div className="section-heading">
          <span>{t("inspectionPrototype.overview.chapterProgress")}</span>
        </div>
        <div className="chapter-progress-list">
          {chapters.map((chapter) => (
            <article key={chapter.name}>
              <div className="progress-label-row">
                <strong>{chapter.name}</strong>
                <span>
                  {chapter.completed}／{chapter.total}
                </span>
              </div>
              <Progress percent={chapter.percent} showInfo={false} />
              <small>
                {t("inspectionPrototype.overview.inProgressCount", { count: chapter.inProgress })}
              </small>
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}

function Overview({
  style,
  onScreenChange,
}: {
  style: "cards" | "table" | "lanes";
  onScreenChange: (screen: ScreenKey) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className={`prototype-overview overview-${style}`}>
      <header className="overview-hero">
        <div>
          <span>{t("inspectionPrototype.overview.eyebrow")}</span>
          <h2>{t("inspectionPrototype.projectName")}</h2>
          <p>{t("inspectionPrototype.overview.summary")}</p>
        </div>
        <div className="overview-actions">
          <Button onClick={() => onScreenChange("information")}>
            {t("inspectionPrototype.navigation.information")}
          </Button>
          <Button type="primary" onClick={() => onScreenChange("inspection")}>
            {t("inspectionPrototype.overview.enterInspection")}
          </Button>
        </div>
      </header>
      <ProgressSummary style={style} />
      <section className="overview-activity">
        <div className="section-heading">
          <span>{t("inspectionPrototype.overview.recent")}</span>
        </div>
        <div className="activity-row">
          <Tag color="processing">6.2.3／UAV</Tag>
          <span>{t("inspectionPrototype.overview.recentDetail")}</span>
          <small>{t("inspectionPrototype.overview.recentTime")}</small>
        </div>
      </section>
    </div>
  );
}

function InformationScreen() {
  const { t } = useTranslation();
  return (
    <div className="prototype-placeholder-screen">
      <span>{t("inspectionPrototype.navigation.information")}</span>
      <h2>{t("inspectionPrototype.projectName")}</h2>
      <div className="information-grid">
        <label>
          {t("inspectionPrototype.information.client")}
          <Input defaultValue="智飛科技股份有限公司" />
        </label>
        <label>
          {t("inspectionPrototype.information.uavModel")}
          <Input defaultValue="UAV-X8" />
        </label>
        <label>
          {t("inspectionPrototype.information.gcsModel")}
          <Input defaultValue="GCS-PRO" />
        </label>
        <label>
          {t("inspectionPrototype.information.inspectors")}
          <Input defaultValue="王曉明、陳小美" />
        </label>
      </div>
      <Button type="primary">{t("projectWorkspace.saveProject")}</Button>
    </div>
  );
}

function ToolsScreen() {
  const { t } = useTranslation();
  const tools = [
    ["Wireshark", "4.4.5", t("inspectionPrototype.toolsScreen.snapshot")],
    ["Zenmap", "7.95", t("inspectionPrototype.toolsScreen.snapshot")],
    ["Defender", "1.429", t("inspectionPrototype.toolsScreen.projectOnly")],
  ];
  return (
    <div className="prototype-placeholder-screen">
      <div className="placeholder-heading-row">
        <div>
          <span>{t("inspectionPrototype.navigation.tools")}</span>
          <h2>{t("inspectionPrototype.toolsScreen.title")}</h2>
        </div>
        <div>
          <Button>{t("inspectionPrototype.toolsScreen.addFromGlobal")}</Button>
          <Button type="primary">{t("inspectionPrototype.toolsScreen.addProjectTool")}</Button>
        </div>
      </div>
      <div className="prototype-tool-table">
        <div className="tool-table-head">
          <span>{t("inspectionPrototype.toolsScreen.name")}</span>
          <span>{t("inspectionPrototype.toolsScreen.version")}</span>
          <span>{t("inspectionPrototype.toolsScreen.source")}</span>
        </div>
        {tools.map(([name, version, source]) => (
          <div key={name}>
            <strong>{name}</strong>
            <span>{version}</span>
            <Tag>{source}</Tag>
          </div>
        ))}
      </div>
    </div>
  );
}

function InspectionHeader({
  joint,
  onJointChange,
  target,
  onTargetChange,
  itemNavigationOpen,
  materialPanelOpen,
  onToggleItemNavigation,
  onToggleMaterialPanel,
  showPanelControls,
}: {
  joint: boolean;
  onJointChange: (joint: boolean) => void;
  target: TargetKey;
  onTargetChange: (target: TargetKey) => void;
  itemNavigationOpen: boolean;
  materialPanelOpen: boolean;
  onToggleItemNavigation: () => void;
  onToggleMaterialPanel: () => void;
  showPanelControls: boolean;
}) {
  const { t } = useTranslation();
  return (
    <header className="inspection-work-header">
      <div>
        <span>{t("inspectionPrototype.breadcrumb")}</span>
        <h2>6.2.3 {t("inspectionPrototype.itemTitle")}</h2>
        <p>{t("inspectionPrototype.itemDescription")}</p>
      </div>
      {showPanelControls && (
        <div className="inspection-panel-controls">
          <Button
            size="small"
            type={itemNavigationOpen ? "primary" : "default"}
            aria-pressed={itemNavigationOpen}
            onClick={onToggleItemNavigation}
          >
            {t("inspectionPrototype.itemNavigation")}
          </Button>
          <Button
            size="small"
            type={materialPanelOpen ? "primary" : "default"}
            aria-pressed={materialPanelOpen}
            onClick={onToggleMaterialPanel}
          >
            {t("inspectionPrototype.materialsAndTools")}
          </Button>
        </div>
      )}
      <div className="inspection-mode-controls">
        <div className="inspection-mode-choice">
          <strong>{t("inspectionPrototype.inspectionMode")}</strong>
          <span className={!joint ? "is-active" : ""}>{t("inspectionPrototype.separate")}</span>
          <Switch
            checked={joint}
            aria-label={t("inspectionPrototype.inspectionMode")}
            onChange={onJointChange}
          />
          <span className={joint ? "is-active" : ""}>{t("inspectionPrototype.joint")}</span>
        </div>
        {joint ? (
          <Tag color="blue">UAV＋GCS</Tag>
        ) : (
          <Segmented
            value={target}
            options={["UAV", "GCS"]}
            onChange={(value) => onTargetChange(value as TargetKey)}
          />
        )}
        <Tag color="processing">{t("inspectionPrototype.inProgress")}</Tag>
      </div>
    </header>
  );
}

type WorkspacePanelState = {
  activeOverlay: OverlayPanel;
  itemNavigationOpen: boolean;
  materialPanelOpen: boolean;
  closeItemNavigation: () => void;
  closeMaterialPanel: () => void;
  selectItem: () => void;
  toggleItemNavigation: () => void;
  toggleMaterialPanel: () => void;
};

function InspectionWorkspace({
  variant,
  panelState,
}: {
  variant: "A" | "B" | "C";
  panelState?: WorkspacePanelState;
}) {
  const { t } = useTranslation();
  const [joint, setJoint] = useState(false);
  const [target, setTarget] = useState<TargetKey>("UAV");
  const [completedTargets, setCompletedTargets] = useState<Set<TargetKey>>(() => new Set());
  const [flowIssues, setFlowIssues] = useState<FlowIssue[]>([]);
  const [issuesOpen, setIssuesOpen] = useState(false);
  const itemNavigationOpen = panelState?.itemNavigationOpen ?? true;
  const materialPanelOpen = panelState?.materialPanelOpen ?? true;
  const changeJoint = (next: boolean) => {
    const applyChange = () => {
      setJoint(next);
      setTarget(next ? "UAV＋GCS" : "UAV");
    };
    if (!completedTargets.has(target)) {
      applyChange();
      return;
    }
    Modal.confirm({
      title: t("inspectionPrototype.modeChange.title"),
      content: next
        ? t("inspectionPrototype.modeChange.toJoint")
        : t("inspectionPrototype.modeChange.toSeparate"),
      okText: t("inspectionPrototype.modeChange.confirm"),
      cancelText: t("inspectionPrototype.canvas.cancel"),
      onOk: applyChange,
    });
  };
  const completeCurrentTarget = () =>
    setCompletedTargets((current) => new Set(current).add(target));
  const handleFlowIssuesChange = useCallback((issues: FlowIssue[]) => setFlowIssues(issues), []);
  const openIssues = useCallback(() => setIssuesOpen(true), []);
  const canvas = (
    <InspectionCanvas
      completed={completedTargets.has(target)}
      onComplete={completeCurrentTarget}
      onFlowIssuesChange={handleFlowIssuesChange}
      onOpenIssues={openIssues}
    />
  );
  return (
    <ReactFlowProvider>
      <div className={`inspection-workspace inspection-workspace-${variant.toLowerCase()}`}>
        <InspectionHeader
          joint={joint}
          onJointChange={changeJoint}
          target={target}
          onTargetChange={setTarget}
          itemNavigationOpen={itemNavigationOpen}
          materialPanelOpen={materialPanelOpen}
          onToggleItemNavigation={panelState?.toggleItemNavigation ?? (() => undefined)}
          onToggleMaterialPanel={panelState?.toggleMaterialPanel ?? (() => undefined)}
          showPanelControls={variant === "A"}
        />
        {variant === "A" && (
          <div
            className={`workbench-layout-a${
              itemNavigationOpen ? "" : " is-item-navigation-closed"
            }${materialPanelOpen ? "" : " is-material-panel-closed"}${
              panelState?.activeOverlay === "items" ? " is-items-overlay-active" : ""
            }`}
          >
            <ItemNavigation
              joint={joint}
              onClose={panelState?.closeItemNavigation}
              onSelectItem={panelState?.selectItem}
            />
            {canvas}
            <MaterialPanel
              target={target}
              flowIssues={flowIssues}
              issuesOpen={issuesOpen}
              onIssuesOpenChange={setIssuesOpen}
              onClose={panelState?.closeMaterialPanel}
            />
          </div>
        )}
        {variant === "B" && (
          <div className="workbench-layout-b">
            <ItemNavigation horizontal joint={joint} />
            {canvas}
            <MaterialPanel
              placement="bottom"
              target={target}
              flowIssues={flowIssues}
              issuesOpen={issuesOpen}
              onIssuesOpenChange={setIssuesOpen}
            />
          </div>
        )}
        {variant === "C" && (
          <div className="workbench-layout-c">
            <div className="queue-and-canvas">
              <ItemNavigation joint={joint} />
              {canvas}
            </div>
            <MaterialPanel
              target={target}
              flowIssues={flowIssues}
              issuesOpen={issuesOpen}
              onIssuesOpenChange={setIssuesOpen}
            />
          </div>
        )}
      </div>
    </ReactFlowProvider>
  );
}

function ScreenContent({
  screen,
  variant,
  onScreenChange,
}: {
  screen: ScreenKey;
  variant: "A" | "B" | "C";
  onScreenChange: (screen: ScreenKey) => void;
}) {
  if (screen === "overview")
    return (
      <Overview
        style={variant === "A" ? "cards" : variant === "B" ? "table" : "lanes"}
        onScreenChange={onScreenChange}
      />
    );
  if (screen === "information") return <InformationScreen />;
  if (screen === "tools") return <ToolsScreen />;
  return <InspectionWorkspace variant={variant} />;
}

type VariantProps = { screen: ScreenKey; onScreenChange: (screen: ScreenKey) => void };

function PrototypeAppHeader({ screen, onScreenChange }: VariantProps) {
  const { t } = useTranslation();
  const [qrOpen, setQrOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const uploadUrl = "http://192.168.1.12:5173/upload/prototype-session";
  const entries: Array<{ key: ScreenKey; label: string }> = [
    { key: "overview", label: t("inspectionPrototype.navigation.overview") },
    { key: "information", label: t("inspectionPrototype.navigation.information") },
    { key: "tools", label: t("inspectionPrototype.navigation.tools") },
    { key: "inspection", label: t("inspectionPrototype.navigation.inspection") },
  ];
  const activeEntry = entries.find((entry) => entry.key === screen) ?? entries[0];
  const projectFacts: Array<readonly [string, string]> = [
    [t("projectWorkspace.projectId"), "7f21464b-b437-42cd-a6bb-320974db53d4"],
    [t("projectWorkspace.path"), "C:\\UAVShield\\projects\\智飛高階檢測"],
    [t("projectWorkspace.standard"), t("inspectionPrototype.standardName")],
  ];
  const projectSummary = (
    <div className="prototype-project-summary">
      {projectFacts.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd title={value}>{value}</dd>
          <Button
            size="small"
            type="text"
            onClick={() => void navigator.clipboard?.writeText(value)}
          >
            {t("inspectionPrototype.qr.copy")}
          </Button>
        </div>
      ))}
    </div>
  );
  const systemItems = [
    t("workspaces.standards"),
    t("workspaces.projectInformation"),
    t("workspaces.inspectionTools"),
  ].map((label) => ({ key: label, label }));

  return (
    <header className="prototype-app-header">
      <div className="prototype-brand-context">
        <button
          type="button"
          className="prototype-brand"
          onClick={() => onScreenChange("overview")}
        >
          {t("app.name")}
        </button>
        <span className="prototype-header-divider" aria-hidden="true" />
        <Popover
          placement="bottomLeft"
          trigger="click"
          title={t("inspectionPrototype.projectSummary")}
          content={projectSummary}
        >
          <button type="button" className="prototype-project-context">
            <span>{t("inspectionPrototype.projectLabel")}</span>
            <strong>{t("inspectionPrototype.projectName")}</strong>
          </button>
        </Popover>
      </div>

      <ProjectNavigation compact screen={screen} onScreenChange={onScreenChange} />

      <Dropdown
        trigger={["click"]}
        menu={{
          selectedKeys: [screen],
          items: entries.map((entry) => ({ key: entry.key, label: entry.label })),
          onClick: ({ key }) => onScreenChange(key as ScreenKey),
        }}
      >
        <Button className="prototype-workspace-trigger">
          {activeEntry?.label ?? t("inspectionPrototype.workspaceMenu")}
        </Button>
      </Dropdown>

      <div className="prototype-header-actions">
        <Tag color="success">{t("projectWorkspace.saved")}</Tag>
        <Button className="prototype-header-upload" onClick={() => setQrOpen(true)}>
          {t("projectWorkspace.qrUpload.open")}
        </Button>
        <Dropdown trigger={["click"]} menu={{ items: systemItems }}>
          <Button className="prototype-header-management">{t("app.systemManagement")}</Button>
        </Dropdown>
        <Dropdown
          trigger={["click"]}
          menu={{
            items: [
              { key: "upload", label: t("projectWorkspace.qrUpload.open") },
              { type: "divider" },
              ...systemItems,
            ],
            onClick: ({ key }) => {
              if (key === "upload") setQrOpen(true);
            },
          }}
        >
          <Button className="prototype-header-more">{t("inspectionPrototype.headerMore")}</Button>
        </Dropdown>
        <Tag color="warning" className="prototype-header-tag">
          {t("inspectionPrototype.prototypeTag")}
        </Tag>
      </div>

      <Modal
        open={qrOpen}
        title={t("inspectionPrototype.qr.title")}
        onCancel={() => setQrOpen(false)}
        footer={null}
      >
        <div className="qr-upload-modal">
          <QRCode value={uploadUrl} size={210} />
          <p>{t("inspectionPrototype.qr.validity")}</p>
          <Input value={uploadUrl} readOnly />
          <Button
            type="primary"
            onClick={() => {
              void navigator.clipboard?.writeText(uploadUrl);
              setCopied(true);
            }}
          >
            {copied ? t("inspectionPrototype.qr.copied") : t("inspectionPrototype.qr.copy")}
          </Button>
        </div>
      </Modal>
    </header>
  );
}

function VariantA({ screen, onScreenChange }: VariantProps) {
  const compact = useMediaQuery("(max-width: 900px)");
  const [itemNavigationOpen, setItemNavigationOpen] = useState(() => !compact);
  const [materialPanelOpen, setMaterialPanelOpen] = useState(true);
  const [activeOverlay, setActiveOverlay] = useState<OverlayPanel>("materials");
  const restoreMaterialAfterItemNavigation = useRef(true);

  const openItemNavigation = () => {
    if (compact) {
      restoreMaterialAfterItemNavigation.current = materialPanelOpen;
      setMaterialPanelOpen(false);
      setActiveOverlay("items");
    }
    setItemNavigationOpen(true);
  };
  const closeItemNavigation = () => {
    setItemNavigationOpen(false);
    if (compact && restoreMaterialAfterItemNavigation.current) {
      setMaterialPanelOpen(true);
      setActiveOverlay("materials");
    }
  };
  const toggleItemNavigation = () => {
    if (itemNavigationOpen && (!compact || activeOverlay === "items")) {
      closeItemNavigation();
      return;
    }
    openItemNavigation();
  };
  const toggleMaterialPanel = () => {
    if (materialPanelOpen) {
      setMaterialPanelOpen(false);
      return;
    }
    if (compact) setItemNavigationOpen(false);
    setActiveOverlay("materials");
    setMaterialPanelOpen(true);
  };
  const panelState: WorkspacePanelState = {
    activeOverlay,
    itemNavigationOpen,
    materialPanelOpen,
    closeItemNavigation,
    closeMaterialPanel: () => setMaterialPanelOpen(false),
    selectItem: () => {
      if (compact) closeItemNavigation();
    },
    toggleItemNavigation,
    toggleMaterialPanel,
  };

  return (
    <div className="integrated-prototype integrated-variant-a">
      <PrototypeAppHeader screen={screen} onScreenChange={onScreenChange} />
      <main>
        {screen === "inspection" ? (
          <InspectionWorkspace variant="A" panelState={panelState} />
        ) : (
          <ScreenContent screen={screen} variant="A" onScreenChange={onScreenChange} />
        )}
      </main>
    </div>
  );
}

function VariantB({ screen, onScreenChange }: VariantProps) {
  const { t } = useTranslation();
  return (
    <div className="integrated-prototype integrated-variant-b">
      <header className="variant-b-topbar">
        <div>
          <span>{t("inspectionPrototype.projectLabel")}</span>
          <strong>{t("inspectionPrototype.projectName")}</strong>
        </div>
        <ProjectNavigation compact screen={screen} onScreenChange={onScreenChange} />
      </header>
      <main>
        <ScreenContent screen={screen} variant="B" onScreenChange={onScreenChange} />
      </main>
    </div>
  );
}

function VariantC({ screen, onScreenChange }: VariantProps) {
  const { t } = useTranslation();
  return (
    <div className="integrated-prototype integrated-variant-c">
      <header className="variant-c-masthead">
        <span>UAVSHIELD / {t("inspectionPrototype.projectLabel")}</span>
        <strong>{t("inspectionPrototype.projectName")}</strong>
      </header>
      <div className="variant-c-body">
        <ProjectNavigation screen={screen} onScreenChange={onScreenChange} />
        <main>
          <ScreenContent screen={screen} variant="C" onScreenChange={onScreenChange} />
        </main>
      </div>
    </div>
  );
}

const variants = ["A", "B", "C"] as const;
type VariantKey = (typeof variants)[number];

function isVariant(value: string | null): value is VariantKey {
  return value === "A" || value === "B" || value === "C";
}

function isScreenKey(value: string | null): value is ScreenKey {
  return (
    value === "overview" || value === "information" || value === "tools" || value === "inspection"
  );
}

function PrototypeSwitcher({ variant }: { variant: VariantKey }) {
  const { t } = useTranslation();
  const [searchParams, setSearchParams] = useSearchParams();
  const labels: Record<VariantKey, string> = {
    A: t("inspectionPrototype.variantA"),
    B: t("inspectionPrototype.variantB"),
    C: t("inspectionPrototype.variantC"),
  };
  const changeVariant = useCallback(
    (direction: -1 | 1) => {
      const index = variants.indexOf(variant);
      const next = variants[(index + direction + variants.length) % variants.length] ?? "A";
      const nextParams = new URLSearchParams(searchParams);
      nextParams.set("variant", next);
      setSearchParams(nextParams, { replace: true });
    },
    [searchParams, setSearchParams, variant],
  );
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target?.matches("input, textarea, select, [contenteditable='true']") ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey
      )
        return;
      if (event.key === "ArrowLeft") changeVariant(-1);
      if (event.key === "ArrowRight") changeVariant(1);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [changeVariant]);
  return (
    <div className="prototype-switcher" aria-label={t("inspectionPrototype.switcherLabel")}>
      <button type="button" onClick={() => changeVariant(-1)}>
        ←
      </button>
      <strong>
        {variant} — {labels[variant]}
      </strong>
      <button type="button" onClick={() => changeVariant(1)}>
        →
      </button>
    </div>
  );
}

export function InspectionWorkbenchPrototype() {
  const { t } = useTranslation();
  const [searchParams] = useSearchParams();
  const variantParam = searchParams.get("variant");
  const currentVariant: VariantKey = isVariant(variantParam) ? variantParam : "A";
  const screenParam = searchParams.get("screen");
  const [screen, setScreen] = useState<ScreenKey>(
    isScreenKey(screenParam) ? screenParam : "overview",
  );
  return (
    <div className="inspection-prototype-viewport">
      <div className="inspection-prototype-wide">
        {currentVariant !== "A" && (
          <div className="prototype-notice">
            <Tag color="warning">{t("inspectionPrototype.prototypeTag")}</Tag>
            <span>{t("inspectionPrototype.prototypeNotice")}</span>
          </div>
        )}
        {currentVariant === "A" && <VariantA screen={screen} onScreenChange={setScreen} />}
        {currentVariant === "B" && <VariantB screen={screen} onScreenChange={setScreen} />}
        {currentVariant === "C" && <VariantC screen={screen} onScreenChange={setScreen} />}
      </div>
      {import.meta.env.DEV && currentVariant !== "A" && (
        <PrototypeSwitcher variant={currentVariant} />
      )}
    </div>
  );
}
