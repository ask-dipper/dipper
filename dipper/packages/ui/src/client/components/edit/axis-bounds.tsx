// A chart's value axis bounds, changed by hand (concept/apps.md#hand-edits): Min and Max on a
// single-axis series chart (except 100% stacked), or Left axis and Right axis on a combo or
// dual-axis line chart. Shared scales are preserved read-only.
import {
  combo,
  series,
  type AxisEnds,
  type ComboComponent,
  type Component,
  type SeriesComponent,
  type Level,
  type YAxis,
} from "@dipper/core/browser";
import { useState, type ReactNode } from "react";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { update, type SendOp } from "../../data/app-edit.ts";
import type { ShownField } from "./fields.ts";
import { kindOf } from "./field-summary.ts";
import { formatAxisBound, fromWords, parseAxisBound } from "./numbers.ts";
import { MENU_BOX } from "./title-box.tsx";
import { useKeptBox } from "./typed.ts";
import { Problem } from "../../states/problem.tsx";

export type BoundedComponent = SeriesComponent | ComboComponent;

/** Whether the component takes hand-edited axis bounds: combo, or any non-100%-stacked series. */
export const takesAxes = (component: Component): component is BoundedComponent =>
  combo.is(component) || (series.is(component) && component.percent !== true);

/** Whether the component draws two value axes (left and right). */
const isDualAxis = (component: BoundedComponent): boolean =>
  combo.is(component) || component.right !== undefined;

/** The Edit menu section heading for a chart's axes. */
export function axesTitle(component: BoundedComponent): string {
  if (isDualAxis(component)) {
    return "Axes";
  }
  return series.is(component) && component.horizontal === true ? "Value axis" : "Y axis";
}

/** The first measure name on an axis, which decides whether that axis is percent-formatted. */
function firstMeasureOf(component: BoundedComponent, side: "left" | "right"): string | undefined {
  if (combo.is(component)) {
    return side === "left" ? component.bars[0] : component.lines[0];
  }
  const right = new Set(component.right ?? []);
  if (side === "right") {
    return component.y.find((name) => right.has(name)) ?? component.right?.[0];
  }
  return component.y.find((name) => !right.has(name)) ?? component.y[0];
}

function isPercentAxis(
  component: BoundedComponent,
  fields: readonly ShownField[],
  side: "left" | "right",
): boolean {
  const name = firstMeasureOf(component, side);
  const field = name === undefined ? undefined : fields.find((f) => f.name === name);
  return field !== undefined && kindOf(component, field) === "percent";
}

/** Builds the next axis object (or null when empty), preserving any shared `scale`. */
function nextAxisValue(
  min: Level | undefined,
  max: Level | undefined,
  scale: string | undefined,
): YAxis | null {
  const next: { min?: Level; max?: Level; scale?: string } = {
    ...(scale === undefined ? {} : { scale }),
    ...(min === undefined ? {} : { min }),
    ...(max === undefined ? {} : { max }),
  };
  return Object.keys(next).length === 0 ? null : next;
}

/** Formats a sibling chart's scale end for placeholders and error messages. */
function scaleEndLabel(value: Level, percent: boolean): string {
  if (typeof value !== "number") {
    return fromWords(value);
  }
  return percent ? `${formatAxisBound(value, true)}%` : String(value);
}

interface BoundInputProps {
  readonly label: string;
  readonly ariaLabel: string;
  readonly value: number | undefined;
  readonly placeholder: string;
  readonly percent: boolean;
  readonly onCommit: (next: number | undefined) => Promise<void> | undefined;
}

function BoundInput({
  label,
  ariaLabel,
  value,
  placeholder,
  percent,
  onCommit,
}: BoundInputProps): ReactNode {
  const box = useKeptBox({
    text: formatAxisBound(value, percent),
    keep: (text): Promise<void> | undefined => {
      const trimmed = text.trim();
      if (trimmed === "") {
        return value === undefined ? undefined : onCommit(undefined);
      }
      const parsed = parseAxisBound(trimmed, percent);
      return parsed === undefined || parsed === value ? undefined : onCommit(parsed);
    },
  });
  return (
    <label className="flex min-w-0 flex-1 flex-col gap-1">
      <span className="text-caption text-fg-2">{label}</span>
      <div className="relative">
        <input
          data-no-drag
          inputMode="decimal"
          aria-label={ariaLabel}
          className={cn(MENU_BOX, percent && "pr-7")}
          placeholder={placeholder}
          {...box}
        />
        {percent ? (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-caption text-fg-2"
          >
            %
          </span>
        ) : null}
      </div>
    </label>
  );
}

interface AxisRowProps {
  readonly heading?: string | undefined;
  readonly ariaPrefix: string;
  readonly axis: YAxis | AxisEnds | undefined;
  readonly scaleEnds?: AxisEnds | undefined;
  readonly percent: boolean;
  readonly onSave: (next: YAxis | null) => Promise<void>;
}

function scaleConflict(
  end: "min" | "max",
  candidate: Level | undefined,
  scale: string | undefined,
  scaleEnds: AxisEnds | undefined,
  percent: boolean,
): string | undefined {
  if (scale === undefined || candidate === undefined) {
    return undefined;
  }
  const sibling = scaleEnds?.[end];
  return sibling !== undefined && candidate !== sibling
    ? `Scale ${scale} sets ${end} to ${scaleEndLabel(sibling, percent)}.`
    : undefined;
}

const crossedEnds = (min: Level | undefined, max: Level | undefined): boolean =>
  typeof min === "number" && typeof max === "number" && min >= max;

