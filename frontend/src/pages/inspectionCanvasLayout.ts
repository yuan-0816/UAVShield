import type { InspectionCanvasNode, InspectionScenario } from "../api/inspectionWork";

/** Pure layout for the formal inspection work canvas (ticket 05).

Positions are derived from the saved structure only: the system start point and
final result sit at the edges, shared steps form one linear row, and scenario
frames stack vertically between them with a uniform width.
*/

export type WorkStructure = {
  common_steps: InspectionCanvasNode[];
  scenarios: CanvasScenario[];
};

/** One scenario frame with its node list always present. */
export type CanvasScenario = {
  scenario_id: string;
  name: string;
  nodes: InspectionCanvasNode[];
};

/** Normalize an API payload into the fully-required canvas structure. */
export function normalizeWorkStructure(raw: {
  common_steps?: InspectionCanvasNode[] | null;
  scenarios?: InspectionScenario[] | null;
}): WorkStructure {
  return {
    common_steps: raw.common_steps ?? [],
    scenarios: (raw.scenarios ?? []).map((scenario) => ({
      scenario_id: scenario.scenario_id,
      name: scenario.name,
      nodes: scenario.nodes ?? [],
    })),
  };
}

export type CanvasPoint = { x: number; y: number };

export const CANVAS_LAYOUT = {
  start: { width: 140, height: 56 },
  step: { width: 200, height: 88 },
  stepGap: 64,
  addEntry: { width: 160, height: 44 },
  scenario: { width: 480, height: 180 },
  scenarioGap: 48,
  scenarioHeader: 48,
  scenarioPadding: 16,
  columnGap: 96,
  operation: { width: 200, height: 80 },
  final: { width: 160, height: 72 },
} as const;

export const SYSTEM_START_ID = "system-start";
export const SYSTEM_FINAL_ID = "system-final";
export const ADD_COMMON_STEP_ID = "system-add-common-step";

export type CanvasLayout = {
  start: CanvasPoint;
  addCommonStep: CanvasPoint;
  steps: Record<string, CanvasPoint>;
  scenarios: Record<string, CanvasPoint>;
  operations: Record<string, CanvasPoint>;
  final: CanvasPoint;
};

export function buildCanvasLayout(structure: WorkStructure): CanvasLayout {
  const { common_steps: steps, scenarios } = structure;
  const stepX = (index: number): number =>
    CANVAS_LAYOUT.start.width +
    CANVAS_LAYOUT.columnGap +
    index * (CANVAS_LAYOUT.step.width + CANVAS_LAYOUT.stepGap);
  const flowEndX =
    steps.length > 0
      ? stepX(steps.length - 1) + CANVAS_LAYOUT.step.width
      : CANVAS_LAYOUT.start.width;
  const scenarioX =
    steps.length === 0
      ? flowEndX + CANVAS_LAYOUT.columnGap + CANVAS_LAYOUT.addEntry.width + CANVAS_LAYOUT.columnGap
      : flowEndX + CANVAS_LAYOUT.columnGap;
  const finalX =
    scenarios.length > 0
      ? scenarioX + CANVAS_LAYOUT.scenario.width + CANVAS_LAYOUT.columnGap
      : flowEndX + CANVAS_LAYOUT.columnGap;
  const stackHeight =
    scenarios.length === 0
      ? 0
      : scenarios.length * CANVAS_LAYOUT.scenario.height +
        (scenarios.length - 1) * CANVAS_LAYOUT.scenarioGap;
  const centerY = stackHeight / 2;

  const stepPositions: Record<string, CanvasPoint> = {};
  steps.forEach((step, index) => {
    stepPositions[step.node_id] = {
      x: stepX(index),
      y: centerY - CANVAS_LAYOUT.step.height / 2,
    };
  });

  const scenarioPositions: Record<string, CanvasPoint> = {};
  const operationPositions: Record<string, CanvasPoint> = {};
  scenarios.forEach((scenario, index) => {
    const scenarioY = index * (CANVAS_LAYOUT.scenario.height + CANVAS_LAYOUT.scenarioGap);
    scenarioPositions[scenario.scenario_id] = { x: scenarioX, y: scenarioY };
    scenario.nodes.forEach((node) => {
      operationPositions[node.node_id] = {
        x: scenarioX + CANVAS_LAYOUT.scenarioPadding,
        y: scenarioY + CANVAS_LAYOUT.scenarioHeader + CANVAS_LAYOUT.scenarioPadding,
      };
    });
  });

  return {
    start: { x: 0, y: centerY - CANVAS_LAYOUT.start.height / 2 },
    addCommonStep: {
      x: CANVAS_LAYOUT.start.width + CANVAS_LAYOUT.columnGap,
      y: centerY - CANVAS_LAYOUT.addEntry.height / 2,
    },
    steps: stepPositions,
    scenarios: scenarioPositions,
    operations: operationPositions,
    final: { x: finalX, y: centerY - CANVAS_LAYOUT.final.height / 2 },
  };
}

export type CanvasOuterEdge = {
  id: string;
  source: string;
  target: string;
};

/** System-managed outer connections: start → shared steps → scenarios → final result. */
export function buildCanvasEdges(structure: WorkStructure): CanvasOuterEdge[] {
  const edges: CanvasOuterEdge[] = [];
  const connect = (source: string, target: string): void => {
    edges.push({ id: `outer:${source}->${target}`, source, target });
  };

  const chain = [SYSTEM_START_ID, ...structure.common_steps.map((step) => step.node_id)];
  for (let index = 1; index < chain.length; index += 1) {
    const source = chain[index - 1];
    const target = chain[index];
    if (source !== undefined && target !== undefined) {
      connect(source, target);
    }
  }
  const last = chain[chain.length - 1] ?? SYSTEM_START_ID;

  if (structure.scenarios.length === 0) {
    connect(last, SYSTEM_FINAL_ID);
    return edges;
  }
  for (const scenario of structure.scenarios) {
    connect(last, scenario.scenario_id);
  }
  for (const scenario of structure.scenarios) {
    connect(scenario.scenario_id, SYSTEM_FINAL_ID);
  }
  return edges;
}
