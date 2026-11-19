import type { ImageEditAnnotation, ImageEditState } from "../api/inspectionWork";

/** Pure geometry of the non-destructive image edit state (ticket 18).

  Everything lives in the original image pixel coordinate system. The image
  content transform is

      T(p) = c + t + s * R(theta) * (p - c)

  where c is the image center, s the scale, theta the rotation in degrees and
  t the translation. The crop window is an axis-aligned rectangle of the same
  plane; the rendered result is that window showing the transformed content.
  To never show blank edges, T(image) must cover the crop window, which gives
  a closed-form minimum scale:

      v = R(-theta) * (q - c - t)          for every crop corner q
      coverage  <=>  |v.x| / s <= W/2 and |v.y| / s <= H/2
      minScale  =  max over corners of max(2|v.x|/W, 2|v.y|/H)

  The backend keeps the same rules in `uavshield.inspection_work.image_edit`,
  so a state normalized here round-trips unchanged through the API.
*/

/** Geometry is rounded to this many decimals so saved states compare equal. */
export const PRECISION = 4;

/** Smallest allowed size after rounding, so stored states stay valid. */
const MIN_SIZE = 0.0001;

/** Semantic line width as a fraction of the shorter crop edge. */
const LINE_WIDTH_RATIO = {
  thin: 0.005,
  medium: 0.01,
  thick: 0.02,
} as const;

export type EditPoint = { x: number; y: number };
export type EditRect = { x: number; y: number; width: number; height: number };

/** Fully-required working copy of the API edit state. */
export type EditState = {
  source_width: number;
  source_height: number;
  crop: EditRect;
  rotation: number;
  scale: number;
  translate: EditPoint;
  annotations: ImageEditAnnotation[];
};

function round(value: number): number {
  return Math.round(value * 10 ** PRECISION) / 10 ** PRECISION;
}

function roundSize(value: number): number {
  return Math.max(round(value), MIN_SIZE);
}

export function wrapRotation(degrees: number): number {
  let wrapped = (degrees + 180) % 360;
  if (wrapped <= 0) {
    wrapped += 360;
  }
  return round(wrapped - 180);
}

function cropCorners(state: EditState): EditPoint[] {
  const { x, y, width, height } = state.crop;
  return [
    { x, y },
    { x: x + width, y },
    { x, y: height + y },
    { x: x + width, y: y + height },
  ];
}

/** Smallest content scale whose transformed image covers the crop window. */
export function minScale(state: EditState): number {
  const { source_width: width, source_height: height, rotation, translate } = state;
  const centerX = width / 2;
  const centerY = height / 2;
  const theta = (rotation * Math.PI) / 180;
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  let needed = 0;
  for (const corner of cropCorners(state)) {
    const dx = corner.x - centerX - translate.x;
    const dy = corner.y - centerY - translate.y;
    // R(-theta) * delta
    const vx = dx * cos + dy * sin;
    const vy = -dx * sin + dy * cos;
    needed = Math.max(needed, (2 * Math.abs(vx)) / width, (2 * Math.abs(vy)) / height);
  }
  return needed;
}

/** Keep the translation inside the feasible box of the current scale.

  In the b = R(-theta)*t frame each crop corner bounds one axis, so clamping
  per axis is exact.
*/
export function clampTranslation(state: EditState): EditPoint {
  const { source_width: width, source_height: height, rotation, scale, translate } = state;
  const centerX = width / 2;
  const centerY = height / 2;
  const theta = (rotation * Math.PI) / 180;
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);

  let minAx = Infinity;
  let maxAx = -Infinity;
  let minAy = Infinity;
  let maxAy = -Infinity;
  for (const corner of cropCorners(state)) {
    const dx = corner.x - centerX;
    const dy = corner.y - centerY;
    const ax = dx * cos + dy * sin;
    const ay = -dx * sin + dy * cos;
    minAx = Math.min(minAx, ax);
    maxAx = Math.max(maxAx, ax);
    minAy = Math.min(minAy, ay);
    maxAy = Math.max(maxAy, ay);
  }

  let bx = translate.x * cos + translate.y * sin;
  let by = -translate.x * sin + translate.y * cos;
  const halfW = (scale * width) / 2;
  const halfH = (scale * height) / 2;
  const lowX = maxAx - halfW;
  const highX = minAx + halfW;
  const lowY = maxAy - halfH;
  const highY = minAy + halfH;
  // An empty box means the scale itself is too small; min_scale fixes that
  // first, so this only runs for already covered states.
  if (lowX <= highX) {
    bx = Math.min(Math.max(bx, lowX), highX);
  }
  if (lowY <= highY) {
    by = Math.min(Math.max(by, lowY), highY);
  }
  // Inverse of b = R(-theta) * t is t = R(theta) * b.
  return {
    x: round(bx * cos - by * sin),
    y: round(bx * sin + by * cos),
  };
}

