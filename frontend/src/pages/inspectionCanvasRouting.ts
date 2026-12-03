/**
 * Pure orthogonal connection routing for the inspection canvas (ticket 02).
 *
 * The router has no React or DOM dependency: callers pass handle anchors,
 * obstacle cards, an optional routing rectangle and a clearance. It returns an
 * ordered list of orthogonal points plus their bounding rectangle. The route is
 * deterministic for one input, so layout bounds and rendered edges agree.
 *
 * Obstacles are inflated by the clearance; source and target cards are only
 * used to keep the line from crossing them, never to push the anchors away.
 * When no route keeps the requested clearance the caller-visible result falls
 * back to 0px clearance and finally to the shortest orthogonal path. Nodes are
 * never moved.
 *
 * This router is intentionally a small point-to-point search rather than elkjs.
 * elkjs is a whole-graph layout engine: running it on every drag frame would
 * re-layout the entire canvas just to move one fixed-position card. Live edge
 * routing only needs obstacles, two anchors and a bounded grid, so a local
 * Dijkstra keeps node positions untouched and the per-frame cost small.
 */

export type RouteSide = "top" | "right" | "bottom" | "left";

export type RoutePoint = { x: number; y: number };

export type RouteRect = { x: number; y: number; width: number; height: number };

export type RouteBounds = {
  left?: number;
  top?: number;
  right?: number;
  bottom?: number;
};

export type ResolvedRouteBounds = {
  left: number;
  top: number;
  right: number;
  bottom: number;
};

export type RouteAnchor = {
  point: RoutePoint;
  side: RouteSide;
  /** The card the anchor belongs to; the route never crosses its interior. */
  card?: RouteRect;
};

export type OrthogonalRouteInput = {
  source: RouteAnchor;
  target: RouteAnchor;
  /** Raw card rectangles; the router applies the clearance itself. */
  obstacles: RouteRect[];
  bounds?: RouteBounds;
  clearance?: number;
};

export type RouteFallback = "none" | "zero-clearance" | "shortest";

export type OrthogonalRoute = {
  points: RoutePoint[];
  bounds: ResolvedRouteBounds;
  /** Clearance the returned route actually keeps. */
  clearance: number;
  fallback: RouteFallback;
};

/** One request in a multi-edge routing pass; `id` gives a stable route order. */
export type OrthogonalRouteRequest = OrthogonalRouteInput & { id: string };

/** A routed edge returned by {@link routeOrthogonalPaths}. */
export type RoutedOrthogonalPath = OrthogonalRoute & { id: string };

/** Card clearance. Ticket 08 raised this from 8px so lines never brush a card. */
export const ROUTE_CLEARANCE = 16;

/** Parallel segments keep at least this distance outside a shared handle. */
export const ROUTE_LANE_SEPARATION = 8;

/** Overlap directly beside a shared source/target handle is allowed within this. */
export const ROUTE_CONVERGENCE_RADIUS = 16;

/** Visible break one committed line leaves at a crossing (ticket 09). */
export const ROUTE_CROSSING_GAP = 6;

const EPSILON = 0.01;
const BEND_PENALTY = 24;
const LANE_EPSILON = 0.001;

const SIDE_VECTOR: Record<RouteSide, RoutePoint> = {
  top: { x: 0, y: -1 },
  right: { x: 1, y: 0 },
  bottom: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
};

export function inflateRect(rect: RouteRect, clearance: number): RouteRect {
  return {
    x: rect.x - clearance,
    y: rect.y - clearance,
    width: rect.width + clearance * 2,
    height: rect.height + clearance * 2,
  };
}

function normalizeRect(rect: RouteRect): RouteRect {
  const x = Math.min(rect.x, rect.x + rect.width);
  const y = Math.min(rect.y, rect.y + rect.height);
  return {
    x,
    y,
    width: Math.abs(rect.width),
    height: Math.abs(rect.height),
  };
}

function pointInsideRect(point: RoutePoint, rect: RouteRect): boolean {
  return (
    point.x > rect.x + EPSILON &&
    point.x < rect.x + rect.width - EPSILON &&
    point.y > rect.y + EPSILON &&
    point.y < rect.y + rect.height - EPSILON
  );
}

/** True when a horizontal or vertical segment crosses the rectangle interior. */
function segmentCrossesRect(from: RoutePoint, to: RoutePoint, rect: RouteRect): boolean {
  if (Math.abs(from.y - to.y) <= EPSILON) {
    const segmentLeft = Math.min(from.x, to.x);
    const segmentRight = Math.max(from.x, to.x);
    return (
      from.y > rect.y + EPSILON &&
      from.y < rect.y + rect.height - EPSILON &&
      segmentRight > rect.x + EPSILON &&
      segmentLeft < rect.x + rect.width - EPSILON
    );
  }
  if (Math.abs(from.x - to.x) <= EPSILON) {
    const segmentTop = Math.min(from.y, to.y);
    const segmentBottom = Math.max(from.y, to.y);
    return (
      from.x > rect.x + EPSILON &&
      from.x < rect.x + rect.width - EPSILON &&
      segmentBottom > rect.y + EPSILON &&
      segmentTop < rect.y + rect.height - EPSILON
    );
  }
  // Non-orthogonal segments are never produced, but treat them as crossing so
  // a bug cannot silently pass the obstacle check.
  return true;
}

