import type { ImageEditAnnotation, ImageEditState } from "../api/inspectionWork";

/** Pure geometry of the non-destructive image edit state (ticket 18/07).

  Everything lives in the original image pixel coordinate system. The image
  content transform is

      T(p) = c + t + s * R(theta) * F * (p - c)

  where c is the image center, s the scale, theta the rotation in degrees, t
  the translation and F = diag(flipX, flipY). The crop window is an
  axis-aligned rectangle of the same plane; the rendered result is that window
  showing the transformed content. The crop must stay inside the axis-aligned
  bounds of the transformed image, but the image no longer has to cover the
  crop: rotated corners may stay transparent (ticket 07).

  The backend keeps the same rules in `uavshield.inspection_work.image_edit`,
  so a state normalized here round-trips unchanged through the API.
*/

/** Geometry is rounded to this many decimals so saved states compare equal. */
export const PRECISION = 4;

/** Smallest allowed size after rounding, so stored states stay valid. */
export const MIN_SIZE = 0.0001;

/** Smallest crop the mouse gestures may produce, in plane pixels. */
export const MIN_CROP = 1;

/** Zoom limits of the crop mode wheel. */
export const MIN_SCALE = 0.01;
export const MAX_SCALE = 12;

/** Annotation strokes are stored in source pixels (ticket 08).
 *
 * The slider runs from one pixel to 3% of the source image's short edge, so
 * the visible weight stays proportional to the photo instead of the crop. The
 * legacy thin/medium/thick values are read as 0.5% / 1% / 2% of that edge.
 */
export const MIN_STROKE_WIDTH = 1;
export const MAX_STROKE_RATIO = 0.03;
export const DEFAULT_STROKE_RATIO = 0.01;

const LEGACY_STROKE_RATIOS = {
  thin: 0.005,
  medium: 0.01,
  thick: 0.02,
} as const;

type LegacyLineWidth = keyof typeof LEGACY_STROKE_RATIOS;

export type EditPoint = { x: number; y: number };
export type EditRect = { x: number; y: number; width: number; height: number };

export type CropHandle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";
export type AnnotationHandle = CropHandle;

/** One editable annotation: the API shape with its width already in pixels. */
export type EditableAnnotation = Omit<ImageEditAnnotation, "line_width"> & {
  line_width: number;
};

/** Corner and edge handles of the crop frame, with their unit offsets. */
export const CROP_HANDLES: Array<[CropHandle, number, number]> = [
  ["nw", 0, 0],
  ["n", 0.5, 0],
  ["ne", 1, 0],
  ["e", 1, 0.5],
  ["se", 1, 1],
  ["s", 0.5, 1],
  ["sw", 0, 1],
  ["w", 0, 0.5],
];

/** Corner and edge handles of a selected annotation, with unit offsets. */
export const ANNOTATION_HANDLES: Array<[AnnotationHandle, number, number]> = [
  ["nw", -1, -1],
  ["n", 0, -1],
  ["ne", 1, -1],
  ["e", 1, 0],
  ["se", 1, 1],
  ["s", 0, 1],
  ["sw", -1, 1],
  ["w", -1, 0],
];

/** Fully-required working copy of the API edit state. */
export type EditState = {
  source_width: number;
  source_height: number;
  crop: EditRect;
  rotation: number;
  scale: number;
  translate: EditPoint;
  flip_x: boolean;
  flip_y: boolean;
  annotations: EditableAnnotation[];
};

function round(value: number): number {
  return Math.round(value * 10 ** PRECISION) / 10 ** PRECISION;
}

