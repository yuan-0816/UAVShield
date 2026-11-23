import dayjs, { type Dayjs } from "dayjs";

import type { InspectionPeriod } from "./api/inspectionWork";
import { formatTaipeiDateTime } from "./format";

export type PeriodIssue = "incomplete" | "endBeforeStart" | "invalid";

const minutesExceptZero = Array.from({ length: 59 }, (_, index) => index + 1);
const secondsExceptZero = Array.from({ length: 59 }, (_, index) => index + 1);

/** Time panel options that only offer whole hours, matching stored precision. */
export const hourOnlyTime = {
  disabledTime: () => ({
    disabledHours: () => [],
    disabledMinutes: () => minutesExceptZero,
    disabledSeconds: () => secondsExceptZero,
  }),
};

/** Stored ISO (Asia/Taipei whole hour) to the picker's wall-clock value. */
export function periodToPicker(iso: string | null | undefined): Dayjs | null {
  if (iso === null || iso === undefined) return null;
  const text = formatTaipeiDateTime(iso);
  if (text === null) return null;
  return dayjs(text);
}

/** Picker value back to a stored ISO string, always Asia/Taipei whole hour. */
export function pickerToPeriod(value: Dayjs | null): string | null {
  if (value === null) return null;
  return `${value.format("YYYY-MM-DD")}T${value.format("HH")}:00:00+08:00`;
}

/** Stored ISO to a readable Asia/Taipei wall-clock string. */
export function formatPeriod(iso: string | null | undefined): string {
  if (iso === null || iso === undefined) return "";
  return formatTaipeiDateTime(iso) ?? iso;
}

/** Current Asia/Taipei time truncated to the hour; never rounds up. */
export function taipeiNowHour(): Dayjs {
  const text = formatTaipeiDateTime(new Date().toISOString());
  if (text === null) return dayjs();
  return dayjs(`${text.slice(0, 13)}:00`);
}

/** Two periods match when both ends match; missing ends compare alike. */
export function periodEquals(
  left: InspectionPeriod | null | undefined,
  right: InspectionPeriod | null | undefined,
): boolean {
  const a = left ?? null;
  const b = right ?? null;
  if (a === null || b === null) return a === b;
  return (a.start ?? null) === (b.start ?? null) && (a.end ?? null) === (b.end ?? null);
}

/** Treat null and blank like the backend's absent end. */
function blankToNull(value: string | null): string | null {
  return value === null || value.trim() === "" ? null : value;
}

/** Issue for a present pair, mirroring backend validate_period.

  A date without a clock time or a value that cannot be parsed is invalid
  (the pickers always send whole hours, so this only guards typed or
  corrupted input); an end before the start is rejected the same way the
  backend compares the normalized instants.
*/
function pairIssue(start: string | null, end: string | null): PeriodIssue | null {
  if (start === null || end === null) return "incomplete";
  if (!start.includes(":") || !end.includes(":")) return "invalid";
  const startMs = Date.parse(start);
  const endMs = Date.parse(end);
  if (Number.isNaN(startMs) || Number.isNaN(endMs)) return "invalid";
  if (endMs < startMs) return "endBeforeStart";
  return null;
}

/** Issue for the project default draft; both ends may be cleared together. */
export function defaultPeriodIssue(start: string | null, end: string | null): PeriodIssue | null {
  const from = blankToNull(start);
  const to = blankToNull(end);
  if (from === null && to === null) return null;
  return pairIssue(from, to);
}

/** Issue for a custom work period draft; both ends are required. */
export function customPeriodIssue(start: string | null, end: string | null): PeriodIssue | null {
  return pairIssue(blankToNull(start), blankToNull(end));
}
