// One number format, picked by hand (concept/apps.md#hand-edits): $, #, or % (`style`), a number
// of decimals, and K/M/B (`compact`), with a sample written in it. Each click changes it at once.
import {
  decimalsOf,
  formatNumber,
  MOST_DECIMALS,
  styleOf,
  type Column,
  type NumberFormat,
} from "@dipper/core/browser";
import { MinusIcon, PlusIcon, RotateCcwIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Segmented, TOGGLE, type Choice } from "../segmented.tsx";

type Style = NonNullable<NumberFormat["style"]>;

const STYLES: readonly Choice<Style>[] = [
  { value: "currency", label: "$", hint: "Dollars" },
  { value: "number", label: "#", hint: "A plain number" },
  { value: "percent", label: "%", hint: "A percent, where 0.25 reads 25%" },
];

/** A change to a format: a part set to undefined goes back to the one it inherits. */
type Part = { readonly [K in keyof NumberFormat]?: NumberFormat[K] | undefined };

/** A format with one part changed, or undefined when nothing is left to set. */
function changed(format: NumberFormat, part: Part): NumberFormat | undefined {
  const { style, decimals, compact } = { ...format, ...part };
  const next: NumberFormat = {
    ...(style === undefined ? {} : { style }),
    ...(decimals === undefined ? {} : { decimals }),
    ...(compact === undefined ? {} : { compact }),
  };
  return Object.keys(next).length === 0 ? undefined : next;
}

interface FormatFieldProps {
  /** What the format is for, such as the measure's name. */
  readonly label: string;
  /** The words over the controls, when they aren't the label, as where a field's name is above. */
  readonly caption?: string | undefined;
  readonly column: Column | undefined;
  /** The field's own format, such as a measure's in `formats`, or a KPI's `format`. */
  readonly own: NumberFormat | undefined;
  /** The format the whole component sets, which the field's own lays its parts over. */
  readonly inherited?: NumberFormat | undefined;
  /** A value to show the format on, such as the KPI's own. */
  readonly sample: number;
  /** The field's new format, or undefined for the one it inherits. */
  readonly onChange: (format: NumberFormat | undefined) => void;
}

/** A part as the field sets it: undefined when it is the one the field would inherit anyway. */
const unless = <T,>(picked: T, inherited: T): T | undefined =>
  picked === inherited ? undefined : picked;

export function FormatField(props: FormatFieldProps): ReactNode {
  const { label, caption = label, column, own, inherited, sample, onChange } = props;
  const format: NumberFormat = { ...inherited, ...own };
  const set = (part: Part): void => {
    onChange(changed(own ?? {}, part));
  };
  const compact = format.compact === true;
  return (
    <div role="group" aria-label={`Format for ${label}`} className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2 text-caption text-fg-2">
        <span>{caption}</span>
        <span className="font-medium text-foreground tabular-nums">
          {formatNumber(sample, column?.format, format)}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Segmented
          choices={STYLES}
          value={format.style ?? styleOf(column?.format)}
          onChange={(style) => {
            set({ style: unless(style, inherited?.style ?? styleOf(column?.format)) });
          }}
        />
        <Decimals
          set={format.decimals}
          shown={decimalsOf(column?.format, format, sample)}
          onChange={(decimals) => {
            set({ decimals: unless(decimals, inherited?.decimals) });
          }}
        />
        <Compact
          on={compact}
          onClick={() => {
            set({ compact: unless(!compact, inherited?.compact === true) });
          }}
        />
        {own === undefined ? null : (
          <Button
            variant="ghost"
            size="icon-xs"
            title={inherited === undefined ? "The model’s format" : "The card’s format"}
            aria-label={
              inherited === undefined ? "Use the model’s format" : "Use the card’s format"
            }
            onClick={() => {
              onChange(undefined);
            }}
          >
            <RotateCcwIcon />
          </Button>
        )}
      </div>
    </div>
  );
}

/** K/M/B, which shortens thousands, millions, and billions. */
function Compact({ on, onClick }: { on: boolean; onClick: () => void }): ReactNode {
  return (
    <div className="inline-flex rounded-md border border-input p-0.5">
      <button
        type="button"
        title="Shorten thousands, millions, and billions to K, M, and B"
        aria-label="Shorten to K, M, and B"
        aria-pressed={on}
        className={TOGGLE}
        onClick={onClick}
      >
        K/M/B
      </button>
    </div>
  );
}

interface DecimalsProps {
  /** The decimals the format sets, or undefined when its style picks them. */
  readonly set: number | undefined;
  /** The most decimals it writes, its own or its style's: a step starts from these. */
  readonly shown: number;
  readonly onChange: (decimals: number) => void;
}

/** Fewer or more digits after the point. Unset, the format's style picks them. */
function Decimals({ set, shown, onChange }: DecimalsProps): ReactNode {
  return (
    <div className="inline-flex h-8 items-center rounded-md border border-input">
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label="Fewer decimals"
        disabled={shown === 0}
        onClick={() => {
          onChange(Math.max(shown - 1, 0));
        }}
      >
        <MinusIcon />
      </Button>
      <span aria-label="Decimals" className="w-12 text-center text-caption tabular-nums">
        {set === undefined ? "auto" : `0${set === 0 ? "" : "."}${"0".repeat(set)}`}
      </span>
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label="More decimals"
        disabled={shown === MOST_DECIMALS}
        onClick={() => {
          onChange(Math.min(shown + 1, MOST_DECIMALS));
        }}
      >
        <PlusIcon />
      </Button>
    </div>
  );
}
