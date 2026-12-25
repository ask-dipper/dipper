// A custom component's settings in its card's Edit menu: one control for each option its code
// declares in options.json (concept/custom-components.md#taking-part-in-the-app). Each change is
// the component.update op the agent sends.
import {
  optionProblem,
  type ComponentOption,
  type CustomComponent,
  type DatasetResult,
  type OptionValue,
} from "@dipper/core/browser";
import { useCallback, useId, useState, type ReactNode } from "react";
import { MENU_BOX } from "./title-box.tsx";
import { useKeptBox } from "./typed.ts";
import { update, type SendOp } from "../../data/app-edit.ts";
import { useLoad } from "../../data/load.ts";
import { Choice } from "../../inputs/fields.tsx";
import { usePage } from "../../page.ts";
import { Problem } from "../../states/problem.tsx";
import { useKept } from "../../data/use-kept.ts";

interface SettingsProps {
  readonly component: CustomComponent;
  readonly result: DatasetResult | undefined;
  readonly edit: SendOp;
}

/**
 * The card's options with one set, or put back to its default, without those the code no longer
 * declares. Null once none are left.
 */
function withOption(
  options: CustomComponent["options"],
  declared: readonly string[],
  name: string,
  value: OptionValue | undefined,
): Record<string, OptionValue> | null {
  const rest = Object.fromEntries(
    Object.entries(options ?? {}).filter(([key]) => key !== name && declared.includes(key)),
  );
  const next = value === undefined ? rest : { ...rest, [name]: value };
  return Object.keys(next).length === 0 ? null : next;
}

export function ComponentSettings({ component, result, edit }: SettingsProps): ReactNode {
  const { app, api } = usePage();
  const { bundleComponent } = api;
  const { id, options } = component;
  const read = useCallback(
    async () => (bundleComponent === undefined ? undefined : bundleComponent(app.id, id)),
    [bundleComponent, app.id, id],
  );
  const load = useKept(useLoad(read));
  const declared = load.state === "loaded" ? Object.entries(load.value?.options ?? {}) : [];
  if (declared.length === 0) {
    return null;
  }
  const names = declared.map(([name]) => name);
  return (
    <section
      aria-label="Settings"
      className="flex flex-col gap-3 border-t border-line-faint pt-3 text-body"
    >
      <h3 className="text-caption font-semibold tracking-wide text-fg-2 uppercase">Settings</h3>
      {declared.map(([name, option]) => (
        <Setting
          key={name}
          option={option}
          value={options?.[name]}
          result={result}
          onSet={async (value) =>
            edit(update(id, { options: withOption(options, names, name, value) }))
          }
        />
      ))}
    </section>
  );
}

interface SettingProps {
  readonly option: ComponentOption;
  /** What the card sets, or undefined for the default. */
  readonly value: OptionValue | undefined;
  readonly result: DatasetResult | undefined;
  /** Sets the option, or puts back its default. */
  readonly onSet: (value: OptionValue | undefined) => Promise<void>;
}

function Setting(props: SettingProps): ReactNode {
  const { title, help, type } = props.option;
  const control = useId();
  const row =
    type === "on_off"
      ? "flex items-center gap-2"
      : "grid grid-cols-[7rem_minmax(0,1fr)] items-center gap-x-2";
  return (
    <div className="flex flex-col gap-1">
      <div className={row}>
        {type === "on_off" ? <Control {...props} id={control} /> : null}
        <label htmlFor={control} className="min-w-0 break-words">
          {title}
        </label>
        {type === "on_off" ? null : <Control {...props} id={control} />}
      </div>
      {help === undefined ? null : <p className="text-caption text-fg-3">{help}</p>}
    </div>
  );
}

function choicesOf(
  option: Extract<ComponentOption, { type: "choice" | "field" }>,
  result: DatasetResult | undefined,
): { value: string; label: string }[] {
  if (option.type === "choice") {
    return option.choices.map((choice) => ({ value: choice, label: choice }));
  }
  const columns = (result?.columns ?? []).map(({ name, title }) => ({ value: name, label: title }));
  return [{ value: "", label: option.default === undefined ? "None" : "Default" }, ...columns];
}

type ControlProps = SettingProps & { readonly id: string };

function Control({ option, value, result, onSet, id }: ControlProps): ReactNode {
  const now = value ?? option.default;
  switch (option.type) {
    case "on_off":
      return (
        <input
          id={id}
          type="checkbox"
          checked={now === true}
          onChange={(event) => void onSet(event.target.checked)}
        />
      );
    case "choice":
    case "field":
      return (
        <Choice
          id={id}
          label={option.title}
          value={typeof now === "string" ? now : ""}
          options={choicesOf(option, result)}
          onChange={(next) => void onSet(next === "" ? undefined : next)}
        />
      );
    case "text":
    case "number":
      return <Typed option={option} value={value} onSet={onSet} id={id} />;
  }
}

/** A number whose commas group its thousands, such as 1,250,000. In 1,5 a comma means something else. */
const GROUPED = /^-?\d{1,3}(?:,\d{3})+(?:\.\d+)?$/u;

function typedNumber(text: string): number {
  return Number(GROUPED.test(text) ? text.replaceAll(",", "") : text);
}

/** The value typed for the option, undefined for its default, or why it can't be set. */
function typedValue(
  option: ComponentOption,
  text: string,
): { readonly value: OptionValue | undefined } | { readonly problem: string } {
  const trimmed = text.trim();
  if (trimmed === "") {
    return { value: undefined };
  }
  const value = option.type === "number" ? typedNumber(trimmed) : trimmed;
  const problem = Number.isNaN(value) ? "needs a number" : optionProblem(option, value);
  return problem === undefined ? { value } : { problem };
}

/**
 * A box for text or a number. Emptied, it takes the default again, which it shows in gray. Text it
 * can't take stays with the reason, which shows while typing: were it to appear on leaving the box,
 * it would move the control below out from under the press that left it.
 */
function Typed({ option, value, onSet, id }: Omit<ControlProps, "result">): ReactNode {
  const [refused, setRefused] = useState<string>();
  const box = useKeptBox({
    text: refused ?? (value === undefined ? "" : String(value)),
    keep: (text): Promise<void> | undefined => {
      const next = typedValue(option, text);
      if ("problem" in next) {
        setRefused(text);
        return undefined;
      }
      setRefused(undefined);
      return next.value === value ? undefined : onSet(next.value);
    },
  });
  const shown = typedValue(option, box.value);
  const problem = "problem" in shown ? shown.problem : undefined;
  return (
    <div className="min-w-0">
      <input
        {...box}
        id={id}
        className={MENU_BOX}
        inputMode={option.type === "number" ? "decimal" : undefined}
        maxLength={500}
        placeholder={option.default === undefined ? undefined : String(option.default)}
        aria-invalid={problem !== undefined}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            setRefused(undefined);
          }
          box.onKeyDown(event);
        }}
      />
      <Problem
        className="pt-1"
        text={problem === undefined ? undefined : `${option.title} ${problem}.`}
      />
    </div>
  );
}
