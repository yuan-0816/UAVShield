import { describe, expect, it } from "vitest";

import {
  computeRouteCrossingGaps,
  orthogonalPathData,
  orthogonalPathDataWithGaps,
  ROUTE_CONVERGENCE_RADIUS,
  ROUTE_CROSSING_GAP,
  ROUTE_LANE_SEPARATION,
  routeOrthogonalPath,
  routeOrthogonalPaths,
  routePathFragments,
  routePathMidpoint,
  type RouteBounds,
  type RoutePoint,
  type RouteRect,
  type RouteSide,
} from "./inspectionCanvasRouting";

/** A route point is on the border of an inflated obstacle only when touching it. */
function insideRect(point: RoutePoint, rect: RouteRect, clearance: number): boolean {
  const left = rect.x - clearance;
  const top = rect.y - clearance;
  const right = rect.x + rect.width + clearance;
  const bottom = rect.y + rect.height + clearance;
  return (
    point.x > left + 0.001 &&
    point.x < right - 0.001 &&
    point.y > top + 0.001 &&
    point.y < bottom - 0.001
  );
}

/** A segment enters an obstacle when its interior crosses the inflated interior. */
function segmentCrossesRect(
  from: RoutePoint,
  to: RoutePoint,
  rect: RouteRect,
  clearance: number,
): boolean {
  const left = rect.x - clearance;
  const top = rect.y - clearance;
  const right = rect.x + rect.width + clearance;
  const bottom = rect.y + rect.height + clearance;
  if (Math.abs(from.y - to.y) < 0.001) {
    const segmentLeft = Math.min(from.x, to.x);
    const segmentRight = Math.max(from.x, to.x);
    return (
      from.y > top + 0.001 &&
      from.y < bottom - 0.001 &&
      segmentRight > left + 0.001 &&
      segmentLeft < right - 0.001
    );
  }
  if (Math.abs(from.x - to.x) < 0.001) {
    const segmentTop = Math.min(from.y, to.y);
    const segmentBottom = Math.max(from.y, to.y);
    return (
      from.x > left + 0.001 &&
      from.x < right - 0.001 &&
      segmentBottom > top + 0.001 &&
      segmentTop < bottom - 0.001
    );
  }
  throw new Error(`not an orthogonal segment: ${JSON.stringify([from, to])}`);
}

function assertOrthogonal(points: RoutePoint[]): void {
  for (let index = 1; index < points.length; index += 1) {
    const previous = points[index - 1]!;
    const current = points[index]!;
    const horizontal = Math.abs(previous.y - current.y) < 0.001;
    const vertical = Math.abs(previous.x - current.x) < 0.001;
    expect(horizontal || vertical, `segment ${index} is orthogonal`).toBe(true);
  }
}

function assertAvoids(points: RoutePoint[], obstacles: RouteRect[], clearance: number): void {
  for (const obstacle of obstacles) {
    for (let index = 1; index < points.length; index += 1) {
      expect(
        segmentCrossesRect(points[index - 1]!, points[index]!, obstacle, clearance),
        `segment ${index} crosses ${JSON.stringify(obstacle)} at clearance ${clearance}`,
      ).toBe(false);
    }
  }
}

function assertWithin(points: RoutePoint[], bounds: RouteBounds): void {
  for (const point of points) {
    if (bounds.left !== undefined) expect(point.x).toBeGreaterThanOrEqual(bounds.left - 0.001);
    if (bounds.top !== undefined) expect(point.y).toBeGreaterThanOrEqual(bounds.top - 0.001);
    if (bounds.right !== undefined) expect(point.x).toBeLessThanOrEqual(bounds.right + 0.001);
    if (bounds.bottom !== undefined) expect(point.y).toBeLessThanOrEqual(bounds.bottom + 0.001);
  }
}

function sourceAt(point: RoutePoint, side: RouteSide) {
  return { point, side };
}

type RouteSegment = {
  orientation: "horizontal" | "vertical";
  coordinate: number;
  start: number;
  end: number;
};

