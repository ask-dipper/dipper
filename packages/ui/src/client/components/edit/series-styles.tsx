// A chart's series styles, changed by hand (concept/apps.md#series-styles): each series' color,
// picked from the theme's eight series colors, and for a series drawn as a line whether it is
// solid, dashed, or dotted. Clearing a color gives the series back the one it takes on its own.
import {
  combo,
  datasetGrouping,
  scatter,
  series,
  SERIES_SLOTS,
  type ComboComponent,
  type Component,
  type DatasetResult,
  type ScatterComponent,
  type SeriesComponent,
  type Stroke,
} from "@dipper/core/browser";
import type { ReactNode } from "react";
import { comboData } from "../../data/combo.ts";
import { scatterData } from "../../data/scatter.ts";
import { chartData, colorOf, seriesName, type ChartSeries } from "../../data/series.ts";
import { update, type SendOp } from "../../layout/edit/context.ts";
import { usePage } from "../../page.ts";
import { withField } from "../../data/field-map.ts";
import { Segmented, type Choice } from "../segmented.tsx";

/** A chart whose series take a color by hand: every kind drawn on two axes. */
type Styled = SeriesComponent | ComboComponent | ScatterComponent;

export const takesStyles = (component: Component): component is Styled =>
  series.is(component) || combo.is(component) || scatter.is(component);

/** A series as the menu lists it. */
interface Listed {
  /** The name the chart sets its color and stroke by. */
  readonly name: string;
  readonly label: string;
  /** The color it is drawn in now. */
  readonly color: string;
  /** How its line is drawn, or undefined for a series that isn't a line. */
  readonly line?: Line;
}

type Line = Stroke | "solid";

const LINES: readonly Choice<Line>[] = [
  { value: "solid", label: "Solid", hint: "A solid line" },
  { value: "dashed", label: "Dashed", hint: "A dashed line" },
  { value: "dotted", label: "Dotted", hint: "A dotted line" },
];

type Page = Pick<ReturnType<typeof usePage>, "slotMap" | "app">;

/** A chart's series by name, once each: a split chart with two measures draws each value twice. */
function listed(all: readonly ChartSeries[], dashable: (s: ChartSeries) => boolean): Listed[] {
  const byName = new Map(
    all.map((s) => [
      seriesName(s),
      {
        name: seriesName(s),
        label: s.splitValue ?? s.label,
        color: s.color,
        ...(dashable(s) ? { line: s.stroke ?? ("solid" as const) } : {}),
      },
    ]),
  );
  return [...byName.values()];
}

/** A scatter plot's groups, named by their values, or by its y field with no group. */
function groupsOf(component: ScatterComponent, result: DatasetResult, page: Page): Listed[] {
  const groups = scatterData(component, result, page.slotMap)?.groups ?? [];
  return groups.map(({ label, color }) => ({
    name: component.group === undefined ? component.y : label,
    label,
    color,
  }));
}

/** The series the chart draws of its dataset's rows, or none when a table takes its place. */
function seriesOf(component: Styled, result: DatasetResult, page: Page): Listed[] {
  if (scatter.is(component)) {
    return groupsOf(component, result, page);
  }
  const dataset = page.app.datasets?.[component.dataset];
  const grouping = dataset === undefined ? [] : datasetGrouping(dataset);
  if (combo.is(component)) {
    const data = comboData(component, result, page.slotMap, grouping);
    return listed(data?.series ?? [], (s) => data?.lines.includes(s) === true);
  }
  const lines = component.type === "line" || component.type === "area";
  const data = chartData(component, result, page.slotMap, grouping);
  return listed(data?.series ?? [], () => lines);
}

interface StylesProps {
  readonly component: Styled;
  readonly result: DatasetResult | undefined;
  readonly edit: SendOp;
}

/** Every series the chart draws, each with its colors and, for a line, how it is drawn. */
export function SeriesStyles({ component, result, edit }: StylesProps): ReactNode {
  const page = usePage();
  const all = result === undefined ? [] : seriesOf(component, result, page);
  const { id, colors } = component;
  const strokes = "strokes" in component ? component.strokes : undefined;
  const send = (set: Readonly<Record<string, unknown>>): void => {
    void edit(update(id, set));
  };
  if (all.length === 0) {
    return <p className="text-xs text-fg-2">The chart draws no series yet.</p>;
  }
  return all.map((item) => (
    <div key={item.name} role="group" aria-label={item.label} className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-xs text-fg-2" title={item.label}>
          {item.label}
        </span>
        {colors !== undefined && Object.hasOwn(colors, item.name) ? (
          <button
            type="button"
            className="shrink-0 text-xs text-fg-2 underline-offset-2 hover:text-foreground hover:underline"
            onClick={() => {
              send({ colors: withField<number>(colors, item.name, undefined) });
            }}
          >
            Automatic color
          </button>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Swatches
          color={item.color}
          onPick={(slot) => {
            send({ colors: withField<number>(colors, item.name, slot) });
          }}
        />
        {item.line === undefined ? null : (
          <Segmented
            choices={LINES}
            value={item.line}
            onChange={(line) => {
              const stroke = line === "solid" ? undefined : line;
              send({ strokes: withField<Stroke>(strokes, item.name, stroke) });
            }}
          />
        )}
      </div>
    </div>
  ));
}

interface SwatchesProps {
  /** The color the series is drawn in now, which is pressed when it is one of the eight. */
  readonly color: string;
  readonly onPick: (slot: number) => void;
}

/** The theme's eight series colors, which follow the theme and light or dark mode. */
function Swatches({ color, onPick }: SwatchesProps): ReactNode {
  return (
    <div role="group" aria-label="Color" className="flex h-7 items-center gap-1.5">
      {SERIES_SLOTS.map((slot) => (
        <button
          key={slot}
          type="button"
          title={`Color ${String(slot)}`}
          aria-label={`Color ${String(slot)}`}
          aria-pressed={colorOf(slot) === color}
          className="size-5 rounded-full ring-offset-2 ring-offset-popover aria-pressed:ring-2 aria-pressed:ring-ring"
          style={{ background: colorOf(slot) }}
          onClick={() => {
            onPick(slot);
          }}
        />
      ))}
    </div>
  );
}
