// What the kit's charts write along their axes, and the room it takes.
import type { ChartProps } from "./chart-props.ts";

/** The size of a label on an axis, --theme-size-caption, in px. */
const LABEL_PX = 12.5;

/** The width of a label in pixels. */
export type Measure = (text: string) => number;

let canvas: CanvasRenderingContext2D | null | undefined;

/** Measures labels in the page's own font. */
export function measurer(): Measure {
  canvas ??= document.createElement("canvas").getContext("2d");
  if (canvas === null) {
    return (text) => text.length * LABEL_PX * 0.6;
  }
  const context = canvas;
  context.font = `${String(LABEL_PX)}px ${getComputedStyle(document.body).fontFamily}`;
  // The labels are drawn with digits all as wide as a 0.
  return (text) => context.measureText(text.replaceAll(/\d/gu, "0")).width;
}

/** The text, cut short with an ellipsis when it is wider than its room. */
export function fit(text: string, room: number, measure: Measure): string {
  if (measure(text) <= room) {
    return text;
  }
  let cut = text.slice(0, 80);
  while (cut.length > 1 && measure(`${cut}…`) > room) {
    cut = cut.slice(0, -1);
  }
  return `${cut.trimEnd()}…`;
}

const COMPACT = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 });

/** $1.2M for $1,200,000, and $0 for $0.00: the text with its number shortened, when that is the value. */
function shortened(value: number, text: string): string {
  const [digits] = /\d[\d,]*(?:\.\d+)?/u.exec(text) ?? [];
  const size = Math.abs(value);
  const whole = size > 0 && size < 1000;
  return whole || digits === undefined || Number(digits.replaceAll(",", "")) !== size
    ? text
    : text.replace(digits, COMPACT.format(size));
}

/** The y-axis labels, short unless that would write two of them alike. */
export function tickLabels(
  ticks: readonly number[],
  { formatTick, formatY = String }: Pick<ChartProps, "formatTick" | "formatY">,
): string[] {
  if (formatTick !== undefined) {
    return ticks.map((tick) => formatTick(tick));
  }
  const full = ticks.map((tick) => formatY(tick));
  const short = full.map((text, index) => shortened(ticks[index] ?? 0, text));
  return new Set(short).size === ticks.length ? short : full;
}

export interface NameLabel {
  readonly index: number;
  readonly x: number;
  readonly text: string;
}

const NAME_GAP = 8;
/** The room a name keeps before the axis cuts it short, enough for Dec 25, 2026. */
const NAME_ROOM = 80;

/**
 * The names under the plot: as many as have room, evenly spaced from the first, and cut short
 * where even a few are too long. `edges` are how far left and right of the plot one may reach.
 */
export function nameLabels({
  names,
  center,
  edges: [left, right],
  measure,
}: {
  readonly names: readonly string[];
  readonly center: (index: number) => number;
  readonly edges: readonly [number, number];
  readonly measure: Measure;
}): NameLabel[] {
  const across = right - left;
  const band = names.length > 1 ? Math.max(1, center(1) - center(0)) : across;
  const widest = Math.max(0, ...names.map(measure));
  const every = Math.ceil((Math.min(widest, NAME_ROOM) + NAME_GAP) / band);
  const room = Math.min(every * band - NAME_GAP, across);
  const placed: NameLabel[] = [];
  let end = -Infinity;
  for (let index = 0; index < names.length; index += every) {
    const text = fit(names[index] ?? "", room, measure);
    const half = measure(text) / 2;
    const x = Math.max(left + half, Math.min(center(index), right - half));
    // One moved in from the plot's edge can come up against the label before it.
    if (x - half >= end + NAME_GAP / 2) {
      placed.push({ index, x, text });
      end = x + half;
    }
  }
  return placed;
}