function roundSize(value: number): number {
  return Math.max(round(value), MIN_SIZE);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/** Short edge of the original image, the basis of every stroke width rule. */
export function sourceShortEdge(state: EditState): number {
  return Math.min(state.source_width, state.source_height);
}

/** Largest selectable stroke: 3% of the source short edge, at least 1px. */
export function maxAnnotationLineWidth(state: EditState): number {
  return Math.max(MIN_STROKE_WIDTH, round(sourceShortEdge(state) * MAX_STROKE_RATIO));
}

/** Default stroke of a new annotation: 1% of the source short edge. */
export function defaultAnnotationLineWidth(state: EditState): number {
  return normalizeAnnotationLineWidth(state, sourceShortEdge(state) * DEFAULT_STROKE_RATIO);
}

/** Clamp and round a stroke width so the frontend stores what the backend does. */
export function normalizeAnnotationLineWidth(state: EditState, value: number): number {
  return round(clamp(value, MIN_STROKE_WIDTH, maxAnnotationLineWidth(state)));
}

function isLegacyLineWidth(value: number | LegacyLineWidth): value is LegacyLineWidth {
  return typeof value === "string";
}

/** Read a stored width: legacy semantic values become source pixels. */
export function annotationLineWidthInPixels(
  state: EditState,
  value: number | LegacyLineWidth,
): number {
  if (isLegacyLineWidth(value)) {
    return normalizeAnnotationLineWidth(
      state,
      LEGACY_STROKE_RATIOS[value] * sourceShortEdge(state),
    );
  }
  return normalizeAnnotationLineWidth(state, value);
}

/** One axis-flipped transform reverses the visible rotation direction. */
function flipSign(state: EditState): number {
  return state.flip_x === state.flip_y ? 1 : -1;
}

export function wrapRotation(degrees: number): number {
  let wrapped = (degrees + 180) % 360;
  if (wrapped <= 0) {
    wrapped += 360;
  }
  return round(wrapped - 180);
}

/** Snap an angle to the nearest 45-degree step when within about 5 degrees. */
export function snapRotation(degrees: number): number {
  const nearest = Math.round(degrees / 45) * 45;
  const delta = Math.abs(wrapRotation(degrees - nearest));
  return delta <= 5 ? wrapRotation(nearest) : wrapRotation(degrees);
}

/** Source point -> plane point under the unified content transform. */
export function transformedPoint(state: EditState, point: EditPoint): EditPoint {
  const { source_width: width, source_height: height, rotation, scale, translate } = state;
  const centerX = width / 2;
  const centerY = height / 2;
  const theta = (rotation * Math.PI) / 180;
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  const dx = (point.x - centerX) * (state.flip_x ? -1 : 1);
  const dy = (point.y - centerY) * (state.flip_y ? -1 : 1);
  return {
    x: centerX + translate.x + scale * (dx * cos - dy * sin),
    y: centerY + translate.y + scale * (dx * sin + dy * cos),
  };
}

/** Inverse of the content transform: plane point -> original image point. */
export function planeToContent(state: EditState, point: EditPoint): EditPoint {
  const { source_width: width, source_height: height, rotation, scale, translate } = state;
  const centerX = width / 2;
  const centerY = height / 2;
  const theta = (rotation * Math.PI) / 180;
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  const dx = (point.x - centerX - translate.x) / scale;
  const dy = (point.y - centerY - translate.y) / scale;
  const contentX = dx * cos + dy * sin;
  const contentY = -dx * sin + dy * cos;
  return {
    x: centerX + contentX * (state.flip_x ? -1 : 1),
    y: centerY + contentY * (state.flip_y ? -1 : 1),
  };
}

/** Axis-aligned bounds of the transformed image on the plane. */
export function transformedBounds(state: EditState): EditRect {
  const corners: EditPoint[] = [
    { x: 0, y: 0 },
    { x: state.source_width, y: 0 },
    { x: state.source_width, y: state.source_height },
    { x: 0, y: state.source_height },
  ].map((corner) => transformedPoint(state, corner));
  const xs = corners.map((corner) => corner.x);
  const ys = corners.map((corner) => corner.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/** Visible window of the applied edit: exactly the crop rectangle. */
export function appliedView(state: EditState): EditRect {
  return { ...state.crop };
}

/** Axis-aligned bounds of a rotated rectangle centred on (cx, cy). */
function rotatedRectBounds(
  cx: number,
  cy: number,
  width: number,
  height: number,
  rotation: number,
): EditRect {
  const radians = (rotation * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const halfWidth = Math.abs(width * cos) / 2 + Math.abs(height * sin) / 2;
  const halfHeight = Math.abs(width * sin) / 2 + Math.abs(height * cos) / 2;
  return {
    x: cx - halfWidth,
    y: cy - halfHeight,
    width: halfWidth * 2,
    height: halfHeight * 2,
  };
}

/** Axis-aligned bounds of one annotation on the visible plane. */
function annotationPlaneBounds(state: EditState, annotation: EditableAnnotation): EditRect {
  const rect = annotationPlaneRect(state, annotation);
  return rotatedRectBounds(rect.cx, rect.cy, rect.width, rect.height, rect.rotation);
}

/** Crop mode shows the transformed image and every annotation, with air.

  The view is the union of the photo footprint and all annotation boxes, so an
  old annotation that sits outside the photo is still visible and can be
  dragged back. The component snapshots this when crop mode starts and never
  re-fits it while the user zooms, pans or reshapes the crop frame.
*/
export function cropModeView(state: EditState): EditRect {
  const boxes = [
    transformedBounds(state),
    ...state.annotations.map((annotation) => annotationPlaneBounds(state, annotation)),
  ];
  const minX = Math.min(...boxes.map((box) => box.x));
  const minY = Math.min(...boxes.map((box) => box.y));
  const maxX = Math.max(...boxes.map((box) => box.x + box.width));
  const maxY = Math.max(...boxes.map((box) => box.y + box.height));
  const width = maxX - minX;
  const height = maxY - minY;
  const padX = Math.max(width * 0.08, 12);
  const padY = Math.max(height * 0.08, 12);
  return {
    x: minX - padX,
    y: minY - padY,
    width: width + padX * 2,
    height: height + padY * 2,
  };
}

/** Axis-aligned bounds of the transformed image on the plane, before pan.

  Rotation and scale move the footprint; translation only shifts it. The crop
  is first clamped into this un-panned footprint, then `clampTranslation`
  places the footprint so the same crop stays inside the translated bounds.
*/
export function imageBounds(state: EditState): EditRect {
  return transformedBounds({ ...state, translate: { x: 0, y: 0 } });
}

function clampCropRect(crop: EditRect, bounds: EditRect): EditRect {
  const boundsWidth = Math.max(bounds.width, MIN_SIZE);
  const boundsHeight = Math.max(bounds.height, MIN_SIZE);
  const width = roundSize(clamp(crop.width, Math.min(MIN_CROP, boundsWidth), boundsWidth));
  const height = roundSize(clamp(crop.height, Math.min(MIN_CROP, boundsHeight), boundsHeight));
  const x = round(clamp(crop.x, bounds.x, bounds.x + boundsWidth - width));
  const y = round(clamp(crop.y, bounds.y, bounds.y + boundsHeight - height));
  return { x, y, width, height };
}

/** Round and floor the crop, then pull it into the transformed image bounds. */
export function clampCropToBounds(state: EditState): EditState {
  return { ...state, crop: clampCropRect(state.crop, transformedBounds(state)) };
}

/** Place the image so the crop window stays inside its transformed bounds.

  Panning may move the image within the window, but never so far that part of
  the crop falls outside the image's axis-aligned bounds. Moving the image is
  additive on the plane, so a per-axis interval is exact.
*/
export function clampTranslation(state: EditState): EditPoint {
  const origin = imageBounds(state);
  const crop = state.crop;
  const minX = crop.x + crop.width - (origin.x + origin.width);
  const maxX = crop.x - origin.x;
  const minY = crop.y + crop.height - (origin.y + origin.height);
  const maxY = crop.y - origin.y;
  return {
    x: round(minX <= maxX ? clamp(state.translate.x, minX, maxX) : (minX + maxX) / 2),
    y: round(minY <= maxY ? clamp(state.translate.y, minY, maxY) : (minY + maxY) / 2),
  };
}

/** Bring one edit state into its canonical stored form.

  Mirrors `normalize_image_edit` on the backend: wrap the rotation, clamp the
  translation, clamp the crop into the translated transformed bounds, then
  clamp the translation once more. The scale is never raised to cover the crop
  anymore.
*/
export function normalizeEditState(state: EditState): EditState {
  const normalized: EditState = {
    ...state,
    crop: {
      x: round(state.crop.x),
      y: round(state.crop.y),
      width: roundSize(state.crop.width),
      height: roundSize(state.crop.height),
    },
    rotation: wrapRotation(state.rotation),
    scale: round(clamp(state.scale, MIN_SCALE, MAX_SCALE)),
    translate: { x: round(state.translate.x), y: round(state.translate.y) },
    annotations: state.annotations.map((annotation) => ({
      ...annotation,
      cx: round(annotation.cx),
      cy: round(annotation.cy),
      width: roundSize(annotation.width),
      height: roundSize(annotation.height),
      rotation: wrapRotation(annotation.rotation),
      color: annotation.color.toLowerCase(),
      line_width: annotationLineWidthInPixels(state, annotation.line_width),
    })),
  };
  // Rotation about an off-centre crop produces a large translation, not just
  // a pan. When the current translation already places the crop inside the
  // translated footprint, keep that translation and the crop centre instead
  // of first dragging the crop back into the un-panned footprint. A crop that
  // is genuinely out of bounds still takes the old path: clamp it into the
  // image and then place the image, so stray coordinates move the window, not
  // the picture.
  const translated = { ...normalized, translate: clampTranslation(normalized) };
  const translatedBounds = transformedBounds(translated);
  if (rectContains(translatedBounds, translated.crop, 1e-3)) {
    return clampCropToBounds(translated);
  }
  const fallbackCrop = clampCropRect(normalized.crop, imageBounds(normalized));
  const fallback = { ...normalized, crop: fallbackCrop };
  return { ...fallback, translate: clampTranslation(fallback) };
}

/** Does `inner` fit inside `outer`, allowing a small rounding tolerance? */
function rectContains(outer: EditRect, inner: EditRect, epsilon: number): boolean {
  return (
    inner.x >= outer.x - epsilon &&
    inner.y >= outer.y - epsilon &&
    inner.x + inner.width <= outer.x + outer.width + epsilon &&
    inner.y + inner.height <= outer.y + outer.height + epsilon
  );
}

/** Canonical structural comparison of two edit states.

  Keys may come from different objects (for example a spread copy and a JSON
  round trip), so comparing serialized key order would report a change where
  none exists. Comparing named fields in a fixed order does not.
*/
export function editStatesEqual(a: EditState, b: EditState): boolean {
  if (
    a.source_width !== b.source_width ||
    a.source_height !== b.source_height ||
    !rectsEqual(a.crop, b.crop) ||
    a.rotation !== b.rotation ||
    a.scale !== b.scale ||
    a.translate.x !== b.translate.x ||
    a.translate.y !== b.translate.y ||
    a.flip_x !== b.flip_x ||
    a.flip_y !== b.flip_y ||
    a.annotations.length !== b.annotations.length
  ) {
    return false;
  }
  return a.annotations.every((annotation, index) => {
    const other = b.annotations[index];
    return (
      other !== undefined &&
      annotation.annotation_id === other.annotation_id &&
      annotation.cx === other.cx &&
      annotation.cy === other.cy &&
      annotation.width === other.width &&
      annotation.height === other.height &&
      annotation.rotation === other.rotation &&
      annotation.color === other.color &&
      annotation.line_width === other.line_width
    );
  });
}

function rectsEqual(a: EditRect, b: EditRect): boolean {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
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
    flip_x: false,
    flip_y: false,
    annotations: [],
  };
}

/** Fill the optional API fields of a stored state with identity defaults. */
export function toEditState(raw: ImageEditState | null | undefined): EditState | null {
  if (raw == null) {
    return null;
  }
  const state: EditState = {
    source_width: raw.source_width,
    source_height: raw.source_height,
    crop: { ...raw.crop },
    rotation: raw.rotation ?? 0,
    scale: raw.scale ?? 1,
    translate: { x: raw.translate?.x ?? 0, y: raw.translate?.y ?? 0 },
    flip_x: raw.flip_x ?? false,
    flip_y: raw.flip_y ?? false,
    annotations: [],
  };
  return {
    ...state,
    annotations: (raw.annotations ?? []).map((annotation) => ({
      ...annotation,
      line_width: annotationLineWidthInPixels(state, annotation.line_width),
    })),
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
    flip_x: false,
    flip_y: false,
  };
}

/** Remove only the annotations; the transform is kept untouched. */
export function clearAnnotations(state: EditState): EditState {
  return { ...state, annotations: [] };
}

/** Where one annotation lands in the plane after the content transform. */
export function annotationPlaneRect(
  state: EditState,
  annotation: EditableAnnotation,
): { cx: number; cy: number; width: number; height: number; rotation: number } {
  const center = transformedPoint(state, { x: annotation.cx, y: annotation.cy });
  return {
    cx: center.x,
    cy: center.y,
    width: state.scale * annotation.width,
    height: state.scale * annotation.height,
    rotation: state.rotation + flipSign(state) * annotation.rotation,
  };
}

/** Does the transformed annotation rect reach into the crop window? */
export function annotationVisible(state: EditState, annotation: EditableAnnotation): boolean {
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
export function visibleAnnotations(state: EditState): EditableAnnotation[] {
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
  annotation: EditableAnnotation,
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

/** SVG transform mapping the source image onto the plane.

  `scale()` in SVG takes only the axis factors: the four-argument form is not
  valid SVG, and a browser drops the whole transform list when it sees one.
  The centre is therefore restored by translating into and out of it, which
  produces the same matrix as `transformedPoint`:
  `T(t) * T(c) * R(theta) * S * T(-c)`.
*/
export function contentSvgTransform(state: EditState): string {
  const cx = state.source_width / 2;
  const cy = state.source_height / 2;
  const sx = state.scale * (state.flip_x ? -1 : 1);
  const sy = state.scale * (state.flip_y ? -1 : 1);
  return `translate(${round(state.translate.x)},${round(state.translate.y)}) translate(${round(
    cx,
  )},${round(cy)}) rotate(${round(state.rotation)}) scale(${round(sx)},${round(
    sy,
  )}) translate(${round(-cx)},${round(-cy)})`;
}

/** Stroke width in plane pixels: source pixels scaled onto the visible plane.

  The editor draws annotations inside the content transform, so there it uses
  the raw source width. The thumbnail projection draws in plane coordinates
  and multiplies by the content scale here.
*/
export function annotationStrokeWidth(state: EditState, lineWidth: number): number {
  return lineWidth * state.scale;
}

/** Axis-aligned bounds of one annotation in source-image pixels. */
function annotationSourceBounds(annotation: EditableAnnotation): EditRect {
  return rotatedRectBounds(
    annotation.cx,
    annotation.cy,
    annotation.width,
    annotation.height,
    annotation.rotation,
  );
}

/** Clamp one annotation so its rotated box stays inside the photo.

  Annotations may leave the crop frame, but never the source image itself. The
  box is shrunk uniformly only when it is larger than the photo; otherwise the
  centre is moved until the whole rotated box fits. This keeps legacy
  annotations, which may have been stored outside the photo, recoverable: the
  first drag brings them back inside.
*/
export function clampAnnotationToSource(
  annotation: EditableAnnotation,
  sourceWidth: number,
  sourceHeight: number,
): EditableAnnotation {
  const photoWidth = Math.max(sourceWidth, MIN_SIZE);
  const photoHeight = Math.max(sourceHeight, MIN_SIZE);
  let width = Math.max(annotation.width, MIN_SIZE);
  let height = Math.max(annotation.height, MIN_SIZE);
  let bounds = annotationSourceBounds({ ...annotation, width, height });
  const ratio = Math.min(
    1,
    photoWidth / Math.max(bounds.width, MIN_SIZE),
    photoHeight / Math.max(bounds.height, MIN_SIZE),
  );
  if (ratio < 1) {
    width = Math.max(MIN_SIZE, width * ratio);
    height = Math.max(MIN_SIZE, height * ratio);
    bounds = annotationSourceBounds({ ...annotation, width, height });
  }
  const cx = clamp(
    annotation.cx,
    bounds.width / 2,
    Math.max(bounds.width / 2, photoWidth - bounds.width / 2),
  );
  const cy = clamp(
    annotation.cy,
    bounds.height / 2,
    Math.max(bounds.height / 2, photoHeight - bounds.height / 2),
  );
  return { ...annotation, cx, cy, width, height };
}

/** Create an annotation from a rectangle drawn on the visible plane.

  The drawn rectangle is axis-aligned on screen, so its own rotation cancels
  the image rotation (and one-axis flips reverse that sign). Sizes convert
  back into source pixels so the box stays glued to the image content.
*/
export function addAnnotationFromPlaneRect(
  state: EditState,
  annotationId: string,
  planeRect: EditRect,
  color: string,
  lineWidth: number,
): EditState {
  const center = planeToContent(state, {
    x: planeRect.x + planeRect.width / 2,
    y: planeRect.y + planeRect.height / 2,
  });
  const sign = flipSign(state);
  const annotation: EditableAnnotation = clampAnnotationToSource(
    {
      annotation_id: annotationId,
      cx: center.x,
      cy: center.y,
      width: Math.max(MIN_SIZE, planeRect.width / state.scale),
      height: Math.max(MIN_SIZE, planeRect.height / state.scale),
      rotation: wrapRotation(-sign * state.rotation),
      color: color.toLowerCase(),
      line_width: normalizeAnnotationLineWidth(state, lineWidth),
    },
    state.source_width,
    state.source_height,
  );
  return { ...state, annotations: [...state.annotations, annotation] };
}

function findAnnotation(state: EditState, annotationId: string): EditableAnnotation {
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
    x: ((dx * cos + dy * sin) / state.scale) * (state.flip_x ? -1 : 1),
    y: ((-dx * sin + dy * cos) / state.scale) * (state.flip_y ? -1 : 1),
  };
}

/** Drag the image content; normalization clamps it back to the crop window. */
export function dragPan(state: EditState, dx: number, dy: number): EditState {
  return {
    ...state,
    translate: { x: state.translate.x + dx, y: state.translate.y + dy },
  };
}

/** Drag the crop window; it stays inside the transformed image bounds. */
export function dragCropMove(state: EditState, dx: number, dy: number): EditState {
  return clampCropToBounds({
    ...state,
    crop: { ...state.crop, x: state.crop.x + dx, y: state.crop.y + dy },
  });
}

/** Rotate the content by a whole number of degrees. */
export function rotateBy(state: EditState, degrees: number): EditState {
  return { ...state, rotation: wrapRotation(state.rotation + degrees) };
}

/** Centre of a plane rectangle. */
export function rectCenter(rect: EditRect): EditPoint {
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
}

/** Rotate the plane content about one point, keeping that point fixed.

  The stored transform always rotates about the source-image centre, so
  rotating about another plane point also has to move the translation. Without
  this adjustment the visible content swings out of the crop frame whenever
  the frame is not centred on the image.
*/
export function rotateContentAround(
  state: EditState,
  degrees: number,
  pivot: EditPoint,
): EditState {
  if (degrees === 0) {
    return state;
  }
  const radians = (degrees * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const centerX = state.source_width / 2;
  const centerY = state.source_height / 2;
  const anchorX = centerX + state.translate.x;
  const anchorY = centerY + state.translate.y;
  const dx = anchorX - pivot.x;
  const dy = anchorY - pivot.y;
  return {
    ...state,
    rotation: wrapRotation(state.rotation + degrees),
    translate: {
      x: round(pivot.x + dx * cos - dy * sin - centerX),
      y: round(pivot.y + dx * sin + dy * cos - centerY),
    },
  };
}

/** Shrink a crop uniformly about its centre until it fits the bounds.

  The centre is not necessarily the bounds centre, so the available half
  extents on each side matter, not just the bounds size.
*/
function fitCropAboutCenter(crop: EditRect, bounds: EditRect): EditRect {
  const center = rectCenter(crop);
  const halfWidth = Math.max(
    MIN_SIZE,
    Math.min(center.x - bounds.x, bounds.x + bounds.width - center.x),
  );
  const halfHeight = Math.max(
    MIN_SIZE,
    Math.min(center.y - bounds.y, bounds.y + bounds.height - center.y),
  );
  const ratio = Math.min(
    1,
    (2 * halfWidth) / Math.max(crop.width, MIN_SIZE),
    (2 * halfHeight) / Math.max(crop.height, MIN_SIZE),
  );
  const width = roundSize(crop.width * ratio);
  const height = roundSize(crop.height * ratio);
  return {
    x: round(center.x - width / 2),
    y: round(center.y - height / 2),
    width,
    height,
  };
}

/** Rotate the content about the crop centre and keep that region framed.

  A 90-degree turn of a non-square crop cannot fit the rotated footprint at
  its old size, so the crop shrinks uniformly around its centre instead of
  being pushed against one edge. Normalization still guarantees the result is
  inside the rotated image bounds.
*/
export function rotateAroundCropCenter(state: EditState, degrees: number): EditState {
  const pivot = rectCenter(state.crop);
  const rotated = rotateContentAround(state, degrees, pivot);
  // Fit against the translated footprint: rotation about an off-centre crop
  // moves the image, and the old crop may now sit closer to one edge.
  const bounds = transformedBounds(rotated);
  return { ...rotated, crop: fitCropAboutCenter(rotated.crop, bounds) };
}

/** Mirror the content on one axis; the other flip flag stays untouched. */
export function flipAxis(state: EditState, axis: "x" | "y"): EditState {
  return {
    ...state,
    flip_x: axis === "x" ? !state.flip_x : state.flip_x,
    flip_y: axis === "y" ? !state.flip_y : state.flip_y,
  };
}

/** Smallest scale at which the photo footprint can still contain the crop.

  Zooming out below this would force normalization to shrink the crop frame,
  which the fixed crop viewport does not allow. The footprint grows linearly
  with scale, so one un-panned footprint at scale 1 gives the bound.
*/
export function minimumScaleForCrop(state: EditState): number {
  const footprint = transformedBounds({ ...state, scale: 1, translate: { x: 0, y: 0 } });
  const scale = Math.max(
    state.crop.width / Math.max(footprint.width, 1e-6),
    state.crop.height / Math.max(footprint.height, 1e-6),
  );
  // Ceil to the stored precision so rounding can never leave the crop a hair
  // larger than the footprint.
  return Math.max(MIN_SCALE, Math.ceil(scale * 10 ** PRECISION) / 10 ** PRECISION);
}

/** Wheel zoom around one plane point, so the pixel under the cursor stays. */
export function zoomAround(state: EditState, factor: number, anchor: EditPoint): EditState {
  const minScale = Math.max(MIN_SCALE, minimumScaleForCrop(state));
  const scale = clamp(state.scale * factor, minScale, MAX_SCALE);
  const ratio = scale / state.scale;
  const centerX = state.source_width / 2;
  const centerY = state.source_height / 2;
  return {
    ...state,
    scale,
    translate: {
      x: state.translate.x + (1 - ratio) * (anchor.x - centerX - state.translate.x),
      y: state.translate.y + (1 - ratio) * (anchor.y - centerY - state.translate.y),
    },
  };
}

function ratioFor(key: number | null): number | null {
  return key === null || !Number.isFinite(key) || key <= 0 ? null : key;
}

/** A ratio-locked rect centred on `center`, shrunk until it fits the bounds. */
function fitRatioRect(
  center: EditPoint,
  desiredWidth: number,
  bounds: EditRect,
  ratio: number,
): EditRect {
  let width = Math.max(MIN_CROP, desiredWidth);
  let height = width / ratio;
  if (height > bounds.height) {
    height = bounds.height;
    width = height * ratio;
  }
  if (width > bounds.width) {
    width = bounds.width;
    height = width / ratio;
  }
  if (height > bounds.height) {
    height = bounds.height;
    width = height * ratio;
  }
  width = Math.max(width, Math.min(MIN_CROP, bounds.width));
  height = Math.max(height, Math.min(MIN_CROP, bounds.height));
  return {
    x: clamp(center.x - width / 2, bounds.x, bounds.x + bounds.width - width),
    y: clamp(center.y - height / 2, bounds.y, bounds.y + bounds.height - height),
    width,
    height,
  };
}

/** Ratio-locked crop resize that anchors the opposite edge/corner. */
function resizeRatioCrop(
  crop: EditRect,
  handle: CropHandle,
  dx: number,
  dy: number,
  bounds: EditRect,
  ratio: number,
): EditRect {
  const west = handle.includes("w");
  const east = handle.includes("e");
  const north = handle.includes("n");
  const south = handle.includes("s");
  const horizontal = west || east;
  const vertical = north || south;
  const anchorLeft = crop.x;
  const anchorRight = crop.x + crop.width;
  const anchorTop = crop.y;
  const anchorBottom = crop.y + crop.height;
  const centerX = crop.x + crop.width / 2;
  const centerY = crop.y + crop.height / 2;
  const targetWidth = horizontal ? (east ? crop.width + dx : crop.width - dx) : 0;
  const targetHeight = vertical ? (south ? crop.height + dy : crop.height - dy) : 0;
  const maxWidthByBounds = east
    ? bounds.x + bounds.width - anchorLeft
    : west
      ? anchorRight - bounds.x
      : bounds.width;
  const maxHeightByBounds = south
    ? bounds.y + bounds.height - anchorTop
    : north
      ? anchorBottom - bounds.y
      : bounds.height;
  const maxWidth = Math.max(MIN_CROP, Math.min(maxWidthByBounds, maxHeightByBounds * ratio));

  let width: number;
  if (horizontal && vertical) {
    width = Math.max(targetWidth, targetHeight * ratio);
  } else if (horizontal) {
    width = targetWidth;
  } else {
    width = targetHeight * ratio;
  }
  width = clamp(width, Math.min(MIN_CROP, maxWidth), maxWidth);
  let height = width / ratio;
  if (height > maxHeightByBounds) {
    height = maxHeightByBounds;
    width = height * ratio;
  }
  if (width > bounds.width) {
    width = bounds.width;
    height = width / ratio;
  }
  if (height > bounds.height) {
    height = bounds.height;
    width = height * ratio;
  }

  const rawLeft = east ? anchorLeft : west ? anchorRight - width : centerX - width / 2;
  const rawTop = south ? anchorTop : north ? anchorBottom - height : centerY - height / 2;
  return {
    x: clamp(rawLeft, bounds.x, bounds.x + bounds.width - width),
    y: clamp(rawTop, bounds.y, bounds.y + bounds.height - height),
    width,
    height,
  };
}

/** Resize the crop from one of the eight handles.

  A non-null ratio keeps the preset aspect ratio and anchors the opposite
  edge or corner; a null ratio resizes freely. Normalization then keeps the
  result inside the transformed image bounds.
*/
export function dragCropResize(
  state: EditState,
  handle: CropHandle,
  dx: number,
  dy: number,
  ratioInput: number | null,
): EditState {
  const bounds = transformedBounds(state);
  const ratio = ratioFor(ratioInput);
  if (ratio !== null) {
    return clampCropToBounds({
      ...state,
      crop: resizeRatioCrop(state.crop, handle, dx, dy, bounds, ratio),
    });
  }
  const crop = state.crop;
  const west = handle.includes("w");
  const east = handle.includes("e");
  const north = handle.includes("n");
  const south = handle.includes("s");
  let left = crop.x + (west ? dx : 0);
  let right = crop.x + crop.width + (east ? dx : 0);
  let top = crop.y + (north ? dy : 0);
  let bottom = crop.y + crop.height + (south ? dy : 0);

  left = clamp(left, bounds.x, bounds.x + bounds.width);
  right = clamp(right, bounds.x, bounds.x + bounds.width);
  top = clamp(top, bounds.y, bounds.y + bounds.height);
  bottom = clamp(bottom, bounds.y, bounds.y + bounds.height);

  const minWidth = Math.min(MIN_CROP, bounds.width);
  const minHeight = Math.min(MIN_CROP, bounds.height);
  if (right - left < minWidth) {
    if (east) {
      right = Math.min(bounds.x + bounds.width, left + minWidth);
      left = right - minWidth;
    } else {
      left = Math.max(bounds.x, right - minWidth);
      right = left + minWidth;
    }
  }
  if (bottom - top < minHeight) {
    if (south) {
      bottom = Math.min(bounds.y + bounds.height, top + minHeight);
      top = bottom - minHeight;
    } else {
      top = Math.max(bounds.y, bottom - minHeight);
      bottom = top + minHeight;
    }
  }

  return clampCropToBounds({
    ...state,
    crop: { x: left, y: top, width: right - left, height: bottom - top },
  });
}

/** Grow or shrink the crop to one aspect ratio, keeping its center. */
export function fitCropToAspect(state: EditState, ratioInput: number | null): EditState {
  const ratio = ratioFor(ratioInput);
  if (ratio === null) {
    return state;
  }
  const bounds = transformedBounds(state);
  const center = {
    x: state.crop.x + state.crop.width / 2,
    y: state.crop.y + state.crop.height / 2,
  };
  const desired = Math.min(bounds.width, Math.max(state.crop.width, state.crop.height * ratio));
  return clampCropToBounds({
    ...state,
    crop: fitRatioRect(center, desired, bounds, ratio),
  });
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
        ? clampAnnotationToSource(
            { ...entry, cx: entry.cx + delta.x, cy: entry.cy + delta.y },
            state.source_width,
            state.source_height,
          )
        : entry,
    ),
  };
}

/** Resize one annotation from any of its eight handles.

  The plane delta is converted into content coordinates and then into the
  annotation's own rotated frame, so handles track the visible geometry even
  when the image (or an annotation) is flipped. Edge handles change one axis
  only; the opposite edge or corner stays anchored.
*/
export function dragAnnotationResize(
  state: EditState,
  annotationId: string,
  handle: AnnotationHandle,
  dx: number,
  dy: number,
): EditState {
  const annotation = findAnnotation(state, annotationId);
  const plane = annotationPlaneRect(state, annotation);
  const radians = (plane.rotation * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const localX = dx * cos + dy * sin;
  const localY = -dx * sin + dy * cos;
  const signX = handle.includes("e") ? 1 : handle.includes("w") ? -1 : 0;
  const signY = handle.includes("s") ? 1 : handle.includes("n") ? -1 : 0;
  const newWidth = signX === 0 ? plane.width : Math.max(MIN_SIZE, plane.width + signX * localX);
  const newHeight = signY === 0 ? plane.height : Math.max(MIN_SIZE, plane.height + signY * localY);
  // Shift the center so the opposite edge or corner stays anchored.
  const shiftX = (signX * (newWidth - plane.width)) / 2;
  const shiftY = (signY * (newHeight - plane.height)) / 2;
  const planeCenter = {
    x: plane.cx + shiftX * cos - shiftY * sin,
    y: plane.cy + shiftX * sin + shiftY * cos,
  };
  const center = planeToContent(state, planeCenter);
  return {
    ...state,
    annotations: state.annotations.map((entry) =>
      entry.annotation_id === annotationId
        ? clampAnnotationToSource(
            {
              ...entry,
              width: newWidth / state.scale,
              height: newHeight / state.scale,
              cx: center.x,
              cy: center.y,
            },
            state.source_width,
            state.source_height,
          )
        : entry,
    ),
  };
}

/** Rotate one annotation around its own centre from a plane delta.

  The delta is measured on screen, so it is divided by the flip sign before it
  becomes the annotation's own angle. With snapping on (the default), the
  resulting plane angle lands on a 45-degree step when within about 5 degrees;
  holding Alt passes `false` and keeps the raw angle.
*/
export function rotateAnnotationBy(
  state: EditState,
  annotationId: string,
  planeDeltaDegrees: number,
  snap: boolean,
): EditState {
  const annotation = findAnnotation(state, annotationId);
  const plane = annotationPlaneRect(state, annotation);
  const raw = plane.rotation + planeDeltaDegrees;
  const target = snap ? snapRotation(raw) : wrapRotation(raw);
  const delta = (target - plane.rotation) / flipSign(state);
  return {
    ...state,
    annotations: state.annotations.map((entry) =>
      entry.annotation_id === annotationId
        ? clampAnnotationToSource(
            { ...entry, rotation: wrapRotation(entry.rotation + delta) },
            state.source_width,
            state.source_height,
          )
        : entry,
    ),
  };
}