/** Axis-aligned segments in path order; rounded SVG corners are not relevant here. */
function segmentsOf(points: RoutePoint[]): RouteSegment[] {
  const segments: RouteSegment[] = [];
  for (let index = 1; index < points.length; index += 1) {
    const from = points[index - 1]!;
    const to = points[index]!;
    if (Math.abs(from.y - to.y) < 0.001) {
      segments.push({
        orientation: "horizontal",
        coordinate: from.y,
        start: Math.min(from.x, to.x),
        end: Math.max(from.x, to.x),
      });
    } else if (Math.abs(from.x - to.x) < 0.001) {
      segments.push({
        orientation: "vertical",
        coordinate: from.x,
        start: Math.min(from.y, to.y),
        end: Math.max(from.y, to.y),
      });
    }
  }
  return segments;
}

function overlapLength(first: RouteSegment, second: RouteSegment): number {
  if (first.orientation !== second.orientation) {
    return 0;
  }
  return Math.max(0, Math.min(first.end, second.end) - Math.max(first.start, second.start));
}

/** Every overlapping parallel pair must keep the lane separation. */
function assertLaneSeparation(routes: Array<{ points: RoutePoint[] }>): void {
  for (let firstIndex = 0; firstIndex < routes.length; firstIndex += 1) {
    for (let secondIndex = firstIndex + 1; secondIndex < routes.length; secondIndex += 1) {
      const firstSegments = segmentsOf(routes[firstIndex]!.points);
      const secondSegments = segmentsOf(routes[secondIndex]!.points);
      for (const first of firstSegments) {
        for (const second of secondSegments) {
          if (first.orientation !== second.orientation) continue;
          if (overlapLength(first, second) <= 0.001) continue;
          expect(
            Math.abs(first.coordinate - second.coordinate),
            `並行線段 ${JSON.stringify(first)} 與 ${JSON.stringify(second)} 至少相隔 ${ROUTE_LANE_SEPARATION}px`,
          ).toBeGreaterThanOrEqual(ROUTE_LANE_SEPARATION - 0.001);
        }
      }
    }
  }
}

/** Longest collinear overlap between any two routes. */
function longestCollinearOverlap(routes: Array<{ points: RoutePoint[] }>): number {
  let longest = 0;
  for (let firstIndex = 0; firstIndex < routes.length; firstIndex += 1) {
    for (let secondIndex = firstIndex + 1; secondIndex < routes.length; secondIndex += 1) {
      for (const first of segmentsOf(routes[firstIndex]!.points)) {
        for (const second of segmentsOf(routes[secondIndex]!.points)) {
          if (first.orientation !== second.orientation) continue;
          if (Math.abs(first.coordinate - second.coordinate) > 0.001) continue;
          longest = Math.max(longest, overlapLength(first, second));
        }
      }
    }
  }
  return longest;
}

