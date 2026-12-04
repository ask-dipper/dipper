// One reference line's value, color, measure, and label (concept/apps.md#reference-lines). A
// target has a value and a color. An average or a median has the measure it is of, when the chart
// draws several, and draws in that measure's color.
import { THEME_COLORS, type ReferenceLine } from "@dipper/core/browser";
import type { ReactNode } from "react";
import { Choice } from "../../inputs/fields.tsx";
import { columnLabel } from "../../data/format.ts";
import { themeColor } from "../../data/reference-lines.ts";
import type { ShownField } from "./fields.ts";
import { MENU_BOX, TitleBox } from "./title-box.tsx";

type Target = Extract<ReferenceLine, { value: number }>;
type Computed = Exclude<ReferenceLine, Target>;

/** A number as a person types it, such as $50,000 or 12.5%, or undefined for anything else. */
function parsed(typed: string): number | undefined {
  const percent = typed.endsWith("%");
  const value = Number(typed.replace(/[$,%\s]/g, ""));
  if (typed.trim() === "" || !Number.isFinite(value)) {
    return undefined;
  }
  return percent ? value / 100 : value;
}

/** The line with a new label, or with none, so it shows only its value or its kind. */
function withLabel(line: ReferenceLine, label: string | null): ReferenceLine {
  const { label: _old, ...rest } = line;
  return label === null ? rest : { ...rest, label };
}

interface LinePartsProps {
  readonly line: ReferenceLine;
  /** The chart's measures, for the one an average or a median is of. */
  readonly fields: readonly ShownField[];
  /** Saves the changed line, and settles once the page shows it. */
  readonly onChange: (line: ReferenceLine) => Promise<void>;
}

export function LineParts({ line, fields, onChange }: LinePartsProps): ReactNode {
  const kind = "value" in line ? "target" : line.how;
  return (
    <>
      {"value" in line ? (
        <TargetParts line={line} onChange={onChange} />
      ) : (
        <OfPart line={line} fields={fields} onChange={onChange} />
      )}
      <TitleBox
        title={line.label}
        clearable
        placeholder={kind === "target" ? "Shows only its value" : `Says ${kind}`}
        label="Label"
        className={MENU_BOX}
        onRename={async (label) => onChange(withLabel(line, label))}
      />
    </>
  );
}

function TargetParts({
  line,
  onChange,
}: {
  line: Target;
  onChange: (line: Target) => Promise<void>;
}): ReactNode {
  return (
    <div className="flex items-center gap-3">
      <TitleBox
        title={String(line.value)}
        label="Value"
        className={MENU_BOX}
        onRename={async (typed) => {
          // Text that isn't a number puts the old value back.
          const value = typed === null ? undefined : parsed(typed);
          await (value === undefined ? Promise.resolve() : onChange({ ...line, value }));
        }}
      />
      <div role="group" aria-label="Color" className="flex h-8 shrink-0 items-center gap-1.5">
        {THEME_COLORS.map((color) => (
          <button
            key={color}
            type="button"
            title={color}
            aria-label={color}
            aria-pressed={(line.color ?? "neutral") === color}
            className="size-5 rounded-full ring-offset-2 ring-offset-popover aria-pressed:ring-2 aria-pressed:ring-ring"
            style={{ background: themeColor(color) }}
            onClick={() => {
              void onChange({ ...line, color });
            }}
          />
        ))}
      </div>
    </div>
  );
}

interface OfProps {
  readonly line: Computed;
  readonly fields: readonly ShownField[];
  readonly onChange: (line: Computed) => Promise<void>;
}

/** The measure an average or a median is of, which a chart of one measure needn't name. */
function OfPart({ line, fields, onChange }: OfProps): ReactNode {
  if (fields.length < 2) {
    return null;
  }
  return (
    <Choice
      label="Of"
      value={line.of ?? ""}
      options={fields.map(({ name, column }) => ({
        value: name,
        label: column === undefined ? name : columnLabel(column),
      }))}
      onChange={(of) => {
        void onChange({ ...line, of });
      }}
    />
  );
}
