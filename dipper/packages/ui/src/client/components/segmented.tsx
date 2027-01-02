// A small row of mutually exclusive controls.
import { RadioGroup } from "radix-ui";
import type { ReactNode } from "react";
import { cn } from "../../vendor/shadcn/utils.ts";

export const TOGGLE =
  "h-7 min-w-8 rounded-chip px-2 text-body font-medium text-fg-2 hover:text-foreground aria-pressed:bg-selected aria-pressed:text-foreground";

export interface Choice<T extends string> {
  readonly value: T;
  readonly label: string;
  /** What the choice means, shown on hover. It names a choice whose label is only a symbol. */
  readonly hint?: string;
  /** Why it can't be picked. It stays in the tab order, so the reason can be read. */
  readonly off?: string | undefined;
}

interface SegmentedProps<T extends string> {
  readonly choices: readonly Choice<T>[];
  readonly value: T;
  readonly onChange: (value: T) => void;
  readonly label?: string;
  readonly look?: "edit" | "view" | "range";
}

/** A label with letters names its own button, so a person can say or search for what they see. */
const SAYS_WORDS = /\p{L}/u;

const GROUP = {
  edit: "inline-flex rounded-md border border-input p-0.5",
  view: "flex gap-0.5 rounded-control bg-sunken p-0.5",
  range: "inline-flex max-w-full shrink-0 flex-wrap gap-0.5 rounded-md bg-sunken p-0.5",
};

const VIEW_BUTTON = "flex h-7 items-center rounded-chip px-3 text-caption font-medium";
const RANGE_BUTTON =
  "h-[26px] rounded-chip px-2.5 text-caption font-medium whitespace-nowrap transition-colors";
const UNSELECTED = "text-fg-2 hover:text-foreground";
const OFF = "cursor-not-allowed opacity-45 hover:text-fg-2";

const viewLook = (selected: boolean): string =>
  selected ? "bg-card text-foreground shadow-card dark:bg-hover" : UNSELECTED;

function Ranges<T extends string>({
  choices,
  value,
  onChange,
  label,
}: SegmentedProps<T>): ReactNode {
  return (
    <RadioGroup.Root
      aria-label={label}
      className={GROUP.range}
      value={value}
      onValueChange={(next) => {
        const picked = choices.find((choice) => choice.value === next);
        if (picked !== undefined && picked.off === undefined) {
          onChange(picked.value);
        }
      }}
    >
      {choices.map((choice) => (
        <RadioGroup.Item
          key={choice.value}
          value={choice.value}
          title={choice.off}
          aria-disabled={choice.off === undefined ? undefined : true}
          className={cn(
            RANGE_BUTTON,
            value === choice.value ? "bg-card text-foreground dark:bg-hover" : UNSELECTED,
            choice.off === undefined ? "" : OFF,
          )}
        >
          {choice.label}
        </RadioGroup.Item>
      ))}
    </RadioGroup.Root>
  );
}

export function Segmented<T extends string>(props: SegmentedProps<T>): ReactNode {
  const { choices, value, onChange, label, look = "edit" } = props;
  if (look === "range") {
    return <Ranges {...props} />;
  }
  return (
    <div
      role={label === undefined ? undefined : "group"}
      aria-label={label}
      className={GROUP[look]}
    >
      {choices.map((choice) => (
        <button
          key={choice.value}
          type="button"
          title={choice.off ?? choice.hint}
          aria-label={SAYS_WORDS.test(choice.label) ? undefined : choice.hint}
          aria-pressed={choice.value === value}
          aria-disabled={choice.off === undefined ? undefined : true}
          className={cn(
            look === "edit" ? TOGGLE : VIEW_BUTTON,
            look === "edit" ? "" : viewLook(choice.value === value),
            choice.off === undefined ? "" : OFF,
          )}
          onClick={() => {
            if (choice.off === undefined) {
              onChange(choice.value);
            }
          }}
        >
          {choice.label}
        </button>
      ))}
    </div>
  );
}
