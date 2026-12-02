import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import "../i18n";
import type { InspectionCanvasNode } from "../api/inspectionWork";
import { InspectionWorkCanvas } from "./InspectionWorkCanvas";
import type { WorkStructure } from "./inspectionCanvasLayout";

// jsdom cannot drive pointer geometry, so the resize control is replaced by two
// buttons: one reports a live resize, the other commits the released width.
const resizeHarness = vi.hoisted(() => ({
  nextWidth: 360,
}));

const capturedFlow = vi.hoisted(() => ({
  current: null as Record<string, unknown> | null,
}));

vi.mock("@xyflow/react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@xyflow/react")>();
  const React = await import("react");
  return {
    ...actual,
    ReactFlow: (props: Record<string, unknown>) => {
      capturedFlow.current = props;
      return React.createElement(actual.ReactFlow as never, props as never);
    },
    NodeResizeControl: (props: Record<string, unknown>) => {
      const nodeId = String(props["nodeId"] ?? "");
      const params = () => ({ x: 0, y: 0, width: resizeHarness.nextWidth, height: 100 });
      return React.createElement(
        "div",
        { "data-testid": `resize-${nodeId}` },
        React.createElement("button", {
          type: "button",
          "data-testid": `resize-live-${nodeId}`,
          onClick: () =>
            (props["onResize"] as ((event: unknown, next: unknown) => void) | undefined)?.(
              {},
              params(),
            ),
        }),
        React.createElement("button", {
          type: "button",
          "data-testid": `resize-end-${nodeId}`,
          onClick: () =>
            (props["onResizeEnd"] as ((event: unknown, next: unknown) => void) | undefined)?.(
              {},
              params(),
            ),
        }),
      );
    },
  };
});

function node(
  id: string,
  kind: InspectionCanvasNode["kind"],
  width?: number,
): InspectionCanvasNode {
  return {
    node_id: id,
    kind,
    text: "",
    ...(kind === "result" ? { result_type: "pass" as const } : {}),
    ...(width === undefined ? {} : { width }),
  };
}

function structure(operationWidth = 320): WorkStructure {
  return {
    common_steps: [node("step-1", "operation")],
    scenarios: [
      {
        scenario_id: "scenario-1",
        name: "",
        fields: {},
        field_values: {},
        excluded: false,
        nodes: [
          node("op-1", "operation", operationWidth),
          node("decision-1", "decision"),
          node("result-1", "result"),
        ],
        connections: [],
        answers: {},
      },
    ],
  };
}

function canvasElement(
  structureValue: WorkStructure,
  onResizeNode: (nodeId: string, width: number) => void,
) {
  const noop = vi.fn();
  return (
    <InspectionWorkCanvas
      structure={structureValue}
      testItemId="6.1.1"
      judgment={{ result: "pass", missing: [] }}
      fieldErrors={{}}
      commandsBlocked={false}
      focusScenarioId={null}
      flowProblems={[]}
      flowProblemsExpanded={false}
      onToggleFlowProblems={noop}
      onLocateFlowProblem={noop}
      locateRequest={null}
      commonFields={[]}
      commonFieldValues={{}}
      figureActions={{} as never}
      onFieldValueInput={noop}
      onFieldValueCommit={noop}
      onCreateField={vi.fn(async () => "field-1")}
      onAddScenario={noop}
      onRenameScenario={noop}
      onCommitScenarioRename={noop}
      onExcludeScenario={noop}
      onRestoreScenario={noop}
      onDeleteScenario={noop}
      onReorderScenarios={noop}
      onAddCommonStep={noop}
      onDeleteCommonStep={noop}
      onAddFirstStep={noop}
      onEditText={noop}
      onCommitText={noop}
      onAddNode={noop}
      onEditQuestion={noop}
      onEditOption={noop}
      onAddOption={noop}
      onDeleteOption={noop}
      onReorderOption={noop}
      onAnswer={noop}
      onDeleteNode={noop}
      onConnect={noop}
      onReconnect={noop}
      onDeleteConnection={noop}
      onDeleteSelection={noop}
      onEntryDeleteBlocked={noop}
      onMoveNodes={noop}
      onResizeNode={onResizeNode}
      canUndo={false}
      canRedo={false}
      onUndo={noop}
      onRedo={noop}
      onAutoLayout={noop}
      onCompleteInspection={noop}
      completionBlocked={false}
      locked={false}
      onReopenInspection={noop}
    />
  );
}