function pointWithinBounds(x: number, y: number, bounds: RouteBounds | undefined): boolean {
  if (bounds === undefined) {
    return true;
  }
  if (bounds.left !== undefined && x < bounds.left - EPSILON) return false;
  if (bounds.top !== undefined && y < bounds.top - EPSILON) return false;
  if (bounds.right !== undefined && x > bounds.right + EPSILON) return false;
  if (bounds.bottom !== undefined && y > bounds.bottom + EPSILON) return false;
  return true;
}

function offsetPoint(point: RoutePoint, side: RouteSide, distance: number): RoutePoint {
  const vector = SIDE_VECTOR[side];
  return { x: point.x + vector.x * distance, y: point.y + vector.y * distance };
}

/** Keep a handle stub inside the routing rectangle; the stub shrinks at an edge. */
function portPoint(
  point: RoutePoint,
  side: RouteSide,
  distance: number,
  bounds: RouteBounds | undefined,
): RoutePoint {
  const port = offsetPoint(point, side, distance);
  if (bounds?.left !== undefined && port.x < bounds.left) port.x = bounds.left;
  if (bounds?.right !== undefined && port.x > bounds.right) port.x = bounds.right;
  if (bounds?.top !== undefined && port.y < bounds.top) port.y = bounds.top;
  if (bounds?.bottom !== undefined && port.y > bounds.bottom) port.y = bounds.bottom;
  return port;
}

function uniqueSorted(values: number[]): number[] {
  const sorted = [...values].sort((a, b) => a - b);
  const unique: number[] = [];
  for (const value of sorted) {
    const previous = unique[unique.length - 1];
    if (previous === undefined || Math.abs(value - previous) > 1e-6) {
      unique.push(value);
    }
  }
  return unique;
}

/** Merge duplicate and collinear points while preserving the two anchors. */
function mergeRoutePoints(points: RoutePoint[]): RoutePoint[] {
  const deduped: RoutePoint[] = [];
  for (const point of points) {
    const previous = deduped[deduped.length - 1];
    if (
      previous !== undefined &&
      Math.abs(previous.x - point.x) <= EPSILON &&
      Math.abs(previous.y - point.y) <= EPSILON
    ) {
      continue;
    }
    deduped.push(point);
  }
  const merged: RoutePoint[] = [];
  for (const point of deduped) {
    const previous = merged[merged.length - 1];
    const beforePrevious = merged[merged.length - 2];
    if (previous !== undefined && beforePrevious !== undefined) {
      const horizontal =
        Math.abs(beforePrevious.y - previous.y) <= EPSILON &&
        Math.abs(previous.y - point.y) <= EPSILON;
      const vertical =
        Math.abs(beforePrevious.x - previous.x) <= EPSILON &&
        Math.abs(previous.x - point.x) <= EPSILON;
      if (horizontal || vertical) {
        merged[merged.length - 1] = point;
        continue;
      }
    }
    merged.push(point);
  }
  return merged;
}

type HeapEntry = { cost: number; state: number };

function heapPush(heap: HeapEntry[], entry: HeapEntry): void {
  heap.push(entry);
  let index = heap.length - 1;
  while (index > 0) {
    const parent = (index - 1) >> 1;
    const parentEntry = heap[parent];
    const current = heap[index];
    if (parentEntry === undefined || current === undefined) break;
    if (
      parentEntry.cost < current.cost ||
      (parentEntry.cost === current.cost && parentEntry.state <= current.state)
    ) {
      break;
    }
    heap[parent] = current;
    heap[index] = parentEntry;
    index = parent;
  }
}

function heapPop(heap: HeapEntry[]): HeapEntry | undefined {
  const first = heap[0];
  const last = heap.pop();
  if (first === undefined || heap.length === 0 || last === undefined) {
    return first;
  }
  heap[0] = last;
  let index = 0;
  while (true) {
    const left = index * 2 + 1;
    const right = left + 1;
    let smallest = index;
    const smallestEntry = heap[smallest];
    const leftEntry = heap[left];
    if (
      leftEntry !== undefined &&
      (smallestEntry === undefined ||
        leftEntry.cost < smallestEntry.cost ||
        (leftEntry.cost === smallestEntry.cost && leftEntry.state < smallestEntry.state))
    ) {
      smallest = left;
    }
    const smallestNow = heap[smallest];
    const rightEntry = heap[right];
    if (
      rightEntry !== undefined &&
      (smallestNow === undefined ||
        rightEntry.cost < smallestNow.cost ||
        (rightEntry.cost === smallestNow.cost && rightEntry.state < smallestNow.state))
    ) {
      smallest = right;
    }
    if (smallest === index) break;
    const current = heap[index];
    const target = heap[smallest];
    if (current === undefined || target === undefined) break;
    heap[index] = target;
    heap[smallest] = current;
    index = smallest;
  }
  return first;
}

