import {
  addAnnotationFromPlaneRect,
  annotationPlaneRect,
  defaultAnnotationLineWidth,
  dragAnnotationMove,
  dragAnnotationResize,
  dragCropMove,
  dragCropResize,
  dragPan,
  rotateAnnotationBy,
  type AnnotationHandle,
  type CropHandle,
  type EditPoint,
  type EditRect,
  type EditState,
} from "./imageEditState";

/** One pointer gesture started on the stage, with the state it started from. */

export type GestureKind =
  | "crop-pan"
  | "crop-move"
  | "crop-resize"
  | "annotation-move"
  | "annotation-resize"
  | "annotation-rotate"
  | "draw";

export type Gesture = {
  kind: GestureKind;
  handle: CropHandle | AnnotationHandle | null;
  annotationId: string | null;
  startX: number;
  startY: number;
  /** Plane units per screen pixel, fixed for the whole gesture. */
  factor: number;
  /** Pointer position on the plane when the gesture started. */
  startPlane: EditPoint;
  /** Plane angle from the annotation centre, for the rotation handle. */
  startAngle: number;
  /** Minimum drawn size before the gesture counts as a click. */
  minPlane: number;
  /** Color of a newly drawn annotation. */
  drawColor: string;
  base: EditState;
  latest: EditState;
};

/** Apply one pointer delta to the gesture's starting state.

  Every branch is pure, so the component only owns pointer bookkeeping. A
  null crop `aspectRatio` means a free resize.
*/
export function applyGesture(
  gesture: Gesture,
  dx: number,
  dy: number,
  altKey: boolean,
  cropAspectRatio: number | null,
): EditState {
  switch (gesture.kind) {
    case "crop-pan":
      return dragPan(gesture.base, dx, dy);
    case "crop-move":
      return dragCropMove(gesture.base, dx, dy);
    case "crop-resize":
      return dragCropResize(
        gesture.base,
        (gesture.handle as CropHandle | null) ?? "se",
        dx,
        dy,
        cropAspectRatio,
      );
    case "annotation-move":
      return dragAnnotationMove(gesture.base, gesture.annotationId ?? "", dx, dy);
    case "annotation-resize":
      return dragAnnotationResize(
        gesture.base,
        gesture.annotationId ?? "",
        (gesture.handle as AnnotationHandle | null) ?? "se",
        dx,
        dy,
      );
    case "annotation-rotate": {
      const annotationId = gesture.annotationId ?? "";
      const annotation = gesture.base.annotations.find(
        (entry) => entry.annotation_id === annotationId,
      );
      if (annotation === undefined) {
        return gesture.base;
      }
      const plane = annotationPlaneRect(gesture.base, annotation);
      const point = {
        x: gesture.startPlane.x + dx,
        y: gesture.startPlane.y + dy,
      };
      const angle = Math.atan2(point.y - plane.cy, point.x - plane.cx);
      const delta = ((angle - gesture.startAngle) * 180) / Math.PI;
      return rotateAnnotationBy(gesture.base, annotationId, delta, !altKey);
    }
    case "draw": {
      const annotationId = gesture.annotationId ?? "";
      const current = {
        x: gesture.startPlane.x + dx,
        y: gesture.startPlane.y + dy,
      };
      const rect: EditRect = {
        x: Math.min(gesture.startPlane.x, current.x),
        y: Math.min(gesture.startPlane.y, current.y),
        width: Math.abs(current.x - gesture.startPlane.x),
        height: Math.abs(current.y - gesture.startPlane.y),
      };
      return addAnnotationFromPlaneRect(
        gesture.base,
        annotationId,
        rect,
        gesture.drawColor,
        defaultAnnotationLineWidth(gesture.base),
      );
    }
  }
}