describe("連線直角繞線（票 02）", () => {
  it("沒有障礙時走直線，起點與終點接在指定方向的連接點", () => {
    const route = routeOrthogonalPath({
      source: sourceAt({ x: 0, y: 50 }, "right"),
      target: sourceAt({ x: 200, y: 50 }, "left"),
      obstacles: [],
    });

    expect(route.points[0]).toEqual({ x: 0, y: 50 });
    expect(route.points[route.points.length - 1]).toEqual({ x: 200, y: 50 });
    assertOrthogonal(route.points);
    expect(route.fallback).toBe("none");
  });

  it("避開擴張 16px 的卡片，從右側離開並由左側進入", () => {
    const obstacle: RouteRect = { x: 80, y: 20, width: 40, height: 60 };
    const route = routeOrthogonalPath({
      source: sourceAt({ x: 0, y: 50 }, "right"),
      target: sourceAt({ x: 200, y: 50 }, "left"),
      obstacles: [obstacle],
    });

    expect(route.clearance).toBe(16);
    expect(route.points[0]).toEqual({ x: 0, y: 50 });
    expect(route.points[route.points.length - 1]).toEqual({ x: 200, y: 50 });
    assertOrthogonal(route.points);
    assertAvoids(route.points, [obstacle], 16);
    // 第一段離開來源連接點往右，最後一段由左側進入目標。
    expect(route.points[1]!.x).toBeGreaterThan(0);
    expect(route.points[1]!.y).toBe(50);
    const beforeTarget = route.points[route.points.length - 2]!;
    expect(beforeTarget.x).toBeLessThan(200);
    expect(beforeTarget.y).toBe(50);
  });

  it("上方與下方連接點也沿著指定方向離開與進入", () => {
    const route = routeOrthogonalPath({
      source: sourceAt({ x: 50, y: 200 }, "bottom"),
      target: sourceAt({ x: 50, y: 0 }, "top"),
      obstacles: [],
    });

    expect(route.points[0]).toEqual({ x: 50, y: 200 });
    expect(route.points[1]!.y).toBeGreaterThan(200);
    expect(route.points[route.points.length - 1]).toEqual({ x: 50, y: 0 });
    const beforeTarget = route.points[route.points.length - 2]!;
    expect(beforeTarget.y).toBeLessThan(0);
  });

  it("路徑留在指定範圍內，遇到整排障礙時繞行", () => {
    const obstacle: RouteRect = { x: 80, y: 20, width: 40, height: 60 };
    const bounds: RouteBounds = { left: 0, top: 0, right: 200, bottom: 100 };
    const route = routeOrthogonalPath({
      source: sourceAt({ x: 0, y: 50 }, "right"),
      target: sourceAt({ x: 200, y: 50 }, "left"),
      obstacles: [obstacle],
      bounds,
    });

    assertWithin(route.points, bounds);
    assertAvoids(route.points, [obstacle], 16);
  });

  it("同一組輸入產生完全相同的路徑與邊界", () => {
    const input = {
      source: sourceAt({ x: 0, y: 50 }, "right" as const),
      target: sourceAt({ x: 200, y: 50 }, "left" as const),
      obstacles: [
        { x: 80, y: 20, width: 40, height: 60 },
        { x: 120, y: 70, width: 40, height: 30 },
      ],
    };
    const first = routeOrthogonalPath(input);
    const second = routeOrthogonalPath(input);

    expect(second).toEqual(first);
    expect(second.points).toEqual(first.points);
  });

  it("輸出邊界正好包住所有路徑點", () => {
    const route = routeOrthogonalPath({
      source: sourceAt({ x: 0, y: 50 }, "right"),
      target: sourceAt({ x: 200, y: 50 }, "left"),
      obstacles: [{ x: 80, y: 20, width: 40, height: 60 }],
    });

    const xs = route.points.map((point) => point.x);
    const ys = route.points.map((point) => point.y);
    expect(route.bounds).toEqual({
      left: Math.min(...xs),
      top: Math.min(...ys),
      right: Math.max(...xs),
      bottom: Math.max(...ys),
    });
  });

  it("16px 淨空無路時退回 0px 淨空，仍避開原始卡片", () => {
    // 兩張卡片的中間只留 10px 縫隙：16px 淨空會封死，0px 淨空可以直線通過。
    const upper: RouteRect = { x: 50, y: 0, width: 100, height: 45 };
    const lower: RouteRect = { x: 50, y: 55, width: 100, height: 45 };
    const bounds: RouteBounds = { left: 0, top: 0, right: 200, bottom: 100 };
    const route = routeOrthogonalPath({
      source: sourceAt({ x: 0, y: 50 }, "right"),
      target: sourceAt({ x: 200, y: 50 }, "left"),
      obstacles: [upper, lower],
      bounds,
    });

    expect(route.fallback).toBe("zero-clearance");
    expect(route.clearance).toBe(0);
    assertAvoids(route.points, [upper, lower], 0);
    assertWithin(route.points, bounds);
  });

  it("完全無路時退回最短直角路徑，端點維持不動", () => {
    const wallTop: RouteRect = { x: 90, y: -20, width: 20, height: 72 };
    const wallBottom: RouteRect = { x: 90, y: 48, width: 20, height: 72 };
    const bounds: RouteBounds = { left: 0, top: 0, right: 200, bottom: 100 };
    const route = routeOrthogonalPath({
      source: sourceAt({ x: 0, y: 50 }, "right"),
      target: sourceAt({ x: 200, y: 50 }, "left"),
      obstacles: [wallTop, wallBottom],
      bounds,
    });

    expect(route.fallback).toBe("shortest");
    expect(route.points[0]).toEqual({ x: 0, y: 50 });
    expect(route.points[route.points.length - 1]).toEqual({ x: 200, y: 50 });
    assertOrthogonal(route.points);
  });

  it("來源與目標卡片不會被自己的路徑穿過", () => {
    const sourceCard: RouteRect = { x: 0, y: 20, width: 40, height: 60 };
    const targetCard: RouteRect = { x: 160, y: 20, width: 40, height: 60 };
    const route = routeOrthogonalPath({
      source: { point: { x: 40, y: 50 }, side: "right", card: sourceCard },
      target: { point: { x: 160, y: 50 }, side: "left", card: targetCard },
      obstacles: [{ x: 80, y: 20, width: 40, height: 60 }],
    });

    for (const point of route.points) {
      expect(insideRect(point, sourceCard, 0)).toBe(false);
      expect(insideRect(point, targetCard, 0)).toBe(false);
    }
  });

  it("把路徑點轉成帶小圓角的 SVG path，中點落在實際路徑上", () => {
    const points: RoutePoint[] = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
      { x: 200, y: 100 },
    ];
    const path = orthogonalPathData(points, 12);
    expect(path.startsWith("M 0 0")).toBe(true);
    expect(path).toContain("Q");
    const midpoint = routePathMidpoint(points);
    expect(midpoint.x).toBe(100);
    expect(midpoint.y).toBeCloseTo(50, 5);
  });
});