const DIRECTION_VECTORS: readonly RoutePoint[] = [
  { x: 1, y: 0 },
  { x: -1, y: 0 },
  { x: 0, y: 1 },
  { x: 0, y: -1 },
];
const OPPOSITE_DIRECTION = [1, 0, 3, 2] as const;

function directionOfSide(side: RouteSide): number {
  if (side === "right") return 0;
  if (side === "left") return 1;
  if (side === "bottom") return 2;
  return 3;
}

type SegmentProfile = {
  orientation: "horizontal" | "vertical";
  coordinate: number;
  start: number;
  end: number;
};

/** One already-routed edge segment, reserved for later edges in the same pass. */
type ReservedSegment = SegmentProfile & {
  source: RoutePoint;
  target: RoutePoint;
};

function segmentProfile(from: RoutePoint, to: RoutePoint): SegmentProfile | null {
  if (Math.abs(from.y - to.y) <= EPSILON) {
    return {
      orientation: "horizontal",
      coordinate: from.y,
      start: Math.min(from.x, to.x),
      end: Math.max(from.x, to.x),
    };
  }
  if (Math.abs(from.x - to.x) <= EPSILON) {
    return {
      orientation: "vertical",
      coordinate: from.x,
      start: Math.min(from.y, to.y),
      end: Math.max(from.y, to.y),
    };
  }
  return null;
}

function samePoint(first: RoutePoint, second: RoutePoint): boolean {
  return Math.abs(first.x - second.x) <= EPSILON && Math.abs(first.y - second.y) <= EPSILON;
}

/** An overlapping parallel pair closer than the lane separation, or null. */
function parallelConflict(
  candidate: SegmentProfile,
  reserved: SegmentProfile,
): { start: number; end: number } | null {
  if (candidate.orientation !== reserved.orientation) {
    return null;
  }
  if (
    Math.abs(candidate.coordinate - reserved.coordinate) >=
    ROUTE_LANE_SEPARATION - LANE_EPSILON
  ) {
    return null;
  }
  const start = Math.max(candidate.start, reserved.start);
  const end = Math.min(candidate.end, reserved.end);
  return end - start > EPSILON ? { start, end } : null;
}

/** Shared-handle convergence is allowed only inside the fixed radius. */
function overlapNearSharedAnchor(
  candidate: SegmentProfile,
  reserved: ReservedSegment,
  anchor: RoutePoint,
): boolean {
  if (!samePoint(reserved.source, anchor) && !samePoint(reserved.target, anchor)) {
    return false;
  }
  const overlap = parallelConflict(candidate, reserved);
  if (overlap === null) {
    return false;
  }
  const anchorCoordinate = candidate.orientation === "horizontal" ? anchor.x : anchor.y;
  return (
    overlap.start >= anchorCoordinate - ROUTE_CONVERGENCE_RADIUS - EPSILON &&
    overlap.end <= anchorCoordinate + ROUTE_CONVERGENCE_RADIUS + EPSILON
  );
}

/** Whether a search segment would overlap an earlier route in the same lane. */
function conflictsReservedSegment(
  from: RoutePoint,
  to: RoutePoint,
  reserved: readonly ReservedSegment[],
): boolean {
  const candidate = segmentProfile(from, to);
  if (candidate === null) {
    return true;
  }
  return reserved.some((segment) => parallelConflict(candidate, segment) !== null);
}

/** Source/target stubs may meet only at a shared handle, never further out. */
function conflictsReservedStub(
  from: RoutePoint,
  to: RoutePoint,
  anchor: RoutePoint,
  reserved: readonly ReservedSegment[],
): boolean {
  const candidate = segmentProfile(from, to);
  if (candidate === null) {
    return true;
  }
  return reserved.some(
    (segment) =>
      parallelConflict(candidate, segment) !== null &&
      !overlapNearSharedAnchor(candidate, segment, anchor),
  );
}

function reservedSegmentsOf(
  points: RoutePoint[],
  source: RoutePoint,
  target: RoutePoint,
): ReservedSegment[] {
  const segments: ReservedSegment[] = [];
  for (let index = 1; index < points.length; index += 1) {
    const profile = segmentProfile(points[index - 1]!, points[index]!);
    if (profile !== null) {
      segments.push({ ...profile, source, target });
    }
  }
  return segments;
}

type SearchResult = { points: RoutePoint[] } | null;

/** A* is unnecessary: the grid is small, so deterministic Dijkstra with a
  bend penalty finds the shortest tidy orthogonal route. */