/** Bring one edit state into its canonical stored form.

  Mirrors `normalize_image_edit` on the backend: clamp the crop into the
  source bounds, wrap the rotation into (-180, 180], raise the scale to the
  minimum that still covers the crop, clamp the translation and round.
*/
export function normalizeEditState(state: EditState): EditState {
  const width = state.source_width;
  const height = state.source_height;
  // Floor the size first (as the backend does), so clamping the origin can
  // never push a collapsed crop outside the image.
  const cropWidth = Math.max(Math.min(state.crop.width, width), MIN_SIZE);
  const cropHeight = Math.max(Math.min(state.crop.height, height), MIN_SIZE);
  const cropX = Math.min(Math.max(state.crop.x, 0), width - cropWidth);
  const cropY = Math.min(Math.max(state.crop.y, 0), height - cropHeight);

  const normalized: EditState = {
    ...state,
    crop: {
      x: round(cropX),
      y: round(cropY),
      width: roundSize(cropWidth),
      height: roundSize(cropHeight),
    },
    rotation: wrapRotation(state.rotation),
    scale: state.scale,
    translate: { ...state.translate },
    annotations: state.annotations.map((annotation) => ({
      ...annotation,
      cx: round(annotation.cx),
      cy: round(annotation.cy),
      width: roundSize(annotation.width),
      height: roundSize(annotation.height),
      rotation: wrapRotation(annotation.rotation),
      color: annotation.color.toLowerCase(),
    })),
  };
  normalized.scale = state.scale;
  normalized.translate = clampTranslation(normalized);
  normalized.scale = round(Math.max(normalized.scale, minScale(normalized)));
  return normalized;
}

/** Identity state over the whole source image. */
export function defaultEditState(width: number, height: number): EditState {
  return {
    source_width: width,
    source_height: height,
    crop: { x: 0, y: 0, width, height },
    rotation: 0,
    scale: 1,
    translate: { x: 0, y: 0 },
    annotations: [],
  };
}

/** Fill the optional API fields of a stored state with identity defaults. */
export function toEditState(raw: ImageEditState | null | undefined): EditState | null {
  if (raw == null) {
    return null;
  }
  return {
    source_width: raw.source_width,
    source_height: raw.source_height,
    crop: { ...raw.crop },
    rotation: raw.rotation ?? 0,
    scale: raw.scale ?? 1,
    translate: { x: raw.translate?.x ?? 0, y: raw.translate?.y ?? 0 },
    annotations: (raw.annotations ?? []).map((annotation) => ({ ...annotation })),
  };
}

/** Reset only the transform: crop back to the full image, identity motion.

  Annotations are kept, so the two reset operations stay independent.
*/
export function resetTransform(state: EditState): EditState {
  return {
    ...state,
    crop: { x: 0, y: 0, width: state.source_width, height: state.source_height },
    rotation: 0,
    scale: 1,
    translate: { x: 0, y: 0 },
  };
}

/** Remove only the annotations; the transform is kept untouched. */
export function clearAnnotations(state: EditState): EditState {
  return { ...state, annotations: [] };
}

/** Where one annotation lands in the plane after the content transform. */
export function annotationPlaneRect(
  state: EditState,
  annotation: ImageEditAnnotation,
): { cx: number; cy: number; width: number; height: number; rotation: number } {
  const centerX = state.source_width / 2;
  const centerY = state.source_height / 2;
  const theta = (state.rotation * Math.PI) / 180;
  const dx = annotation.cx - centerX;
  const dy = annotation.cy - centerY;
  const cx =
    centerX + state.translate.x + state.scale * (dx * Math.cos(theta) - dy * Math.sin(theta));
  const cy =
    centerY + state.translate.y + state.scale * (dx * Math.sin(theta) + dy * Math.cos(theta));
  return {
    cx,
    cy,
    width: state.scale * annotation.width,
    height: state.scale * annotation.height,
    rotation: state.rotation + annotation.rotation,
  };
}

/** Inverse of the content transform: plane point -> original image point. */
export function planeToContent(state: EditState, point: EditPoint): EditPoint {
  const centerX = state.source_width / 2;
  const centerY = state.source_height / 2;
  const theta = (state.rotation * Math.PI) / 180;
  const dx = (point.x - centerX - state.translate.x) / state.scale;
  const dy = (point.y - centerY - state.translate.y) / state.scale;
  return {
    x: centerX + dx * Math.cos(theta) + dy * Math.sin(theta),
    y: centerY - dx * Math.sin(theta) + dy * Math.cos(theta),
  };
}

