/**
 * Ctrl 平移的純幾何：只有移動超過門檻才算拖曳，避免 Ctrl 點擊被誤判成平移。
 * Viewport 的 x/y 是螢幕像素位移，所以游標位移可直接加到起始 viewport。
 */

export interface CanvasPanPoint {
  x: number;
  y: number;
}

export interface CanvasPanViewport {
  x: number;
  y: number;
  zoom: number;
}

/** 小於此距離仍視為點擊；可讓 Ctrl 點擊維持多選語意。 */
export const PAN_ACTIVATION_DISTANCE_PX = 4;

export function panActivationReached(start: CanvasPanPoint, current: CanvasPanPoint): boolean {
  return Math.hypot(current.x - start.x, current.y - start.y) >= PAN_ACTIVATION_DISTANCE_PX;
}

export function panViewport(
  start: CanvasPanViewport,
  startPointer: CanvasPanPoint,
  currentPointer: CanvasPanPoint,
): CanvasPanViewport {
  return {
    x: start.x + currentPointer.x - startPointer.x,
    y: start.y + currentPointer.y - startPointer.y,
    zoom: start.zoom,
  };
}