function renderCanvas(structureValue: WorkStructure = structure()): {
  onResizeNode: ReturnType<typeof vi.fn>;
  flowNodes: () => Array<Record<string, unknown>>;
  rerender: (next: WorkStructure) => void;
} {
  const onResizeNode = vi.fn();
  const view = render(canvasElement(structureValue, onResizeNode));
  return {
    onResizeNode,
    flowNodes: () =>
      (capturedFlow.current?.["nodes"] as Array<Record<string, unknown>> | undefined) ?? [],
    rerender: (next: WorkStructure) => {
      view.rerender(canvasElement(next, onResizeNode));
    },
  };
}

describe("節點寬度拖曳（票 04）", () => {
  it("操作、結果與共用步驟節點提供右下角拖曳點，判定節點沒有", () => {
    renderCanvas();

    expect(screen.getByTestId("resize-step-1")).toBeInTheDocument();
    expect(screen.getByTestId("resize-op-1")).toBeInTheDocument();
    expect(screen.getByTestId("resize-result-1")).toBeInTheDocument();
    expect(screen.queryByTestId("resize-decision-1")).not.toBeInTheDocument();
  });

  it("拖曳中即時套用寬度，放開才回報一次更新", () => {
    resizeHarness.nextWidth = 360;
    const canvas = renderCanvas();

    fireEvent.click(screen.getByTestId("resize-live-op-1"));
    const live = canvas.flowNodes().find((entry) => entry["id"] === "op-1");
    expect((live?.["style"] as Record<string, unknown> | undefined)?.["width"]).toBe(360);
    expect(canvas.onResizeNode).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId("resize-end-op-1"));
    expect(canvas.onResizeNode).toHaveBeenCalledTimes(1);
    expect(canvas.onResizeNode).toHaveBeenCalledWith("op-1", 360);
  });

  it("復原後寬度回到儲存結構的值，重做再套用調整後寬度", () => {
    resizeHarness.nextWidth = 360;
    const canvas = renderCanvas();

    fireEvent.click(screen.getByTestId("resize-live-op-1"));
    fireEvent.click(screen.getByTestId("resize-end-op-1"));
    canvas.rerender(structure(360));
    let operation = canvas.flowNodes().find((entry) => entry["id"] === "op-1");
    expect((operation?.["style"] as Record<string, unknown> | undefined)?.["width"]).toBe(360);

    // Undo restores the saved structure; the width must follow it rather than
    // the width cache left behind by the drag.
    canvas.rerender(structure(320));
    operation = canvas.flowNodes().find((entry) => entry["id"] === "op-1");
    expect((operation?.["style"] as Record<string, unknown> | undefined)?.["width"]).toBe(320);

    // Redo applies the resized structure again.
    canvas.rerender(structure(360));
    operation = canvas.flowNodes().find((entry) => entry["id"] === "op-1");
    expect((operation?.["style"] as Record<string, unknown> | undefined)?.["width"]).toBe(360);
  });

  it("拖曳超出範圍時停在 200 到 480 之間", () => {
    resizeHarness.nextWidth = 900;
    const canvas = renderCanvas();

    fireEvent.click(screen.getByTestId("resize-end-op-1"));
    expect(canvas.onResizeNode).toHaveBeenCalledWith("op-1", 480);

    canvas.onResizeNode.mockClear();
    resizeHarness.nextWidth = 100;
    fireEvent.click(screen.getByTestId("resize-end-op-1"));
    expect(canvas.onResizeNode).toHaveBeenCalledWith("op-1", 200);
  });

  it("儲存的寬度反映在節點樣式與情境框尺寸", () => {
    resizeHarness.nextWidth = 360;
    const canvas = renderCanvas();

    const operation = canvas.flowNodes().find((entry) => entry["id"] === "op-1");
    expect((operation?.["style"] as Record<string, unknown> | undefined)?.["width"]).toBe(320);
    const frame = canvas.flowNodes().find((entry) => entry["id"] === "scenario-1");
    const frameStyle = frame?.["style"] as Record<string, unknown> | undefined;
    expect(Number.parseFloat(String(frameStyle?.["width"]))).toBeGreaterThan(320 + 16);
  });
});
