// One reference line's value, color, measure, and label (concept/apps.md#reference-lines). A
// target has a value and a color. An average or a median has the measure it is of, when the chart
// draws several, and draws in that measure's color.
import {
  THEME_COLORS,
  type ReferenceLine,
  type ThemeColor,
  themeColor,
} from "@dipper/core/browser";
import type { ReactNode } from "react";
import { Choice } from "../../inputs/fields.tsx";
import { columnLabel } from "../../data/format.ts";
import type { ShownField } from "./fields.ts";
import { fromWords, parsed } from "./numbers.ts";
import { MENU_BOX, TitleBox } from "./title-box.tsx";

type Computed = Extract<ReferenceLine, { how: unknown }>;
type Target = Exclude<ReferenceLine, Computed>;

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
        title={typeof line.value === "number" ? String(line.value) : fromWords(line.value)}
        label="Value"
        className={MENU_BOX}
        onRename={async (typed) => {
          // Text that isn't a number puts the old value back.
          const value = typed === null ? undefined : parsed(typed);
          await (value === undefined ? Promise.resolve() : onChange({ ...line, value }));
        }}
      />
      <ColorDots
        label="Color"
        value={line.color ?? "neutral"}
        onPick={(color) => {
          void onChange({ ...line, color });
        }}
      />
    </div>
  );
}

interface ColorDotsProps {
  readonly label: string;
  readonly value: ThemeColor | undefined;
  readonly onPick: (color: ThemeColor) => void;
}

/** The theme's colors, one of them picked. */
export function ColorDots({ label, value, onPick }: ColorDotsProps): ReactNode {
  return (
    <div role="group" aria-label={label} className="flex h-8 shrink-0 items-center gap-1.5">
      {THEME_COLORS.map((color) => (
        <button
          key={color}
          type="button"
          title={color}
          aria-label={color}
          aria-pressed={value === color}
          className="size-5 rounded-full ring-offset-2 ring-offset-popover aria-pressed:ring-2 aria-pressed:ring-ring"
          style={{ background: themeColor(color) }}
          onClick={() => {
            onPick(color);
          }}
        />
      ))}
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
