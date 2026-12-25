import { FilterChoice, segmentOptions, todayIn, type Input } from "@dipper/core/browser";
import { Value } from "typebox/value";
import { useState, type ReactNode } from "react";
import { Checkbox } from "../../vendor/shadcn/checkbox.tsx";
import { SearchIcon } from "lucide-react";
import { usePage } from "../page.ts";
import { DateRule } from "./date-range-control.tsx";
import { segmentTitle } from "./multiple-choice.tsx";
import {
  choiceText,
  usesChoices,
  noArgs,
  summary,
  type Settings,
  type Form,
} from "./filter-state.ts";

const field =
  "h-8 w-full min-w-0 rounded-control border bg-card px-2.5 text-label text-foreground placeholder:text-fg-3 outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring";
interface Props {
  input: Input;
  label: string;
  current: Form;
  multiple: boolean;
  options: string[];
  change: (next: Form) => void;
}
export function Values(props: Props): ReactNode {
  const { input, current, change, label } = props;
  const { timezone, weekStart } = usePage();
  if (input.type === "date_range") {
    return (
      <DateRule
        form={current.date}
        weekStart={weekStart}
        today={todayIn(timezone, new Date())}
        onChange={(date) => {
          change({ ...current, date });
        }}
      />
    );
  }
  if (noArgs(current.op)) {
    return null;
  }
  if (input.type === "select" && usesChoices(current.op)) {
    return <Options {...props} />;
  }
  return (
    <div className="flex min-w-0 gap-2">
      {(current.op === "between" ? [0, 1] : [0]).map((i) => (
        <input
          className={field}
          key={i}
          type={input.type === "number" ? "number" : "text"}
          aria-label={i ? "Upper bound" : label}
          placeholder={i ? "Upper bound" : "Value"}
          value={current.values[i] ?? ""}
          onChange={(event) => {
            const values =
              current.op === "between"
                ? [current.values[0] ?? "", current.values[1] ?? ""]
                : [...current.values];
            values[i] = event.currentTarget.value;
            change({ ...current, values });
          }}
        />
      ))}
    </div>
  );
}
function Options({ current, change, input, multiple, options }: Props) {
  const [search, find] = useState("");
  const segments = Boolean(segmentOptions(input));
  const title = (name: string) => (segments ? segmentTitle(name) : choiceText(name));
  const rows = [...new Set([...current.values, ...options])].filter((v) =>
    title(v).toLowerCase().includes(search.toLowerCase()),
  );
  function toggle(v: string) {
    const chosen = current.values;
    const values = chosen.includes(v)
      ? chosen.filter((each) => each !== v)
      : multiple
        ? [...chosen, v]
        : [v];
    change({ ...current, values });
  }
  return (
    <div className="space-y-2">
      {segments ? (
        <p className="text-caption text-fg-3">All selected segments must match.</p>
      ) : null}
      <div className="relative">
        <SearchIcon
          aria-hidden="true"
          className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-fg-3"
        />
        <input
          className={`${field} pl-8`}
          type="search"
          placeholder="Search values"
          aria-label="Search values"
          value={search}
          onChange={(e) => {
            find(e.currentTarget.value);
          }}
        />
      </div>
      <div className="max-h-40 overflow-y-auto">
        {rows.map((v) => (
          <label
            key={v}
            className="flex min-h-8 cursor-pointer items-center gap-2.5 rounded-chip px-2 py-1 wrap-anywhere hover:bg-hover has-checked:bg-selected"
          >
            <input
              className="size-4 shrink-0 cursor-pointer accent-primary focus-visible:ring-[3px] focus-visible:ring-ring dark:scheme-dark"
              type={multiple ? "checkbox" : "radio"}
              checked={current.values.includes(v)}
              onChange={() => {
                toggle(v);
              }}
            />
            {title(v)}
          </label>
        ))}
        {!rows.length ? <p className="text-fg-3">No matching values</p> : null}
      </div>
    </div>
  );
}
interface GearProps {
  input: Input;
  current: Form;
  next: Settings;
  value: unknown;
  patch: (change: Partial<Settings>) => void;
}
function SharedDefault({ input, next, value, patch }: Omit<GearProps, "current">) {
  return (
    <section className="space-y-1 border-y py-3">
      <p className="text-caption text-fg-3">Default for everyone</p>
      <p className="font-medium wrap-anywhere">{summary(input, next.start)}</p>
      <button
        className="min-h-6 cursor-pointer text-caption font-medium text-fg-2 underline underline-offset-4 hover:text-foreground disabled:cursor-default disabled:opacity-50"
        disabled={value === undefined}
        onClick={() => {
          patch({ start: value });
        }}
      >
        Use current selection
      </button>
    </section>
  );
}
function many(value: unknown) {
  return Value.Check(FilterChoice, value)
    ? value.args.length > 1
    : Array.isArray(value) && value.length > 1;
}
function converted(value: unknown, multiple: boolean) {
  if (typeof value === "string" && multiple) {
    return [value];
  }
  if (Array.isArray(value) && !multiple) {
    return typeof value[0] === "string" ? value[0] : null;
  }
  return value;
}
export function Gear({ input, current, next, value, patch }: GearProps): ReactNode {
  const blocked = many(current.values) || many(next.start);
  return (
    <div className="space-y-3">
      <label className="flex flex-col gap-1.5 text-fg-2">
        Filter name
        <input
          className={field}
          value={next.label}
          placeholder="Use original name"
          onChange={(e) => {
            patch({ label: e.currentTarget.value });
          }}
        />
      </label>
      <SharedDefault input={input} next={next} value={value} patch={patch} />
      {input.type === "select" && !segmentOptions(input) ? (
        <label className="flex min-h-6 cursor-pointer items-center gap-2 has-disabled:cursor-default has-disabled:text-fg-3">
          <Checkbox
            className="border-fg-3"
            disabled={blocked}
            checked={next.multiple}
            onCheckedChange={(checked) => {
              const multiple = checked === true;
              patch({ multiple, start: converted(next.start, multiple) });
            }}
          />
          Allow multiple values
        </label>
      ) : null}
      {blocked && input.type === "select" && !segmentOptions(input) ? (
        <p className="text-caption text-fg-3">
          Choose at most one current and default value before switching to single choice.
        </p>
      ) : null}
      <label className="flex min-h-6 cursor-pointer items-center gap-2">
        <Checkbox
          className="border-fg-3"
          checked={next.required}
          onCheckedChange={(checked) => {
            patch({ required: checked === true });
          }}
        />
        Require a selection
      </label>
      <label className="flex min-h-6 cursor-pointer items-center gap-2">
        <Checkbox
          className="border-fg-3"
          checked={next.locked}
          onCheckedChange={(checked) => {
            patch({ locked: checked === true });
          }}
        />
        Lock filter for viewers
      </label>
    </div>
  );
}
