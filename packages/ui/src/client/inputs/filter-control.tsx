import { missingSelection, operatorProtected, savedOperators } from "@dipper/core/browser";
import type { Input, FilterPicker, AppOp } from "@dipper/core/browser";
import {
  ArrowLeftIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  LayoutGridIcon,
  LockIcon,
  SettingsIcon,
} from "lucide-react";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../../vendor/shadcn/popover.tsx";
import { useEdit } from "../data/app-edit.ts";
import { useLoad } from "../data/load.ts";
import { inputId, useReportDrawn } from "../data/ready.tsx";
import { usePage } from "../page.ts";
import { inputLabel } from "./label.ts";
import { PILL, PillName } from "./fields.tsx";
import { sourcesFor, useCoverage, type Target } from "./coverage.tsx";
import { countOf } from "./card-mapping.tsx";
import { Gear, Values } from "./filter-fields.tsx";
import {
  settings,
  usesChoices,
  form,
  summary,
  changes,
  operatorOptions,
  operatorValues,
  result,
  type Form,
} from "./filter-state.ts";

interface Props {
  name: string;
  input: Input;
  value: unknown;
  onChange: (name: string, value: unknown) => void;
}
export function FilterControl(props: Props): ReactNode {
  const { name, input, value } = props;
  const { app, api } = usePage();
  const coverage = useCoverage();
  const [open, setOpen] = useState(false);
  const editing = useEdit() !== undefined;
  const label = inputLabel(name, input);
  const load = useLoad(
    useCallback(async () => {
      if (input.type !== "select") {
        return [];
      }
      return Array.isArray(input.options)
        ? input.options
        : (await api.options(app.id, name)).options;
    }, [api, app.id, name, input]),
  );
  useReportDrawn(inputId(name), load.state !== "loading");
  const text = summary(input, value);
  const hidden = Boolean(coverage?.mapping);
  return (
    <Popover open={open && !hidden} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          className={hidden ? "hidden" : `${PILL} cursor-pointer data-[state=open]:bg-hover`}
          type="button"
          aria-label={`${label}, ${text}`}
        >
          <PillName>{label}</PillName>
          <span className="truncate">{text}</span>
          {input.locked === true ? (
            <LockIcon className="size-3" />
          ) : (
            <ChevronDownIcon className="size-3.5 shrink-0 text-fg-3" />
          )}
        </button>
      </PopoverTrigger>
      {open ? (
        <Panel
          key={editing ? "edit" : "view"}
          {...props}
          label={label}
          close={() => {
            setOpen(false);
          }}
          options={load.state === "loaded" ? load.value : []}
          error={load.state === "failed" ? load.message : undefined}
        />
      ) : null}
    </Popover>
  );
}
interface PanelProps extends Props {
  label: string;
  options: string[];
  close: () => void;
  error: string | undefined;
}
function localTargets(coverage: ReturnType<typeof useCoverage>, name: string) {
  const fallback =
    coverage?.cards.flatMap((card) =>
      sourcesFor(card, name).map((source) => ({
        card: card.id,
        input: name,
        source: source.name,
        field: null,
        connected: source.inputs.includes(name),
        fields: [],
      })),
    ) ?? [];
  return fallback;
}
function useTargets(name: string, editable: boolean) {
  const { api, app } = usePage();
  const coverage = useCoverage();
  const [staged, stage] = useState<Target[]>();
  const load = useLoad(
    useCallback(
      async (): Promise<FilterPicker | undefined> => (editable ? api.filters?.(app.id) : undefined),
      [api, app.id, editable],
    ),
  );
  const fallback = localTargets(coverage, name);
  const initial =
    load.state === "loaded" && load.value
      ? load.value.targets.filter((t) => t.input === name)
      : fallback;
  const targets = staged ?? initial;
  const setMapping = coverage?.map;
  const map = useCallback(
    function show(rows: Target[]) {
      setMapping?.({
        name,
        targets: rows,
        editable,
        change: show,
        finish: (save) => {
          if (save && editable) {
            stage(rows);
          }
          setMapping(undefined);
        },
      });
    },
    [setMapping, editable, name],
  );
  // Edit can be toggled from the page header while the filter popover is hidden.
  // Switch the open inspection to the new mode using its own field permissions.
  const active = coverage?.mapping;
  useEffect(() => {
    if (active?.name !== name || active.editable === editable) {
      return;
    }
    if (!editable || (load.state === "loaded" && load.value)) {
      map(initial);
    } else if (load.state !== "loading") {
      active.finish(false);
    }
  }, [active, name, editable, load, map, initial]);
  const connections = targets.flatMap(({ card, source, field }, i) =>
    initial[i]?.field === field ? [] : [{ card, source, field }],
  );
  return {
    connections,
    targets,
    choose: () => {
      map(targets);
    },
    count: coverage?.cards.length,
    ready: !editable || (load.state === "loaded" && Boolean(load.value)),
    problem: load.state === "failed" ? load.message : undefined,
  };
}
function Operator({
  name,
  input,
  current,
  change,
}: {
  name: string;
  input: Input;
  current: Form;
  change: (next: Form) => void;
}) {
  const { app } = usePage();
  const blocked = operatorProtected(app, name);
  const list = blocked ? [] : operatorOptions(input, savedOperators(app, name));
  if (!list.length) {
    return null;
  }
  const many = input.type === "select" && current.values.length > 1;
  return (
    <div className="relative min-w-0">
      <select
        aria-label="Filter operator"
        className="h-7 max-w-full cursor-pointer appearance-none rounded-chip bg-hover pr-7 pl-2.5 text-[13px] font-medium outline-none [field-sizing:content] focus-visible:ring-[3px] focus-visible:ring-ring"
        value={current.op === "saved" ? list[0]?.op : current.op}
        onChange={(event) => {
          const op = list.find((item) => item.op === event.currentTarget.value)?.op;
          if (op) {
            change({
              ...current,
              op,
              values: operatorValues(input, op, current),
            });
          }
        }}
      >
        {list.map(({ op, label }) => (
          <option key={op} value={op} disabled={many && !usesChoices(op)}>
            {label}
          </option>
        ))}
      </select>
      <ChevronDownIcon
        aria-hidden="true"
        className="pointer-events-none absolute right-2 top-1/2 size-3.5 -translate-y-1/2 text-fg-3"
      />
    </div>
  );
}
function usePanel({ input, name, value, onChange, close }: PanelProps) {
  const edit = useEdit();
  const [gear, toggle] = useState(false);
  const [current, set] = useState(() => form(value));
  const [next, update] = useState(() => settings(input));
  const [touched, touch] = useState(false);
  const [reset, resetting] = useState(false);
  const mapping = useTargets(name, Boolean(edit));
  const selection = result(input, current, next.multiple);
  const locked = !edit && next.locked;
  const missing = next.required && missingSelection(next.start);
  const invalid =
    selection === undefined || missing || (next.required && missingSelection(selection));
  function change(updated: Form) {
    set(updated);
    touch(true);
    resetting(false);
  }
  return {
    name,
    edit,
    gear,
    toggle,
    current,
    next,
    update,
    mapping,
    selection,
    locked,
    missing,
    invalid,
    change,
    reset: () => {
      set(form(next.start));
      resetting(true);
    },
    apply: () => {
      const fields = changes(input, next);
      const op: AppOp = {
        op: "input.configure",
        name,
        connections: mapping.connections,
        ...(Object.keys(fields).length ? { set: fields } : {}),
      };
      if (edit && (op.set || op.connections.length)) {
        void edit(op);
      }
      if (reset || next.locked || next.multiple !== settings(input).multiple) {
        onChange(name, undefined);
      } else if (touched) {
        onChange(name, selection);
      }
      close();
    },
  };
}
type State = ReturnType<typeof usePanel>;
function Header({ state, input, label }: { state: State; input: Input; label: string }) {
  const { gear, toggle, next, locked, current, change, edit } = state;
  return (
    <header className="flex min-h-6 items-center gap-2">
      <h2 className="min-w-0 truncate text-sm font-semibold" title={next.label || label}>
        {next.label || label}
      </h2>
      {!gear && !locked ? (
        <Operator name={state.name} input={input} current={current} change={change} />
      ) : null}
      {edit ? (
        <Button
          aria-label="Filter settings"
          className={`-my-1 text-fg-2 ${gear ? "order-first -ml-2" : "-mr-2 ml-auto"}`}
          size="icon-sm"
          variant="ghost"
          onClick={() => {
            toggle(!gear);
          }}
        >
          {gear ? <ArrowLeftIcon /> : <SettingsIcon />}
        </Button>
      ) : null}
    </header>
  );
}
function Body({ state, props }: { state: State; props: PanelProps }) {
  const { input, value, label, options, error } = props;
  const { locked, current, next, change, mapping, edit } = state;
  const problem = error ?? mapping.problem;
  return (
    <>
      {locked ? (
        <p>Locked · {summary(input, value)}</p>
      ) : (
        <Values
          current={current}
          label={label}
          input={input}
          multiple={next.multiple}
          options={options}
          change={change}
        />
      )}
      {problem !== undefined ? <p role="alert">{problem}</p> : null}
      {mapping.count !== undefined ? (
        <button
          className="-mx-2 flex min-h-8 w-[calc(100%+1rem)] cursor-pointer flex-wrap items-center gap-2 rounded-chip px-2 py-1 text-left text-fg-2 outline-none hover:bg-hover hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring disabled:cursor-default disabled:opacity-50"
          disabled={!mapping.ready}
          onClick={mapping.choose}
        >
          <LayoutGridIcon aria-hidden="true" className="size-4 shrink-0 text-fg-3" />
          <span className="mr-auto">
            Applies to {countOf(mapping.targets)} of {mapping.count} cards
          </span>
          <span className="font-medium text-foreground">
            {edit ? "Choose cards" : "View cards"}
          </span>
          <ChevronRightIcon aria-hidden="true" className="size-3.5 shrink-0" />
        </button>
      ) : null}
    </>
  );
}
function Footer({ state, close }: { state: State; close: () => void }) {
  const { locked, gear, next, change, invalid, apply } = state;
  return (
    <footer className="flex shrink-0 flex-wrap items-center justify-between gap-1 border-t px-4 py-2.5">
      {!locked && !gear ? (
        <div className="-ml-1.5 flex items-center text-fg-2">
          <Button variant="ghost" size="sm" className="px-1.5 text-xs" onClick={state.reset}>
            Reset to default
          </Button>
          {!next.required ? (
            <Button
              variant="ghost"
              size="sm"
              className="px-1.5 text-xs"
              onClick={() => {
                change(form(null));
              }}
            >
              Clear
            </Button>
          ) : null}
        </div>
      ) : null}
      <div className="ml-auto flex items-center gap-1">
        <Button variant="ghost" size="sm" className="px-2 text-[13px]" onClick={close}>
          Cancel
        </Button>
        <Button size="sm" className="text-[13px]" disabled={invalid} onClick={apply}>
          Apply
        </Button>
      </div>
    </footer>
  );
}
function Panel(props: PanelProps) {
  const state = usePanel(props);
  const { gear, selection, update, next, missing, current } = state;
  const { input, label, close } = props;
  const wide =
    !gear && !state.locked && input.type === "date_range" && current.date.operator === "between";
  return (
    <PopoverContent
      align="start"
      aria-label={`${label} filter`}
      sideOffset={6}
      collisionPadding={8}
      className={`flex max-h-[min(85dvh,var(--radix-popover-content-available-height))] w-[min(22rem,calc(100vw-1rem))] flex-col overflow-hidden p-0 text-[13px] ${wide ? "md:w-[33rem]" : ""}`}
    >
      <div className="min-h-0 space-y-3 overflow-y-auto px-4 pt-3.5 pb-3">
        <Header state={state} label={label} input={input} />
        {gear ? (
          <Gear
            input={input}
            current={current}
            next={next}
            value={selection}
            patch={(patch) => {
              update({ ...next, ...patch });
            }}
          />
        ) : (
          <Body state={state} props={props} />
        )}
        {missing ? <p role="alert">Save a default before requiring a selection.</p> : null}
      </div>
      <Footer state={state} close={close} />
    </PopoverContent>
  );
}