function searchRoute(
  input: OrthogonalRouteInput,
  clearance: number,
  reserved: readonly ReservedSegment[],
): SearchResult {
  const collisionRects: RouteRect[] = input.obstacles.map((rect) =>
    inflateRect(normalizeRect(rect), clearance),
  );
  if (input.source.card !== undefined) {
    collisionRects.push(normalizeRect(input.source.card));
  }
  if (input.target.card !== undefined) {
    collisionRects.push(normalizeRect(input.target.card));
  }
  const stub = clearance;
  const sourcePort = portPoint(input.source.point, input.source.side, stub, input.bounds);
  const targetPort = portPoint(input.target.point, input.target.side, stub, input.bounds);

  const xValues: number[] = [sourcePort.x, targetPort.x];
  const yValues: number[] = [sourcePort.y, targetPort.y];
  for (const rect of collisionRects) {
    xValues.push(rect.x, rect.x + rect.width);
    yValues.push(rect.y, rect.y + rect.height);
  }
  // Lane lines let a later edge run parallel to an earlier one at the required
  // separation instead of reusing its segment.
  for (const segment of reserved) {
    if (segment.orientation === "horizontal") {
      yValues.push(segment.coordinate - ROUTE_LANE_SEPARATION);
      yValues.push(segment.coordinate + ROUTE_LANE_SEPARATION);
    } else {
      xValues.push(segment.coordinate - ROUTE_LANE_SEPARATION);
      xValues.push(segment.coordinate + ROUTE_LANE_SEPARATION);
    }
  }
  if (input.bounds?.left !== undefined) xValues.push(input.bounds.left);
  if (input.bounds?.right !== undefined) xValues.push(input.bounds.right);
  if (input.bounds?.top !== undefined) yValues.push(input.bounds.top);
  if (input.bounds?.bottom !== undefined) yValues.push(input.bounds.bottom);
  // Keep a little room outside the raw extents so a route can leave a handle
  // facing away from its target and come back without reversing into the card.
  const margin = ROUTE_CLEARANCE * 3;
  xValues.push(Math.min(...xValues) - margin, Math.max(...xValues) + margin);
  yValues.push(Math.min(...yValues) - margin, Math.max(...yValues) + margin);

  const rawXs = uniqueSorted(xValues).filter((value) =>
    pointWithinBounds(value, sourcePort.y, {
      left: input.bounds?.left,
      right: input.bounds?.right,
    }),
  );
  const rawYs = uniqueSorted(yValues).filter((value) =>
    pointWithinBounds(sourcePort.x, value, {
      top: input.bounds?.top,
      bottom: input.bounds?.bottom,
    }),
  );
  // Anchors always exist in the grid; the filters above keep them because the
  // anchors already satisfy the same bounds.
  const xs = rawXs.length > 0 ? rawXs : [sourcePort.x, targetPort.x];
  const ys = rawYs.length > 0 ? rawYs : [sourcePort.y, targetPort.y];
  const sourceXi = xs.findIndex((value) => Math.abs(value - sourcePort.x) <= 1e-6);
  const sourceYi = ys.findIndex((value) => Math.abs(value - sourcePort.y) <= 1e-6);
  const targetXi = xs.findIndex((value) => Math.abs(value - targetPort.x) <= 1e-6);
  const targetYi = ys.findIndex((value) => Math.abs(value - targetPort.y) <= 1e-6);
  if (sourceXi < 0 || sourceYi < 0 || targetXi < 0 || targetYi < 0) {
    return null;
  }
  const nx = xs.length;
  const ny = ys.length;
  const pointFor = (xi: number, yi: number): RoutePoint => ({
    x: xs[xi] ?? sourcePort.x,
    y: ys[yi] ?? sourcePort.y,
  });
  const pointValid = (xi: number, yi: number): boolean => {
    const point = pointFor(xi, yi);
    if (!pointWithinBounds(point.x, point.y, input.bounds)) {
      return false;
    }
    return !collisionRects.some((rect) => pointInsideRect(point, rect));
  };
  const segmentClear = (from: RoutePoint, to: RoutePoint): boolean =>
    !collisionRects.some((rect) => segmentCrossesRect(from, to, rect)) &&
    !conflictsReservedSegment(from, to, reserved);

  const stateCount = nx * ny * 4;
  const distances = new Float64Array(stateCount);
  distances.fill(Number.POSITIVE_INFINITY);
  const previous = new Int32Array(stateCount);
  previous.fill(-1);
  const settled = new Uint8Array(stateCount);
  const startDir = directionOfSide(input.source.side);
  const startState = (sourceYi * nx + sourceXi) * 4 + startDir;
  distances[startState] = 0;
  const heap: HeapEntry[] = [];
  heapPush(heap, { cost: 0, state: startState });
  const targetXiYi = [targetXi, targetYi] as const;
  let bestGoalState = -1;
  let bestGoalCost = Number.POSITIVE_INFINITY;

  while (heap.length > 0) {
    const entry = heapPop(heap);
    if (entry === undefined) break;
    if (settled[entry.state] === 1) continue;
    settled[entry.state] = 1;
    if (entry.cost > bestGoalCost) break;
    const dir = entry.state % 4;
    const cell = (entry.state - dir) / 4;
    const xi = cell % nx;
    const yi = (cell - xi) / nx;
    if (xi === targetXiYi[0] && yi === targetXiYi[1]) {
      if (entry.cost < bestGoalCost) {
        bestGoalCost = entry.cost;
        bestGoalState = entry.state;
      }
      continue;
    }
    const from = pointFor(xi, yi);
    for (let nextDir = 0; nextDir < 4; nextDir += 1) {
      if (nextDir === OPPOSITE_DIRECTION[dir]) {
        continue;
      }
      const vector = DIRECTION_VECTORS[nextDir];
      if (vector === undefined) continue;
      let nextXi = xi;
      let nextYi = yi;
      if (vector.x !== 0) {
        nextXi = xi + vector.x;
        if (nextXi < 0 || nextXi >= nx) continue;
      } else {
        nextYi = yi + vector.y;
        if (nextYi < 0 || nextYi >= ny) continue;
      }
      if (!pointValid(nextXi, nextYi)) continue;
      const to = pointFor(nextXi, nextYi);
      if (!segmentClear(from, to)) continue;
      const length = Math.abs(to.x - from.x) + Math.abs(to.y - from.y);
      const cost = entry.cost + length + (nextDir === dir ? 0 : BEND_PENALTY);
      const nextState = (nextYi * nx + nextXi) * 4 + nextDir;
      if (cost < distances[nextState]!) {
        distances[nextState] = cost;
        previous[nextState] = entry.state;
        heapPush(heap, { cost, state: nextState });
      }
    }
  }

  if (bestGoalState < 0) {
    return null;
  }
  const reversed: RoutePoint[] = [];
  let current = bestGoalState;
  while (current >= 0) {
    const dir = current % 4;
    const cell = (current - dir) / 4;
    const xi = cell % nx;
    const yi = (cell - xi) / nx;
    reversed.push(pointFor(xi, yi));
    current = previous[current] ?? -1;
  }
  reversed.reverse();
  const points = mergeRoutePoints([input.source.point, ...reversed, input.target.point]);
  if (points.length < 2) {
    return null;
  }
  points[0] = input.source.point;
  points[points.length - 1] = input.target.point;
  if (
    conflictsReservedStub(points[0]!, points[1]!, input.source.point, reserved) ||
    conflictsReservedStub(
      points[points.length - 2]!,
      points[points.length - 1]!,
      input.target.point,
      reserved,
    )
  ) {
    return null;
  }
  return { points };
}

