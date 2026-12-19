// The app's input controls, above its layout. Each change goes into the URL, and the datasets
// that read the input run again.
import { DateRangeValue, FilterChoice, type App, type Input } from "@dipper/core/browser";
import { useCallback, type ReactNode } from "react";
import { Value } from "typebox/value";
import { useLoad } from "../data/load.ts";
import { inputId, useReportDrawn } from "../data/ready.tsx";
import { useSearch } from "../navigation/location.tsx";
import { usePage } from "../page.ts";
import { DateRangeControl } from "./date-range-control.tsx";
import { CommitInput, PILL, PillChoice, PillName } from "./fields.tsx";
import { useCoverage } from "./coverage.tsx";
import { summary } from "./filter-state.ts";
import { FilterControl } from "./filter-control.tsx";
import { MappingBar } from "./card-mapping.tsx";
import { MultipleChoice } from "./multiple-choice.tsx";
import { inputLabel } from "./label.ts";

interface InputBarProps {
  readonly app: App;
  readonly onChange: (name: string, value: unknown) => void;
}

export function StaleChoice(): ReactNode {
  return (
    <span role="status" className="text-xs text-fg-3">
      An older filter choice no longer applies. Using the saved default.
    </span>
  );
}

export function InputBar({ app, onChange }: InputBarProps): ReactNode {
  const { inputs } = usePage();
  const coverage = useCoverage();
  const search = new URLSearchParams(useSearch());
  const entries = Object.entries(app.inputs ?? {});
  if (coverage) {
    return (
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {entries.some(([name]) => search.has(name) && !Object.hasOwn(inputs, name)) ? (
          <StaleChoice />
        ) : null}
        {coverage.mapping ? <MappingBar mapping={coverage.mapping} /> : null}
        {entries.map(([name, input]) => (
          <FilterControl
            key={name}
            input={input}
            name={name}
            value={
              Object.hasOwn(inputs, name) ? inputs[name] : (input.rule ?? input.default ?? null)
            }
            onChange={onChange}
          />
        ))}
      </div>
    );
  }
  return <HubInputs app={app} onChange={onChange} />;
}
function HubInputs({ app, onChange }: InputBarProps) {
  const { inputs } = usePage();
  const entries = Object.entries(app.inputs ?? {});
  if (entries.length === 0) {
    return null;
  }
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      {entries.map(([name, input]) => {
        const value = Object.hasOwn(inputs, name) ? inputs[name] : (input.rule ?? input.default);
        if (input.locked === true) {
          return <ReadOnlyInput key={name} name={name} input={input} value={value} />;
        }
        if (
          input.required === true ||
          input.rule ||
          value === "" ||
          Value.Check(FilterChoice, value)
        ) {
          return (
            <FilterControl key={name} input={input} name={name} value={value} onChange={onChange} />
          );
        }
        return (
          <div key={name} className="flex min-w-0 max-w-full items-center">
            <InputControl
              name={name}
              input={input}
              value={value ?? null}
              onChange={(next) => {
                onChange(name, next);
              }}
            />
          </div>
        );
      })}
    </div>
  );
}

interface ControlProps {
  readonly name: string;
  readonly input: Input;
  readonly value: unknown;
  readonly onChange: (value: unknown) => void;
}

function ReadOnlyInput({ name, input, value }: Omit<ControlProps, "onChange">) {
  useReportDrawn(inputId(name), true);
  return (
    <span className={PILL}>
      <PillName>{inputLabel(name, input)}</PillName>
      {summary(input, value)}
    </span>
  );
}

export function InputControl({ name, input, value, onChange }: ControlProps): ReactNode {
  const { weekStart, timezone } = usePage();
  const label = inputLabel(name, input);
  switch (input.type) {
    case "date_range":
      return (
        <DateRangeControl
          label={label}
          value={asDateRange(value)}
          weekStart={weekStart}
          timezone={timezone}
          onChange={onChange}
        />
      );
    case "select":
      return <SelectControl name={name} input={input} value={value} onChange={onChange} />;
    case "number":
      return (
        <label className={`${PILL} cursor-text`}>
          <PillName>{label}</PillName>
          <CommitInput
            type="number"
            aria-label={label}
            className="h-6 w-16 rounded-none border-0 bg-transparent p-0 text-[13px] tabular-nums shadow-none focus-visible:ring-0 md:text-[13px] dark:bg-transparent"
            value={typeof value === "number" ? String(value) : ""}
            onCommit={(text) => {
              const number = Number(text);
              onChange(text === "" || !Number.isFinite(number) ? null : number);
            }}
          />
        </label>
      );
  }
}

/** A value from the URL that isn't a valid date range shows as all dates. */
function asDateRange(value: unknown): DateRangeValue | null {
  return Value.Check(DateRangeValue, value) ? value : null;
}

const ANY = "";

type SelectProps = Omit<ControlProps, "input"> & {
  readonly input: Extract<Input, { type: "select" }>;
};

function SelectControl({ name, input, value, onChange }: SelectProps) {
  const { app, api } = usePage();
  const listed = input.options;
  const options = useCallback(
    async () => (Array.isArray(listed) ? listed : (await api.options(app.id, name)).options),
    [api, app.id, name, listed],
  );
  const load = useLoad(options);
  useReportDrawn(inputId(name), load.state !== "loading");
  const label = inputLabel(name, input);
  const list = load.state === "loaded" ? load.value : [];
  if (input.multiple === true) {
    return (
      <MultipleChoice
        label={label}
        value={value}
        segments={input.segments === true}
        options={list}
        loading={load.state === "loading"}
        onChange={onChange}
      />
    );
  }
  const current = typeof value === "string" ? value : ANY;
  // Keep the current value listed while options load, or if Cube no longer has it.
  const values = list.includes(current) || current === ANY ? list : [current, ...list];
  return (
    <PillChoice
      label={label}
      value={current}
      options={[
        { value: ANY, label: load.state === "loading" ? "Loading…" : "All" },
        ...values.map((v) => ({ value: v, label: v })),
      ]}
      onChange={(next) => {
        onChange(next === ANY ? null : next);
      }}
    />
  );
}