/** Validates a candidate (min, max) pair against ordering and any sibling chart's shared scale. */
function boundError(
  end: "min" | "max",
  nextMin: Level | undefined,
  nextMax: Level | undefined,
  scale: string | undefined,
  scaleEnds: AxisEnds | undefined,
  percent: boolean,
): string | undefined {
  const candidate = end === "min" ? nextMin : nextMax;
  const conflict = scaleConflict(end, candidate, scale, scaleEnds, percent);
  if (conflict !== undefined) {
    return conflict;
  }
  const shared = scale === undefined ? undefined : scaleEnds;
  return crossedEnds(nextMin ?? shared?.min, nextMax ?? shared?.max)
    ? "Min must be less than max."
    : undefined;
}

const typedEnd = (end: Level | undefined): number | undefined =>
  typeof end === "number" ? end : undefined;

/** What an empty box says: where its number is read from, or what sets that end instead. */
function boundPlaceholder(
  end: "min" | "max",
  own: Level | undefined,
  scale: string | undefined,
  scaleEnds: AxisEnds | undefined,
  percent: boolean,
): string {
  if (typeof own === "object") {
    return fromWords(own);
  }
  const sibling = scaleEnds?.[end];
  return scale !== undefined && sibling !== undefined
    ? `From ${scale}: ${scaleEndLabel(sibling, percent)}`
    : "Auto";
}

interface AxisRowHeaderProps {
  readonly heading?: string | undefined;
  readonly ariaPrefix: string;
  readonly hasEnd: boolean;
  readonly onReset: () => void;
}

function AxisRowHeader({ heading, ariaPrefix, hasEnd, onReset }: AxisRowHeaderProps): ReactNode {
  if (heading === undefined && !hasEnd) {
    return null;
  }
  return (
    <div className="flex items-center justify-between gap-2">
      {heading === undefined ? (
        <span />
      ) : (
        <span className="text-caption font-medium text-fg-2">{heading}</span>
      )}
      {hasEnd ? (
        <button
          type="button"
          aria-label={`Reset ${ariaPrefix.toLowerCase()}`}
          className="text-caption text-fg-2 underline-offset-2 hover:text-foreground hover:underline"
          onClick={onReset}
        >
          Reset
        </button>
      ) : null}
    </div>
  );
}

function AxisRow({
  heading,
  ariaPrefix,
  axis,
  scaleEnds,
  percent,
  onSave,
}: AxisRowProps): ReactNode {
  const [error, setError] = useState<string | undefined>(undefined);
  const scale = axis !== undefined && "scale" in axis ? axis.scale : undefined;
  const { min, max } = axis ?? {};

  const commit = (end: "min" | "max", value: number | undefined): Promise<void> | undefined => {
    const nextMin = end === "min" ? value : min;
    const nextMax = end === "max" ? value : max;
    const problem = boundError(end, nextMin, nextMax, scale, scaleEnds, percent);
    if (problem !== undefined) {
      setError(problem);
      return undefined;
    }
    setError(undefined);
    return onSave(nextAxisValue(nextMin, nextMax, scale));
  };

  return (
    <div className="flex flex-col gap-1.5">
      <AxisRowHeader
        heading={heading}
        ariaPrefix={ariaPrefix}
        hasEnd={min !== undefined || max !== undefined}
        onReset={() => {
          setError(undefined);
          void onSave(nextAxisValue(undefined, undefined, scale));
        }}
      />
      <div className="flex items-start gap-2">
        <BoundInput
          label="Min"
          ariaLabel={`${ariaPrefix} min`}
          value={typedEnd(min)}
          placeholder={boundPlaceholder("min", min, scale, scaleEnds, percent)}
          percent={percent}
          onCommit={(value): Promise<void> | undefined => commit("min", value)}
        />
        <BoundInput
          label="Max"
          ariaLabel={`${ariaPrefix} max`}
          value={typedEnd(max)}
          placeholder={boundPlaceholder("max", max, scale, scaleEnds, percent)}
          percent={percent}
          onCommit={(value): Promise<void> | undefined => commit("max", value)}
        />
      </div>
      <Problem text={error} />
      {scale === undefined ? null : <p className="text-caption text-fg-2">Shared scale: {scale}</p>}
    </div>
  );
}

export interface AxisBoundsProps {
  readonly component: BoundedComponent;
  readonly fields: readonly ShownField[];
  /** Ends set by other charts in the same `y_axis.scale`, when this chart shares one. */
  readonly scaleEnds?: AxisEnds | undefined;
  readonly edit: SendOp;
}

export function AxisBounds({ component, fields, scaleEnds, edit }: AxisBoundsProps): ReactNode {
  const dual = isDualAxis(component);
  const leftPercent = isPercentAxis(component, fields, "left");
  const rightPercent = dual && isPercentAxis(component, fields, "right");
  const save =
    (field: "y_axis" | "right_axis") =>
    async (next: YAxis | null): Promise<void> =>
      edit(update(component.id, { [field]: next }));

  if (!dual) {
    return (
      <AxisRow
        ariaPrefix={axesTitle(component)}
        axis={component.y_axis}
        scaleEnds={scaleEnds}
        percent={leftPercent}
        onSave={save("y_axis")}
      />
    );
  }
  return (
    <div className="flex flex-col gap-3">
      <AxisRow
        heading="Left axis"
        ariaPrefix="Left axis"
        axis={component.y_axis}
        percent={leftPercent}
        onSave={save("y_axis")}
      />
      <AxisRow
        heading="Right axis"
        ariaPrefix="Right axis"
        axis={component.right_axis}
        percent={rightPercent}
        onSave={save("right_axis")}
      />
    </div>
  );
}
