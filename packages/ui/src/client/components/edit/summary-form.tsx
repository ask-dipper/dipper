import {
  dynamicSummary,
  LONGEST_TITLE,
  type AppOp,
  type DynamicSummary,
  type Input,
} from "@dipper/core/browser";
import { useRef, useState, type ReactNode } from "react";
import { Value } from "typebox/value";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { update, type SendOp } from "../../data/app-edit.ts";
import { Choice } from "../../inputs/fields.tsx";
import { InputControl } from "../../inputs/input-bar.tsx";
import { inputLabel } from "../../inputs/label.ts";
import { usePage } from "../../page.ts";
import { summaryOptions } from "./summary-options.ts";
import { SummaryRefresh } from "./summary-refresh.tsx";
import { MENU_BOX } from "./title-box.tsx";

interface Settings {
  readonly value: DynamicSummary;
  readonly change: (patch: Partial<DynamicSummary>) => void;
}

function Context({ value, change }: Settings): ReactNode {
  const cards = summaryOptions(usePage("app"));
  const context = value.context ?? "app";
  return (
    <div className="grid gap-2">
      Context
      <Choice
        label="Context"
        value={Array.isArray(context) ? "selected" : context}
        options={[
          { value: "app", label: "Entire app" },
          { value: "section", label: "This section" },
          { value: "selected", label: "Selected components", disabled: cards.length === 0 },
        ]}
        onChange={(next) => {
          change({ context: next === "app" || next === "section" ? next : [] });
        }}
      />
      {Array.isArray(context) ? (
        <div className="grid max-h-48 overflow-auto">
          {cards.map(({ id, title }) => (
            <label
              key={id}
              className="flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 text-[13px] wrap-anywhere hover:bg-hover"
            >
              <input
                type="checkbox"
                checked={context.includes(id)}
                onChange={(event) => {
                  change({
                    context: event.target.checked
                      ? [...context, id]
                      : context.filter((each) => each !== id),
                  });
                }}
              />
              {title}
            </label>
          ))}
        </div>
      ) : null}
      <label className="mt-1 flex items-center gap-2.5 text-[13px]">
        <input
          type="checkbox"
          checked={value.screenshots ?? false}
          onChange={(event) => {
            change({ screenshots: event.target.checked });
          }}
        />
        Include chart screenshots with data
      </label>
    </div>
  );
}

function Filter({
  name,
  input,
  value,
  change,
}: Settings & { name: string; input: Input }): ReactNode {
  const { inputs } = usePage();
  const label = inputLabel(name, input);
  const fixed = value.fixed ?? {};
  const follows = !Object.hasOwn(fixed, name);
  const set = (next: unknown): void => {
    change({ fixed: { ...fixed, [name]: next } });
  };
  return (
    <div className="grid min-w-0 gap-2">
      {label}
      <Choice
        label={`${label} for summary`}
        value={follows ? "follow" : "fixed"}
        options={[
          { value: "follow", label: "Follow app filter" },
          { value: "fixed", label: "Fixed value" },
        ]}
        onChange={(mode) => {
          if (mode === "fixed") {
            set(Object.hasOwn(inputs, name) ? inputs[name] : (input.default ?? null));
          } else {
            const { [name]: _removed, ...rest } = fixed;
            change({ fixed: rest });
          }
        }}
      />
      {follows ? null : (
        <div>
          <InputControl name={name} input={input} value={fixed[name]} onChange={set} />
        </div>
      )}
      <p className="text-xs text-fg-2">
        {follows
          ? "The summary changes with this app filter."
          : "The summary keeps this value when the app filter changes."}
      </p>
    </div>
  );
}

type Props = { readonly edit: SendOp; readonly close: () => void } & (
  { readonly component: DynamicSummary } | { readonly y: number }
);

function Instructions({ value, change }: Settings): ReactNode {
  return (
    <>
      <label className="grid gap-2">
        Prompt
        <textarea
          autoFocus
          rows={5}
          maxLength={4000}
          required
          placeholder="What should the summary explain?"
          className="w-full resize-y rounded-md border border-input bg-transparent px-3 py-2 leading-relaxed focus-visible:outline-ring"
          value={value.prompt}
          onChange={(event) => {
            change({ prompt: event.target.value });
          }}
        />
      </label>
      <label className="grid gap-2">
        Title
        <input
          className={MENU_BOX}
          value={value.title ?? ""}
          placeholder="Dynamic summary"
          maxLength={LONGEST_TITLE}
          onChange={(event) => {
            change({ title: event.target.value });
          }}
        />
      </label>
    </>
  );
}

function summaryOperation(
  props: Props,
  value: DynamicSummary,
  changes: Partial<DynamicSummary>,
): AppOp {
  const title = changes.title?.trim();
  if ("component" in props) {
    return update(props.component.id, {
      ...changes,
      ...(title === undefined ? {} : { title: title || null }),
    });
  }
  const { title: _title, ...rest } = value;
  const id = `dynamic_summary_${crypto.randomUUID().replaceAll("-", "")}`;
  const component = { ...rest, id, ...(title === undefined || title === "" ? {} : { title }) };
  const at = { x: 0, y: props.y, ...dynamicSummary.types.dynamic_summary.usual };
  return { op: "component.add", component, at };
}

/** Stage the settings together: a keystroke must never start a model call or an empty draft. */
export function SummaryForm(props: Props): ReactNode {
  const { app } = usePage();
  const [changes, set] = useState<Partial<DynamicSummary>>({});
  const [saving, setSaving] = useState(false);
  const form = useRef<HTMLFieldSetElement>(null);
  const original: DynamicSummary =
    "component" in props ? props.component : { id: "summary", type: "dynamic_summary", prompt: "" };
  const value = { ...original, ...changes };
  const settings: Settings = {
    value,
    change: (patch) => {
      set((before) => ({ ...before, ...patch }));
    },
  };
  const valid = Value.Check(dynamicSummary.schema, value) && !Value.Equal(value, original);
  const save = async (): Promise<void> => {
    setSaving(true);
    await props.edit(summaryOperation(props, value, changes), () => {
      // A late reply must not dismiss a different menu opened while the save was pending.
      if (form.current !== null) {
        props.close();
      }
    });
    setSaving(false);
  };
  return (
    <fieldset
      ref={form}
      disabled={saving}
      className="flex min-w-0 flex-col gap-4 text-sm [&_input[type=checkbox]]:size-4 [&_input]:shrink-0 [&_input]:accent-(--theme-accent)"
    >
      <Instructions {...settings} />
      <Context {...settings} />
      <SummaryRefresh
        value={value.refresh ?? { kind: "freshness" }}
        change={(refresh) => {
          settings.change({ refresh });
        }}
      />
      {Object.entries(app.inputs ?? {}).map(([name, input]) => (
        <Filter key={name} name={name} input={input} {...settings} />
      ))}
      <div className="sticky -bottom-4 -mx-4 -mb-4 flex justify-end gap-2 border-t bg-card px-4 py-3">
        <Button type="button" variant="ghost" onClick={props.close}>
          Cancel
        </Button>
        <Button type="button" disabled={!valid || saving} onClick={() => void save()}>
          Apply and refresh
        </Button>
      </div>
    </fieldset>
  );
}
