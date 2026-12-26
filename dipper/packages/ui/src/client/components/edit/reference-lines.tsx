// A chart's reference lines, changed by hand (concept/apps.md#hand-edits): each line's kind
// (target, average, or median), value, label, and color, and lines removed and added, within the
// rules of reference lines (concept/apps.md#reference-lines).
import {
  levelOf,
  MOST_REFERENCE_LINES,
  series,
  type Component,
  type DatasetResult,
  type ReferenceLine,
  type SeriesComponent,
  LEVEL_NAMES,
} from "@dipper/core/browser";
import { PlusIcon, Trash2Icon } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { update, type SendOp } from "../../data/app-edit.ts";
import type { ShownField } from "./fields.ts";
import { LineParts } from "./line-parts.tsx";
import { Segmented, type Choice } from "../segmented.tsx";

type Kind = "target" | "average" | "median";

const KINDS: readonly Choice<Kind>[] = [
  { value: "target", label: "Target", hint: "A value you set" },
  { value: "average", label: LEVEL_NAMES.average, hint: "The chart’s average" },
  { value: "median", label: LEVEL_NAMES.median, hint: "The chart’s median" },
];

/** Whether the chart takes reference lines: a series chart the check allows them on. */
export const takesLines = (component: Component): component is SeriesComponent =>
  series.is(component) && series.takesReferenceLines(component);

const kindOf = (line: ReferenceLine): Kind => ("value" in line ? "target" : line.how);

/** Where a new target starts: the measure's average, to two digits, so it lands on the chart. */
export function typicalOf(result: DatasetResult | undefined, field: string): number {
  const values = (result?.current.rows ?? []).flatMap((row) => {
    const value = row[field];
    return typeof value === "number" ? [value] : [];
  });
  return Number((levelOf("average", values) ?? 0).toPrecision(2));
}

interface New {
  readonly kind: Kind;
  /** The chart's measures, of which an average or a median names one when there are several. */
  readonly y: readonly string[];
  readonly typical: number;
  readonly label: string | undefined;
}

/** A line of a kind, with its label. A target keeps its value and color. */
function lineOf({ kind, y, typical, label }: New, from?: ReferenceLine): ReferenceLine {
  const labeled = label === undefined ? {} : { label };
  if (kind === "target") {
    const kept = from !== undefined && "value" in from ? from : { value: typical };
    return { ...kept, ...labeled };
  }
  const [first] = y;
  const of = y.length > 1 && first !== undefined ? { of: first } : {};
  return { how: kind, ...of, ...labeled };
}

interface LinesProps {
  readonly component: SeriesComponent;
  readonly fields: readonly ShownField[];
  readonly result: DatasetResult | undefined;
  readonly edit: SendOp;
}

/** Every line on a series chart, each with its controls, and the buttons that add one. */
export function ReferenceLinesPart({ component, fields, result, edit }: LinesProps): ReactNode {
  const { id, y } = component;
  return (
    <LineList
      lines={component.reference_lines ?? []}
      y={y}
      fields={fields}
      typical={typicalOf(result, y[0] ?? "")}
      onSave={async (next) =>
        edit(update(id, { reference_lines: next.length === 0 ? null : next }))
      }
    />
  );
}

interface LineListProps {
  readonly lines: readonly ReferenceLine[];
  /** The measures the lines can be of. One axis of a scatter plot names none. */
  readonly y?: readonly string[];
  readonly fields?: readonly ShownField[];
  /** Where a new target starts. */
  readonly typical: number;
  /** What names the lines apart from another list's, such as "X axis". */
  readonly name?: string;
  readonly onSave: (lines: readonly ReferenceLine[]) => Promise<void>;
}

export function LineList(props: LineListProps): ReactNode {
  const { lines, y = [], fields = [], typical, name, onSave: save } = props;
  const put = async (index: number, line: ReferenceLine): Promise<void> =>
    save(lines.map((held, at) => (at === index ? line : held)));
  const prefix = name === undefined ? "Line" : `${name} line`;
  return (
    <>
      {lines.map((line, index) => (
        <div
          // A line has no id: its place in the list is what names it.
          key={index}
          role="group"
          aria-label={`${prefix} ${String(index + 1)}`}
          className="flex flex-col gap-2 rounded-md border border-line-faint p-2.5"
        >
          <div className="flex items-center justify-between gap-2">
            <Segmented
              choices={KINDS}
              value={kindOf(line)}
              onChange={(kind) => {
                void put(index, lineOf({ kind, y, typical, label: line.label }, line));
              }}
            />
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Remove the line"
              onClick={() => {
                void save(lines.filter((_held, at) => at !== index));
              }}
            >
              <Trash2Icon />
            </Button>
          </div>
          <LineParts line={line} fields={fields} onChange={async (next) => put(index, next)} />
        </div>
      ))}
      <AddLine
        count={lines.length}
        onAdd={(kind) => {
          const label = kind === "target" ? "Target" : undefined;
          void save([...lines, lineOf({ kind, y, typical, label })]);
        }}
      />
    </>
  );
}

/** Target, average, or median: a click adds the line, and its controls change it. */
function AddLine({ count, onAdd }: { count: number; onAdd: (kind: Kind) => void }): ReactNode {
  if (count >= MOST_REFERENCE_LINES) {
    return <p className="text-caption text-fg-2">At most {MOST_REFERENCE_LINES} lines fit here.</p>;
  }
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {KINDS.map((kind) => (
        <Button
          key={kind.value}
          variant="outline"
          size="xs"
          aria-label={`Add ${kind.label.toLowerCase()} line`}
          onClick={() => {
            onAdd(kind.value);
          }}
        >
          <PlusIcon />
          {kind.label}
        </Button>
      ))}
    </div>
  );
}
