// Which markers a reader sees while inspecting one row: those on its own day, and those close by.
// Close by means the bucket on either side, or on a crowded chart within a marker's width, where
// markers a few pixels apart cover each other.
import type { XModel } from "../x-model.ts";
import type { ChartMarker } from "./marker-group.tsx";

/** The markers on one row of the chart. */
export interface MarkedRow {
  readonly index: number;
  readonly markers: readonly ChartMarker[];
}

export interface NearMarkers {
  /** On the inspected row's own day. */
  readonly here: readonly ChartMarker[];
  /** On other rows close by, nearest first. */
  readonly nearby: readonly ChartMarker[];
}

interface Plot {
  readonly x: XModel;
  readonly data: readonly Record<string, unknown>[];
}

/** How far across the plot a marker still counts as close by, in pixels. */
const NEAR = 24;

/** Whether two rows share a day, as every hour of a marked day does. */
function sameDay(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  const [first, second] = [a["date"], b["date"]];
  return (
    first instanceof Date &&
    second instanceof Date &&
    first.toDateString() === second.toDateString()
  );
}

export function markersNear(
  marks: readonly MarkedRow[],
  { x, data }: Plot,
  index: number,
): NearMarkers {
  const point = data[index];
  if (point === undefined) {
    return { here: [], nearby: [] };
  }
  const at = x.at(point);
  const here: ChartMarker[] = [];
  const close: { readonly distance: number; readonly markers: readonly ChartMarker[] }[] = [];
  for (const { index: marked, markers } of marks) {
    const row = data[marked];
    if (row === undefined) {
      continue;
    }
    const distance = Math.abs(x.at(row) - at);
    if (marked === index || sameDay(row, point)) {
      here.push(...markers);
    } else if (Math.abs(marked - index) === 1 || distance <= NEAR) {
      close.push({ distance, markers });
    }
  }
  return {
    here,
    nearby: close.toSorted((a, b) => a.distance - b.distance).flatMap(({ markers }) => markers),
  };
}