function pointDistance(first: RoutePoint, second: RoutePoint): number {
  return Math.hypot(first.x - second.x, first.y - second.y);
}

function polylineLength(points: RoutePoint[]): number {
  let total = 0;
  for (let index = 1; index < points.length; index += 1) {
    total += pointDistance(points[index - 1]!, points[index]!);
  }
  return total;
}

describe("連線交叉斷口（票 09）", () => {
  const horizontal = {
    id: "edge-a",
    points: [
      { x: 0, y: 100 },
      { x: 200, y: 100 },
    ],
  };
  const vertical = {
    id: "edge-b",
    points: [
      { x: 100, y: 0 },
      { x: 100, y: 200 },
    ],
  };

  it("偵測垂直交叉並只在固定擁有者留下 6px 斷口", () => {
    const gaps = computeRouteCrossingGaps([horizontal, vertical]);

    expect(gaps).toHaveLength(1);
    const gap = gaps[0]!;
    expect(gap.edgeId).toBe("edge-b");
    expect(gap.otherId).toBe("edge-a");
    expect(gap.point).toEqual({ x: 100, y: 100 });
    expect(pointDistance(gap.start, gap.end)).toBeCloseTo(ROUTE_CROSSING_GAP, 5);
    // 斷口以交叉點為中心。
    expect(pointDistance(gap.start, gap.point)).toBeCloseTo(ROUTE_CROSSING_GAP / 2, 5);
    expect(pointDistance(gap.point, gap.end)).toBeCloseTo(ROUTE_CROSSING_GAP / 2, 5);
  });

  it("同一組輸入換順序仍得到相同擁有者與相同斷口", () => {
    const first = computeRouteCrossingGaps([horizontal, vertical]);
    const second = computeRouteCrossingGaps([vertical, horizontal]);

    expect(second).toEqual(first);
    expect(first.map((gap) => gap.edgeId)).toEqual(["edge-b"]);
    const brokenEdges = new Set(first.map((gap) => gap.edgeId));
    expect(brokenEdges.has("edge-a"), "另一條線必須保持連續").toBe(false);
  });

  it("同一組交叉不會重複產生相同斷口，且被穿過的線永不切開", () => {
    const duplicate = {
      id: "edge-c",
      points: [
        { x: 100, y: 0 },
        { x: 100, y: 200 },
      ],
    };
    const gaps = computeRouteCrossingGaps([horizontal, vertical, duplicate]);
    const keys = gaps.map((gap) => `${gap.edgeId}|${gap.point.x}|${gap.point.y}`);

    expect(new Set(keys).size).toBe(keys.length);
    expect(gaps.filter((gap) => gap.edgeId === "edge-b")).toHaveLength(1);
    expect(gaps.filter((gap) => gap.edgeId === "edge-c")).toHaveLength(1);
    expect(gaps.some((gap) => gap.edgeId === "edge-a")).toBe(false);
    for (const gap of gaps) {
      expect(pointDistance(gap.start, gap.end)).toBeCloseTo(ROUTE_CROSSING_GAP, 5);
    }
  });

  it("共用起點或終點附近的匯集不畫斷口", () => {
    // 兩條線都從 (0, 0) 出發，在 16px 匯集半徑內垂直交叉。
    const sharedSource = [
      {
        id: "edge-a",
        points: [
          { x: 0, y: 0 },
          { x: 0, y: 8 },
          { x: 200, y: 8 },
        ],
      },
      {
        id: "edge-b",
        points: [
          { x: 0, y: 0 },
          { x: 8, y: 0 },
          { x: 8, y: 80 },
        ],
      },
    ];

    expect(computeRouteCrossingGaps(sharedSource)).toEqual([]);
  });

  it("共用端點但交叉點在匯集半徑外時仍留斷口", () => {
    const routes = [
      {
        id: "edge-a",
        points: [
          { x: 0, y: 0 },
          { x: 0, y: 8 },
          { x: 200, y: 8 },
        ],
      },
      {
        id: "edge-b",
        points: [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
          { x: 100, y: 80 },
        ],
      },
    ];
    const gaps = computeRouteCrossingGaps(routes);

    expect(gaps).toHaveLength(1);
    expect(gaps[0]!.edgeId).toBe("edge-b");
    expect(gaps[0]!.point).toEqual({ x: 100, y: 8 });
  });

  it("交叉點太靠近端點時不會切掉連接點或箭頭端", () => {
    const nearStart = computeRouteCrossingGaps([
      {
        id: "edge-a",
        points: [
          { x: 0, y: 1 },
          { x: 200, y: 1 },
        ],
      },
      {
        id: "edge-b",
        points: [
          { x: 100, y: 0 },
          { x: 100, y: 2 },
          { x: 200, y: 2 },
        ],
      },
    ]);
    const nearEnd = computeRouteCrossingGaps([
      {
        id: "edge-a",
        points: [
          { x: 0, y: 98 },
          { x: 200, y: 98 },
        ],
      },
      {
        id: "edge-b",
        points: [
          { x: 100, y: 0 },
          { x: 100, y: 100 },
        ],
      },
    ]);

    expect(nearStart).toEqual([]);
    expect(nearEnd).toEqual([]);
  });

  it("把擁有者切成兩段並保留原本線段長度，斷口長度為 6px", () => {
    const gaps = computeRouteCrossingGaps([horizontal, vertical]);
    const fragments = routePathFragments(vertical.points, gaps);

    expect(fragments).toHaveLength(2);
    expect(fragments[0]![0]).toEqual({ x: 100, y: 0 });
    expect(fragments[0]![fragments[0]!.length - 1]).toEqual({ x: 100, y: 97 });
    expect(fragments[1]![0]).toEqual({ x: 100, y: 103 });
    expect(fragments[1]![fragments[1]!.length - 1]).toEqual({ x: 100, y: 200 });
    const keptLength = fragments.reduce((total, fragment) => total + polylineLength(fragment), 0);
    expect(keptLength).toBeCloseTo(200 - ROUTE_CROSSING_GAP, 5);
    const firstEnd = fragments[0]![fragments[0]!.length - 1]!;
    const secondStart = fragments[1]![0]!;
    expect(pointDistance(firstEnd, secondStart)).toBeCloseTo(ROUTE_CROSSING_GAP, 5);
  });

  it("被穿過的線保持單一路徑，斷口擁有者輸出兩個子路徑", () => {
    const gaps = computeRouteCrossingGaps([horizontal, vertical]);
    const continuous = orthogonalPathDataWithGaps(horizontal.points, []);
    const broken = orthogonalPathDataWithGaps(vertical.points, gaps);

    expect(continuous.match(/M/g)).toHaveLength(1);
    expect(broken.match(/M/g)).toHaveLength(2);
    expect(continuous).toBe(orthogonalPathData(horizontal.points));
  });
});