function shortestOrthogonalPath(input: OrthogonalRouteInput): RoutePoint[] {
  const stub = ROUTE_CLEARANCE;
  const sourcePort = offsetPoint(input.source.point, input.source.side, stub);
  const targetPort = offsetPoint(input.target.point, input.target.side, stub);
  const sourceHorizontal = input.source.side === "left" || input.source.side === "right";
  const targetHorizontal = input.target.side === "left" || input.target.side === "right";
  let middle: RoutePoint[];
  if (sourceHorizontal && targetHorizontal) {
    const midX =
      Math.abs(sourcePort.x - targetPort.x) <= EPSILON
        ? sourcePort.x + ROUTE_CLEARANCE * 3
        : (sourcePort.x + targetPort.x) / 2;
    middle = [sourcePort, { x: midX, y: sourcePort.y }, { x: midX, y: targetPort.y }, targetPort];
  } else if (!sourceHorizontal && !targetHorizontal) {
    const midY =
      Math.abs(sourcePort.y - targetPort.y) <= EPSILON
        ? sourcePort.y + ROUTE_CLEARANCE * 3
        : (sourcePort.y + targetPort.y) / 2;
    middle = [sourcePort, { x: sourcePort.x, y: midY }, { x: targetPort.x, y: midY }, targetPort];
  } else if (sourceHorizontal) {
    middle = [sourcePort, { x: targetPort.x, y: sourcePort.y }, targetPort];
  } else {
    middle = [sourcePort, { x: sourcePort.x, y: targetPort.y }, targetPort];
  }
  const points = mergeRoutePoints([input.source.point, ...middle, input.target.point]);
  points[0] = input.source.point;
  points[points.length - 1] = input.target.point;
  return points;
}

function boundsFor(points: RoutePoint[]): ResolvedRouteBounds {
  let left = Number.POSITIVE_INFINITY;
  let top = Number.POSITIVE_INFINITY;
  let right = Number.NEGATIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  for (const point of points) {
    left = Math.min(left, point.x);
    top = Math.min(top, point.y);
    right = Math.max(right, point.x);
    bottom = Math.max(bottom, point.y);
  }
  return {
    left: Number.isFinite(left) ? left : 0,
    top: Number.isFinite(top) ? top : 0,
    right: Number.isFinite(right) ? right : 0,
    bottom: Number.isFinite(bottom) ? bottom : 0,
  };
}