/** Does the transformed annotation rect reach into the crop window? */
export function annotationVisible(state: EditState, annotation: ImageEditAnnotation): boolean {
  const rect = annotationPlaneRect(state, annotation);
  const halfW = rect.width / 2;
  const halfH = rect.height / 2;
  const angle = (rect.rotation * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const corners: EditPoint[] = [
    { x: rect.cx - halfW, y: rect.cy - halfH },
    { x: rect.cx + halfW, y: rect.cy - halfH },
    { x: rect.cx + halfW, y: rect.cy + halfH },
    { x: rect.cx - halfW, y: rect.cy + halfH },
  ];
  const crop = state.crop;
  const cropCorners: EditPoint[] = [
    { x: crop.x, y: crop.y },
    { x: crop.x + crop.width, y: crop.y },
    { x: crop.x + crop.width, y: crop.y + crop.height },
    { x: crop.x, y: crop.y + crop.height },
  ];
  // Separating axis test over the four relevant axes: the crop edges plus
  // the two rotated edge directions.
  const axes: EditPoint[] = [
    { x: 1, y: 0 },
    { x: 0, y: 1 },
    { x: cos, y: sin },
    { x: -sin, y: cos },
  ];
  for (const axis of axes) {
    let minA = Infinity;
    let maxA = -Infinity;
    for (const corner of corners) {
      const projection = corner.x * axis.x + corner.y * axis.y;
      minA = Math.min(minA, projection);
      maxA = Math.max(maxA, projection);
    }
    let minB = Infinity;
    let maxB = -Infinity;
    for (const corner of cropCorners) {
      const projection = corner.x * axis.x + corner.y * axis.y;
      minB = Math.min(minB, projection);
      maxB = Math.max(maxB, projection);
    }
    if (maxA < minB || maxB < minA) {
      return false;
    }
  }
  return true;
}

/** Annotations that reach into the crop window; the rest are kept but hidden. */
export function visibleAnnotations(state: EditState): ImageEditAnnotation[] {
  return state.annotations.filter((annotation) => annotationVisible(state, annotation));
}

/** Mirrors the backend cap so the editor never sends a state it would reject. */
export const MAX_ANNOTATIONS = 200;

/** SVG rect attributes placing one annotation in plane coordinates.

  Both the editor stage and the thumbnail projection draw from this, so a
  selected annotation and its saved projection occupy the same geometry.
*/
export function annotationSvgRect(
  state: EditState,
  annotation: ImageEditAnnotation,
): { x: number; y: number; width: number; height: number; transform: string } {
  const rect = annotationPlaneRect(state, annotation);
  return {
    x: rect.cx - rect.width / 2,
    y: rect.cy - rect.height / 2,
    width: rect.width,
    height: rect.height,
    transform: `rotate(${round(rect.rotation)} ${round(rect.cx)} ${round(rect.cy)})`,
  };
}

/** SVG transform mapping the source image onto the plane. */
export function contentSvgTransform(state: EditState): string {
  const cx = state.source_width / 2;
  const cy = state.source_height / 2;
  return `translate(${round(state.translate.x)},${round(state.translate.y)}) rotate(${round(
    state.rotation,
  )},${cx},${cy}) scale(${round(state.scale)},${cx},${cy})`;
}

/** Stroke width in source pixels for one semantic line width.

  The value depends only on the semantic width and the crop size, so the
  rendered stroke stays a fixed fraction of the output size no matter how
  far the content is zoomed — the same rule the report projection must use.
*/
export function annotationStrokeWidth(
  state: EditState,
  lineWidth: ImageEditAnnotation["line_width"],
): number {
  const ratio = LINE_WIDTH_RATIO[lineWidth];
  const cropMin = Math.min(state.crop.width, state.crop.height);
  return ratio * cropMin;
}

/** View box of the editor stage: transformed image plus crop, padded and
  expanded to the stage aspect ratio so plane-to-pixel stays uniform. */
export function stageView(
  state: EditState,
  stageWidth: number,
  stageHeight: number,
): { x: number; y: number; width: number; height: number } {
  const cx = state.source_width / 2;
  const cy = state.source_height / 2;
  const theta = (state.rotation * Math.PI) / 180;
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  const points: EditPoint[] = [];
  const sourceCorners: EditPoint[] = [
    { x: 0, y: 0 },
    { x: state.source_width, y: 0 },
    { x: 0, y: state.source_height },
    { x: state.source_width, y: state.source_height },
  ];
  for (const corner of sourceCorners) {
    const dx = corner.x - cx;
    const dy = corner.y - cy;
    points.push({
      x: cx + state.translate.x + state.scale * (dx * cos - dy * sin),
      y: cy + state.translate.y + state.scale * (dx * sin + dy * cos),
    });
  }
  points.push(...cropCorners(state));
  let minX = Math.min(...points.map((p) => p.x));
  let maxX = Math.max(...points.map((p) => p.x));
  let minY = Math.min(...points.map((p) => p.y));
  let maxY = Math.max(...points.map((p) => p.y));
  const padX = (maxX - minX) * 0.08 || 1;
  const padY = (maxY - minY) * 0.08 || 1;
  minX -= padX;
  maxX += padX;
  minY -= padY;
  maxY += padY;
  let width = maxX - minX;
  let height = maxY - minY;
  const aspect = stageWidth / stageHeight;
  if (width / height > aspect) {
    const expanded = width / aspect;
    minY -= (expanded - height) / 2;
    height = expanded;
  } else {
    const expanded = height * aspect;
    minX -= (expanded - width) / 2;
    width = expanded;
  }
  return { x: minX, y: minY, width, height };
}

function findAnnotation(state: EditState, annotationId: string): ImageEditAnnotation {
  const annotation = state.annotations.find((entry) => entry.annotation_id === annotationId);
  if (annotation === undefined) {
    throw new Error(`unknown annotation ${annotationId}`);
  }
  return annotation;
}

/** Plane delta -> content delta: invert the linear part of the transform. */
function planeToContentDelta(state: EditState, dx: number, dy: number): EditPoint {
  const theta = (state.rotation * Math.PI) / 180;
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  return {
    x: (dx * cos + dy * sin) / state.scale,
    y: (-dx * sin + dy * cos) / state.scale,
  };
}

/** Drag the image content; normalization clamps it back to coverage. */
export function dragPan(state: EditState, dx: number, dy: number): EditState {
  return {
    ...state,
    translate: { x: state.translate.x + dx, y: state.translate.y + dy },
  };
}

/** Drag the crop window; normalization clamps it into the source image. */
export function dragCropMove(state: EditState, dx: number, dy: number): EditState {
  return { ...state, crop: { ...state.crop, x: state.crop.x + dx, y: state.crop.y + dy } };
}

export type Corner = "nw" | "ne" | "sw" | "se";

/** Resize the crop from one corner; normalization keeps it in bounds. */
export function dragCropResize(
  state: EditState,
  corner: Corner,
  dx: number,
  dy: number,
): EditState {
  const crop = state.crop;
  let { x, y, width, height } = crop;
  if (corner === "nw" || corner === "sw") {
    x += dx;
    width -= dx;
  } else {
    width += dx;
  }
  if (corner === "nw" || corner === "ne") {
    y += dy;
    height -= dy;
  } else {
    height += dy;
  }
  return { ...state, crop: { x, y, width, height } };
}

/** Move one annotation; the delta is converted into content coordinates. */
export function dragAnnotationMove(
  state: EditState,
  annotationId: string,
  dx: number,
  dy: number,
): EditState {
  // Throws for an unknown id, so a stray handle drag can never shift others.
  findAnnotation(state, annotationId);
  const delta = planeToContentDelta(state, dx, dy);
  return {
    ...state,
    annotations: state.annotations.map((entry) =>
      entry.annotation_id === annotationId
        ? { ...entry, cx: entry.cx + delta.x, cy: entry.cy + delta.y }
        : entry,
    ),
  };
}

/** Resize one annotation from a corner, anchored at the opposite corner.

  The plane delta is converted into content coordinates and then into the
  annotation's own rotated frame, so handles track the visible geometry.
*/
export function dragAnnotationResize(
  state: EditState,
  annotationId: string,
  corner: Corner,
  dx: number,
  dy: number,
): EditState {
  const annotation = findAnnotation(state, annotationId);
  const delta = planeToContentDelta(state, dx, dy);
  const phi = (annotation.rotation * Math.PI) / 180;
  const cos = Math.cos(phi);
  const sin = Math.sin(phi);
  // Content delta into the annotation-local frame.
  const localX = delta.x * cos + delta.y * sin;
  const localY = -delta.x * sin + delta.y * cos;
  const signX = corner === "nw" || corner === "sw" ? -1 : 1;
  const signY = corner === "nw" || corner === "ne" ? -1 : 1;
  const newWidth = Math.max(MIN_SIZE, annotation.width + signX * localX);
  const newHeight = Math.max(MIN_SIZE, annotation.height + signY * localY);
  // Shift the center so the opposite corner stays anchored.
  const shiftX = (signX * (newWidth - annotation.width)) / 2;
  const shiftY = (signY * (newHeight - annotation.height)) / 2;
  return {
    ...state,
    annotations: state.annotations.map((entry) =>
      entry.annotation_id === annotationId
        ? {
            ...entry,
            width: newWidth,
            height: newHeight,
            cx: entry.cx + shiftX * cos - shiftY * sin,
            cy: entry.cy + shiftX * sin + shiftY * cos,
          }
        : entry,
    ),
  };
}
