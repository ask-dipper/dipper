// Small form parts the input controls share: a Radix select and a shadcn input.
import { CheckIcon, ChevronDownIcon, type LucideIcon } from "lucide-react";
import { Select } from "radix-ui";
import { useState, type ComponentProps, type ReactElement, type ReactNode } from "react";
import { Input } from "../../vendor/shadcn/input.tsx";
import { cn } from "../../vendor/shadcn/utils.ts";

export const field =
  "mt-1 block w-full rounded-control border border-input bg-background px-3 py-2 text-sm font-normal text-foreground focus-visible:outline-ring";

/** A 32px filter pill and the focus ring for its whole target. */
export const PILL =
  "inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-control border bg-card px-2.5 text-[13px] font-medium text-foreground transition-[color,background-color,box-shadow] outline-none hover:bg-hover focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring has-focus-visible:border-ring has-focus-visible:ring-[3px] has-focus-visible:ring-ring";

/** The quiet inline name before a filter's value. */
export function PillName({ children }: { children: string }): ReactNode {
  return <span className="shrink-0 font-normal text-fg-3">{children}: </span>;
}

export interface ChoiceOption {
  readonly value: string;
  readonly label: string;
  readonly disabled?: boolean;
  readonly icon?: LucideIcon;
}

interface ChoiceProps {
  readonly label: string;
  readonly value: string;
  readonly options: readonly ChoiceOption[];
  readonly onChange: (value: string) => void;
}

interface SelectProps extends Omit<ChoiceProps, "options"> {
  readonly options: readonly (ChoiceOption | { label: string; options: readonly ChoiceOption[] })[];
  readonly id?: string;
  readonly disabled?: boolean;
  readonly className?: string;
  readonly placeholder?: string;
}

// Application choices can use the empty string. Radix reserves it for an unselected field.
const choiceKey = (value: string): string => `:${value}`;

function choiceLabel({ icon: Icon, label }: ChoiceOption): ReactNode {
  return Icon === undefined ? (
    label
  ) : (
    <span className="flex items-center gap-2">
      <Icon aria-hidden className="size-4" />
      {label}
    </span>
  );
}

function choiceItem(option: ChoiceOption): ReactElement {
  return (
    <Select.Item
      key={option.value}
      value={choiceKey(option.value)}
      disabled={option.disabled}
      className="flex cursor-pointer items-center justify-between gap-2 rounded-sm px-2 py-1.5 text-[13px] outline-none select-none focus:bg-hover data-disabled:cursor-default data-disabled:opacity-50"
    >
      <Select.ItemText>{choiceLabel(option)}</Select.ItemText>
      <Select.ItemIndicator>
        <CheckIcon aria-hidden="true" className="size-3.5" />
      </Select.ItemIndicator>
    </Select.Item>
  );
}

/** A styled form field, with the semantics and keys of a select. */
export function Choice(props: SelectProps): ReactNode {
  return <ChoiceField {...props} />;
}

/** The same select, with its name and value inline in the filter bar. */
export function PillChoice(props: ChoiceProps): ReactNode {
  return <ChoiceField {...props} pill placeholder={props.value} />;
}

function ChoiceField(props: SelectProps & { readonly pill?: boolean }): ReactNode {
  const {
    label,
    value,
    options,
    onChange,
    id,
    disabled,
    className,
    placeholder,
    pill = false,
  } = props;
  const shown = options
    .flatMap((option) => ("options" in option ? option.options : [option]))
    .find((option) => option.value === value);
  return (
    <Select.Root
      value={shown === undefined ? "" : choiceKey(value)}
      disabled={disabled}
      onValueChange={(next) => {
        onChange(next.slice(1));
      }}
    >
      <Select.Trigger
        id={id}
        aria-label={label}
        className={cn(
          PILL,
          "min-w-0 cursor-pointer text-left data-[state=open]:bg-hover disabled:cursor-default disabled:opacity-50",
          !pill && "justify-between py-1",
          className,
        )}
      >
        {pill ? <PillName>{label}</PillName> : null}
        <span className={pill ? "max-w-56 min-w-0 truncate" : "min-w-0 wrap-anywhere"}>
          <Select.Value placeholder={placeholder ?? label}>
            {shown === undefined ? undefined : choiceLabel(shown)}
          </Select.Value>
        </span>
        <Select.Icon asChild>
          <ChevronDownIcon aria-hidden="true" className="size-3.5 shrink-0 text-fg-3" />
        </Select.Icon>
      </Select.Trigger>
      <ChoicePopup label={label} options={options} />
    </Select.Root>
  );
}

function ChoicePopup({ label, options }: Pick<SelectProps, "label" | "options">): ReactNode {
  return (
    <Select.Portal>
      <Select.Content
        aria-label={label}
        position="popper"
        align="start"
        sideOffset={6}
        className="z-50 max-h-[min(20rem,var(--radix-select-content-available-height))] max-w-[min(24rem,calc(100vw-1rem))] min-w-(--radix-select-trigger-width) rounded-control border bg-popover text-foreground shadow-pop"
      >
        <Select.Viewport className="p-1">
          {options.map((option) =>
            "options" in option ? (
              <Select.Group key={option.label} className="border-t">
                <Select.Label className="px-2 py-1.5 text-xs font-medium text-fg-2">
                  {option.label}
                </Select.Label>
                {option.options.map(choiceItem)}
              </Select.Group>
            ) : (
              choiceItem(option)
            ),
          )}
        </Select.Viewport>
      </Select.Content>
    </Select.Portal>
  );
}

type CommitProps = Omit<ComponentProps<"input">, "value" | "onChange"> & {
  readonly value: string;
  readonly onCommit: (value: string) => void;
};

/**
 * A text, number, or date field that applies its value when it loses focus or on Enter, so typing
 * "12" doesn't rerun datasets for "1" first.
 */
export function CommitInput({ value, onCommit, className, ...props }: CommitProps): ReactNode {
  const [draft, setDraft] = useState<string>();
  const commit = (): void => {
    if (draft !== undefined && draft !== value) {
      onCommit(draft);
    }
    setDraft(undefined);
  };
  return (
    <Input
      {...props}
      className={`h-8 ${className ?? ""}`}
      value={draft ?? value}
      onChange={(event) => {
        setDraft(event.target.value);
      }}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          commit();
        }
      }}
    />
  );
}