function routeOne(
  input: OrthogonalRouteInput,
  reserved: readonly ReservedSegment[],
): OrthogonalRoute {
  const requested = input.clearance ?? ROUTE_CLEARANCE;
  const primary = searchRoute(input, requested, reserved);
  if (primary !== null) {
    return {
      points: primary.points,
      bounds: boundsFor(primary.points),
      clearance: requested,
      fallback: "none",
    };
  }
  if (requested > 0) {
    const zero = searchRoute(input, 0, reserved);
    if (zero !== null) {
      return {
        points: zero.points,
        bounds: boundsFor(zero.points),
        clearance: 0,
        fallback: "zero-clearance",
      };
    }
  }
  const points = shortestOrthogonalPath(input);
  return {
    points,
    bounds: boundsFor(points),
    clearance: 0,
    fallback: "shortest",
  };
}

/** Route one committed connection and apply the required fallback order. */
export function routeOrthogonalPath(input: OrthogonalRouteInput): OrthogonalRoute {
  return routeOne(input, []);
}

/** Route a group of committed connections without collinear overlaps.

  Edges are planned in a stable id order. Each finished route reserves its
  segments, so later edges either take a parallel lane at least
  `ROUTE_LANE_SEPARATION` away or cross them perpendicularly. The source and
  target stubs are exempt only when both routes share that exact handle, which
  keeps multiple branches meeting a result readable. Every edge keeps the
  single-edge fallback order: clearance, then zero clearance, then shortest.
  */
export function routeOrthogonalPaths(
  inputs: readonly OrthogonalRouteRequest[],
): RoutedOrthogonalPath[] {
  const ordered = [...inputs].sort((first, second) =>
    first.id < second.id ? -1 : first.id > second.id ? 1 : 0,
  );
  const reserved: ReservedSegment[] = [];
  const routed: RoutedOrthogonalPath[] = [];
  for (const input of ordered) {
    const route = routeOne(input, reserved);
    reserved.push(...reservedSegmentsOf(route.points, input.source.point, input.target.point));
    routed.push({ id: input.id, ...route });
  }
  return routed;
}

function formatCoordinate(value: number): string {
  return `${Math.round(value * 1000) / 1000}`;
}

/** Convert ordered orthogonal points to an SVG path with small rounded corners. */
export function orthogonalPathData(points: RoutePoint[], radius = 12): string {
  const cleaned = mergeRoutePoints(points);
  if (cleaned.length === 0) {
    return "";
  }
  const first = cleaned[0]!;
  let data = `M ${formatCoordinate(first.x)} ${formatCoordinate(first.y)}`;
  if (cleaned.length === 1) {
    return data;
  }
  for (let index = 1; index < cleaned.length - 1; index += 1) {
    const previous = cleaned[index - 1]!;
    const current = cleaned[index]!;
    const next = cleaned[index + 1]!;
    const incoming = Math.abs(current.x - previous.x) + Math.abs(current.y - previous.y);
    const outgoing = Math.abs(next.x - current.x) + Math.abs(next.y - current.y);
    const corner = Math.min(radius, incoming / 2, outgoing / 2);
    if (corner <= 0.01) {
      data += ` L ${formatCoordinate(current.x)} ${formatCoordinate(current.y)}`;
      continue;
    }
    const inUnitX = Math.sign(current.x - previous.x);
    const inUnitY = Math.sign(current.y - previous.y);
    const outUnitX = Math.sign(next.x - current.x);
    const outUnitY = Math.sign(next.y - current.y);
    const startX = current.x - inUnitX * corner;
    const startY = current.y - inUnitY * corner;
    const endX = current.x + outUnitX * corner;
    const endY = current.y + outUnitY * corner;
    data += ` L ${formatCoordinate(startX)} ${formatCoordinate(startY)}`;
    data += ` Q ${formatCoordinate(current.x)} ${formatCoordinate(current.y)} ${formatCoordinate(endX)} ${formatCoordinate(endY)}`;
  }
  const last = cleaned[cleaned.length - 1]!;
  data += ` L ${formatCoordinate(last.x)} ${formatCoordinate(last.y)}`;
  return data;
}

/** One committed route handed to the crossing pass. */
export type CrossingRoute = { id: string; points: readonly RoutePoint[] };

/** One visible break on the route that loses a crossing. */
export type RouteCrossingGap = {
  /** Route that is broken at this crossing. */
  edgeId: string;
  /** Route that stays continuous through the crossing. */
  otherId: string;
  /** Crossing point shared by both routes. */
  point: RoutePoint;
  /** Start of the removed span, earlier along the broken route. */
  start: RoutePoint;
  /** End of the removed span, later along the broken route. */
  end: RoutePoint;
};

type RouteSegment = { from: RoutePoint; to: RoutePoint };