describe("多條連線分道（票 08）", () => {
  it("同一組障礙下兩條線不共線，平行路段至少相隔 8px", () => {
    const obstacle: RouteRect = { x: 100, y: 60, width: 100, height: 40 };
    const routes = routeOrthogonalPaths([
      {
        id: "upper",
        source: sourceAt({ x: 0, y: 50 }, "right"),
        target: sourceAt({ x: 300, y: 50 }, "left"),
        obstacles: [obstacle],
      },
      {
        id: "lower",
        source: sourceAt({ x: 0, y: 90 }, "right"),
        target: sourceAt({ x: 300, y: 90 }, "left"),
        obstacles: [obstacle],
      },
    ]);

    expect(routes.map((route) => route.id)).toEqual(["lower", "upper"]);
    for (const route of routes) {
      assertOrthogonal(route.points);
      assertAvoids(route.points, [obstacle], 16);
    }
    assertLaneSeparation(routes);
    expect(longestCollinearOverlap(routes)).toBeLessThan(0.001);
  });

  it("不同端點但同一條線時仍會分道，不會整段重疊", () => {
    const routes = routeOrthogonalPaths([
      {
        id: "wide",
        source: sourceAt({ x: 0, y: 50 }, "right"),
        target: sourceAt({ x: 300, y: 50 }, "left"),
        obstacles: [],
      },
      {
        id: "narrow",
        source: sourceAt({ x: 40, y: 50 }, "right"),
        target: sourceAt({ x: 260, y: 50 }, "left"),
        obstacles: [],
      },
    ]);

    assertLaneSeparation(routes);
    expect(longestCollinearOverlap(routes)).toBeLessThan(0.001);
  });

  it("共用來源時只在端點匯集範圍內重疊，離開後立即分開", () => {
    const routes = routeOrthogonalPaths([
      {
        id: "straight",
        source: sourceAt({ x: 0, y: 50 }, "right"),
        target: sourceAt({ x: 300, y: 50 }, "left"),
        obstacles: [],
      },
      {
        id: "branch",
        source: sourceAt({ x: 0, y: 50 }, "right"),
        target: sourceAt({ x: 300, y: 150 }, "left"),
        obstacles: [],
      },
    ]);

    expect(longestCollinearOverlap(routes)).toBeLessThanOrEqual(ROUTE_CONVERGENCE_RADIUS + 0.001);
    // 至少有一條線在共用起點附近就轉向，另一條才不會被整段占用。
    const departureLengths = routes.map((route) => {
      const first = route.points[0]!;
      const second = route.points[1]!;
      return Math.abs(second.x - first.x) + Math.abs(second.y - first.y);
    });
    expect(Math.min(...departureLengths)).toBeLessThanOrEqual(ROUTE_CONVERGENCE_RADIUS + 0.001);
  });

  it("共用目標時只在端點匯集範圍內重疊，離開後立即分開", () => {
    const routes = routeOrthogonalPaths([
      {
        id: "upper",
        source: sourceAt({ x: 0, y: 50 }, "right"),
        target: sourceAt({ x: 300, y: 50 }, "left"),
        obstacles: [],
      },
      {
        id: "lower",
        source: sourceAt({ x: 0, y: 150 }, "right"),
        target: sourceAt({ x: 300, y: 50 }, "left"),
        obstacles: [],
      },
    ]);

    expect(longestCollinearOverlap(routes)).toBeLessThanOrEqual(ROUTE_CONVERGENCE_RADIUS + 0.001);
  });

  it("同一組輸入產生相同的分道結果", () => {
    const inputs = [
      {
        id: "a",
        source: sourceAt({ x: 0, y: 50 }, "right" as const),
        target: sourceAt({ x: 300, y: 50 }, "left" as const),
        obstacles: [{ x: 100, y: 60, width: 100, height: 40 }],
      },
      {
        id: "b",
        source: sourceAt({ x: 0, y: 90 }, "right" as const),
        target: sourceAt({ x: 300, y: 90 }, "left" as const),
        obstacles: [{ x: 100, y: 60, width: 100, height: 40 }],
      },
    ];

    expect(routeOrthogonalPaths(inputs)).toEqual(routeOrthogonalPaths(inputs));
  });
});