function segmentsOfRoute(points: readonly RoutePoint[]): RouteSegment[] {
  const segments: RouteSegment[] = [];
  for (let index = 1; index < points.length; index += 1) {
    const from = points[index - 1]!;
    const to = points[index]!;
    if (segmentProfile(from, to) !== null) {
      segments.push({ from, to });
    }
  }
  return segments;
}

function pointDistance(first: RoutePoint, second: RoutePoint): number {
  return Math.hypot(first.x - second.x, first.y - second.y);
}

/** Proper perpendicular crossing of two orthogonal segments, else null.
  Endpoint touches are not crossings: a bend merely meeting another line does not
  read as the two passing over each other. */
function properCrossing(first: RouteSegment, second: RouteSegment): RoutePoint | null {
  const firstProfile = segmentProfile(first.from, first.to);
  const secondProfile = segmentProfile(second.from, second.to);
  if (firstProfile === null || secondProfile === null) {
    return null;
  }
  if (firstProfile.orientation === secondProfile.orientation) {
    return null;
  }
  const horizontal = firstProfile.orientation === "horizontal" ? firstProfile : secondProfile;
  const vertical = firstProfile.orientation === "vertical" ? firstProfile : secondProfile;
  const x = vertical.coordinate;
  const y = horizontal.coordinate;
  if (x <= horizontal.start + EPSILON || x >= horizontal.end - EPSILON) {
    return null;
  }
  if (y <= vertical.start + EPSILON || y >= vertical.end - EPSILON) {
    return null;
  }
  return { x, y };
}

function sharedAnchors(first: CrossingRoute, second: CrossingRoute): RoutePoint[] {
  const anchors: RoutePoint[] = [];
  const firstSource = first.points[0];
  const secondSource = second.points[0];
  if (
    firstSource !== undefined &&
    secondSource !== undefined &&
    samePoint(firstSource, secondSource)
  ) {
    anchors.push(firstSource);
  }
  const firstTarget = first.points[first.points.length - 1];
  const secondTarget = second.points[second.points.length - 1];
  if (
    firstTarget !== undefined &&
    secondTarget !== undefined &&
    samePoint(firstTarget, secondTarget)
  ) {
    anchors.push(firstTarget);
  }
  return anchors;
}

function pointAlongSegment(
  from: RoutePoint,
  to: RoutePoint,
  distanceFromStart: number,
): RoutePoint {
  const length = pointDistance(from, to);
  if (length <= EPSILON) {
    return { x: from.x, y: from.y };
  }
  const ratio = Math.min(1, Math.max(0, distanceFromStart / length));
  return {
    x: from.x + (to.x - from.x) * ratio,
    y: from.y + (to.y - from.y) * ratio,
  };
}

/** Removed span centred on a crossing, clamped to the owned segment. */
function gapSpan(
  segment: RouteSegment,
  crossing: RoutePoint,
): { start: RoutePoint; end: RoutePoint } {
  const offset = pointDistance(segment.from, crossing);
  const half = ROUTE_CROSSING_GAP / 2;
  return {
    start: pointAlongSegment(segment.from, segment.to, offset - half),
    end: pointAlongSegment(segment.from, segment.to, offset + half),
  };
}

/** Find every proper crossing and assign its gap to one route deterministically.

  Routes are ordered by id, so swapping input order never changes which line
  breaks. The larger id loses the crossing and the other line stays continuous.
  Crossings within {@link ROUTE_CONVERGENCE_RADIUS} of a shared source or target
  anchor are left whole so converging branches still meet at their handle.
  */
export function computeRouteCrossingGaps(routes: readonly CrossingRoute[]): RouteCrossingGap[] {
  const ordered = routes
    .filter((route) => route.points.length >= 2)
    .sort((first, second) => (first.id < second.id ? -1 : first.id > second.id ? 1 : 0));
  const gaps: RouteCrossingGap[] = [];
  const seen = new Set<string>();
  for (let firstIndex = 0; firstIndex < ordered.length; firstIndex += 1) {
    const first = ordered[firstIndex]!;
    for (let secondIndex = firstIndex + 1; secondIndex < ordered.length; secondIndex += 1) {
      const second = ordered[secondIndex]!;
      if (first.id === second.id) {
        continue;
      }
      const anchors = sharedAnchors(first, second);
      const firstSegments = segmentsOfRoute(first.points);
      const secondSegments = segmentsOfRoute(second.points);
      for (const firstSegment of firstSegments) {
        for (const secondSegment of secondSegments) {
          const crossing = properCrossing(firstSegment, secondSegment);
          if (crossing === null) {
            continue;
          }
          if (
            anchors.some(
              (anchor) => pointDistance(anchor, crossing) <= ROUTE_CONVERGENCE_RADIUS + EPSILON,
            )
          ) {
            continue;
          }
          // Never cut the source or target stub itself: the arrow and the
          // handle attachment must survive even for a very short first/last
          // segment.
          const ownerStart = second.points[0]!;
          const ownerEnd = second.points[second.points.length - 1]!;
          const halfGap = ROUTE_CROSSING_GAP / 2;
          if (
            pointDistance(ownerStart, crossing) < halfGap - EPSILON ||
            pointDistance(ownerEnd, crossing) < halfGap - EPSILON
          ) {
            continue;
          }
          const key = `${second.id}|${crossing.x}|${crossing.y}`;
          if (seen.has(key)) {
            continue;
          }
          const span = gapSpan(secondSegment, crossing);
          if (pointDistance(span.start, span.end) <= EPSILON) {
            continue;
          }
          seen.add(key);
          gaps.push({
            edgeId: second.id,
            otherId: first.id,
            point: crossing,
            start: span.start,
            end: span.end,
          });
        }
      }
    }
  }
  return gaps;
}

/** Whether a gap span lies on one route segment, matched by geometry. */
function gapOnSegment(
  segment: RouteSegment,
  gap: Pick<RouteCrossingGap, "start" | "end">,
): { start: number; end: number } | null {
  const profile = segmentProfile(segment.from, segment.to);
  if (profile === null) {
    return null;
  }
  const contains = (point: RoutePoint): boolean => {
    if (profile.orientation === "horizontal") {
      return (
        Math.abs(point.y - profile.coordinate) <= EPSILON &&
        point.x >= profile.start - EPSILON &&
        point.x <= profile.end + EPSILON
      );
    }
    return (
      Math.abs(point.x - profile.coordinate) <= EPSILON &&
      point.y >= profile.start - EPSILON &&
      point.y <= profile.end + EPSILON
    );
  };
  if (!contains(gap.start) || !contains(gap.end)) {
    return null;
  }
  const first = pointDistance(segment.from, gap.start);
  const second = pointDistance(segment.from, gap.end);
  return { start: Math.min(first, second), end: Math.max(first, second) };
}

/** Split a route polyline into the fragments left after its gaps.

  Consecutive kept segments stay in one fragment, so rounded corners survive
  everywhere except the two ends of a gap. Gaps for other routes are ignored.
  */
export function routePathFragments(
  points: readonly RoutePoint[],
  gaps: readonly Pick<RouteCrossingGap, "start" | "end">[],
): RoutePoint[][] {
  if (points.length < 2) {
    return points.length === 1 ? [[points[0]!]] : [];
  }
  const fragments: RoutePoint[][] = [];
  let active: RoutePoint[] = [points[0]!];
  for (let index = 1; index < points.length; index += 1) {
    const segment = { from: points[index - 1]!, to: points[index]! };
    const length = pointDistance(segment.from, segment.to);
    if (length <= EPSILON) {
      continue;
    }
    const intervals = gaps
      .map((gap) => gapOnSegment(segment, gap))
      .filter((interval): interval is { start: number; end: number } => interval !== null)
      .sort((first, second) => first.start - second.start);
    let cursor = 0;
    for (const interval of intervals) {
      if (interval.end <= cursor + EPSILON) {
        continue;
      }
      const start = Math.max(0, interval.start);
      const end = Math.min(length, interval.end);
      if (start > cursor + EPSILON) {
        active.push(pointAlongSegment(segment.from, segment.to, start));
      }
      if (active.length >= 2) {
        fragments.push(active);
      }
      active = [];
      cursor = Math.max(cursor, end);
    }
    if (cursor < length - EPSILON) {
      if (active.length === 0) {
        active = [pointAlongSegment(segment.from, segment.to, cursor)];
      }
      active.push(segment.to);
    }
  }
  if (active.length >= 2) {
    fragments.push(active);
  }
  return fragments;
}

/** Render a route as several subpaths by cutting its crossing gaps. */
export function orthogonalPathDataWithGaps(
  points: readonly RoutePoint[],
  gaps: readonly Pick<RouteCrossingGap, "start" | "end">[],
  radius = 12,
): string {
  return routePathFragments(points, gaps)
    .map((fragment) => orthogonalPathData(fragment, radius))
    .filter((data) => data !== "")
    .join(" ");
}

/** Point halfway along the route polyline, used for labels and badges. */
export function routePathMidpoint(points: RoutePoint[]): RoutePoint {
  if (points.length === 0) {
    return { x: 0, y: 0 };
  }
  if (points.length === 1) {
    return points[0]!;
  }
  let total = 0;
  for (let index = 1; index < points.length; index += 1) {
    const previous = points[index - 1]!;
    const current = points[index]!;
    total += Math.abs(current.x - previous.x) + Math.abs(current.y - previous.y);
  }
  let remaining = total / 2;
  for (let index = 1; index < points.length; index += 1) {
    const previous = points[index - 1]!;
    const current = points[index]!;
    const length = Math.abs(current.x - previous.x) + Math.abs(current.y - previous.y);
    if (remaining <= length && length > 0) {
      const ratio = remaining / length;
      return {
        x: previous.x + (current.x - previous.x) * ratio,
        y: previous.y + (current.y - previous.y) * ratio,
      };
    }
    remaining -= length;
  }
  return points[points.length - 1]!;
}
