// #273. Compare a builder, recipes and an inline sentence without changing the workbook.
import { ArrowLeft, ArrowRight, Check, ChevronDown, Database, LockKeyhole } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { DialogContent, DialogDescription, DialogTitle } from "../../../vendor/shadcn/dialog.tsx";
import { Input } from "../../../vendor/shadcn/input.tsx";
import { Popover, PopoverTrigger, PopoverContent } from "../../../vendor/shadcn/popover.tsx";
import type { Editor } from "./engine.ts";
import { money } from "./plan.ts";
import {
  firstQuery,
  metrics,
  sample,
  tabName,
  type Dataset,
  type Metric,
  type Query,
  type Split,
} from "./warehouse.ts";

const measures: Metric[] = ["Revenue", "COGS", "Marketing"];
const dimensions: Split[] = ["Channel", "Region", "Total"];
const lengths: (3 | 6)[] = [3, 6];
const periods = { 3: "Oct – Dec 2026", 6: "Jul – Dec 2026" };
const groups = { Channel: "Channel", Region: "Region", Total: "No breakdown" };
const variants = ["Builder", "Templates", "Sentence"];
interface Props {
  query: Query;
  update: (next: Query) => void;
  data: Dataset;
}

function Preview({ data }: { data: Dataset }) {
  return (
    <div className="min-w-0">
      <div className="mb-2 flex items-center justify-between text-xs text-fg-2">
        <span className="font-medium">Preview</span>
        <span>Acme · Sample data</span>
      </div>
      <div className="overflow-auto rounded-control border">
        <table className="w-full text-right text-xs whitespace-nowrap tabular-nums">
          <thead className="bg-sunken">
            <tr>
              <th className="px-3 py-3 text-left">{data.heading}</th>
              {data.months.map((m) => (
                <th className="px-3 py-3" key={m}>
                  {m}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.rows.map((row) => (
              <tr className="border-t last:font-semibold" key={row.key}>
                <td className="p-3 text-left">{row.label}</td>
                {row.values.map((v, i) => (
                  <td className="p-3 text-info" key={data.months[i]}>
                    {money(v)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-3 flex gap-2 text-xs leading-5 text-fg-2">
        <LockKeyhole className="mt-0.5 shrink-0" size={14} />
        <span>
          Dipper keeps this tab read-only. To use a row, select a blank cell on another tab and open{" "}
          <strong>Warehouse</strong>, or type a formula like{" "}
          <code className="break-all text-foreground">=SUM({data.rows[0]?.key})</code>.
        </span>
      </p>
    </div>
  );
}

interface Choices<T extends string | number> {
  label: string;
  value: T;
  items: T[];
  name: Record<T, string>;
  pick: (value: T) => void;
}
function Options<T extends string | number>({ label, value, items, name, pick }: Choices<T>) {
  return (
    <fieldset className="space-y-0.5">
      <legend className="mb-1.5 text-xs font-medium text-fg-2">{label}</legend>
      {items.map((v) => (
        <button
          type="button"
          key={v}
          aria-pressed={v === value}
          className="flex w-full items-center justify-between rounded-control px-2.5 py-1.5 text-left text-sm hover:bg-hover aria-pressed:bg-selected aria-pressed:font-medium"
          onClick={() => {
            pick(v);
          }}
        >
          {name[v]}
          {v === value && <Check size={14} />}
        </button>
      ))}
    </fieldset>
  );
}
function fields({ query, update }: Props) {
  return {
    metric: {
      label: "Metric",
      items: measures,
      name: metrics,
      value: query.metric,
      pick: (metric: Metric) => {
        update({ ...query, metric });
      },
    },
    split: {
      label: "Break down by",
      items: dimensions,
      name: groups,
      value: query.split,
      pick: (split: Split) => {
        update({ ...query, split });
      },
    },
    months: {
      label: "Months",
      items: lengths,
      name: periods,
      value: query.months,
      pick: (months: 3 | 6) => {
        update({ ...query, months });
      },
    },
  };
}
function VariantA(props: Props) {
  const f = fields(props);
  return (
    <div className="grid min-w-0 gap-6 sm:grid-cols-[180px_minmax(0,1fr)]">
      <div className="space-y-4 border-r pr-4">
        <Options {...f.metric} />
        <Options {...f.split} />
        <Options {...f.months} />
      </div>
      <Preview data={props.data} />
    </div>
  );
}
const examples: Query[] = [
  firstQuery,
  { metric: "Marketing", split: "Region", months: 6 },
  { metric: "COGS", split: "Total", months: 3 },
];
function VariantB({ query, update, data }: Props) {
  return (
    <div className="min-w-0 space-y-5">
      <div className="grid gap-2 sm:grid-cols-3">
        {examples.map((ex) => (
          <button
            type="button"
            key={ex.metric}
            aria-pressed={tabName(ex) === tabName(query) && ex.months === query.months}
            onClick={() => {
              update(ex);
            }}
            className="rounded-control border p-3 text-left text-sm font-medium hover:bg-hover aria-pressed:border-info aria-pressed:bg-selected"
          >
            {tabName(ex)}
            <span className="mt-1 block text-xs font-normal text-fg-2">{periods[ex.months]}</span>
          </button>
        ))}
      </div>
      <Preview data={data} />
    </div>
  );
}
function Pick<T extends string | number>(props: Choices<T>) {
  const [open, set] = useState(false);
  return (
    <Popover open={open} onOpenChange={set}>
      <PopoverTrigger className="inline-flex items-center gap-1 rounded-control bg-selected px-2 text-info">
        {props.name[props.value]}
        <ChevronDown size={15} />
      </PopoverTrigger>
      <PopoverContent onOpenAutoFocus={focusAfterMount} className="w-52 bg-card p-2">
        <Options
          {...props}
          pick={(v) => {
            props.pick(v);
            set(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
function VariantC(props: Props) {
  const f = fields(props);
  return (
    <div className="min-w-0 space-y-5">
      <p className="text-lg leading-10">
        Show <Pick {...f.metric} /> for <Pick {...f.months} /> with{" "}
        <Pick
          {...f.split}
          name={{
            Channel: "a channel breakdown",
            Region: "a regional breakdown",
            Total: "no breakdown",
          }}
        />
        .
      </p>
      <Preview data={props.data} />
    </div>
  );
}

function initialVariant() {
  const value = new URLSearchParams(window.location.search).get("variant");
  return value === "B" ? 1 : value === "C" ? 2 : 0;
}
function Switch({ index, move }: { index: number; move: (delta: number) => void }) {
  return (
    <div className="absolute -bottom-14 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-full bg-primary px-2 py-1 text-xs whitespace-nowrap text-primary-foreground shadow-pop">
      <button
        type="button"
        aria-label="Previous prototype"
        className="p-1.5"
        onClick={() => {
          move(-1);
        }}
      >
        <ArrowLeft size={15} />
      </button>
      {String.fromCharCode(65 + index)} · {variants[index]}
      <button
        type="button"
        aria-label="Next prototype"
        className="p-1.5"
        onClick={() => {
          move(1);
        }}
      >
        <ArrowRight size={15} />
      </button>
    </div>
  );
}
export function WarehouseDialog({
  editor,
  latest,
  close,
}: {
  editor: Editor;
  latest: boolean;
  close: () => void;
}): ReactNode {
  const [variant, setVariant] = useState(initialVariant);
  const [query, update] = useState(firstQuery);
  const [name, rename] = useState<string>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const title = name ?? tabName(query);
  const data = sample(query, title, latest);
  const Layout = [VariantA, VariantB, VariantC][variant] ?? VariantA;
  function move(delta: number) {
    const next = (variant + delta + variants.length) % variants.length;
    const url = new URL(window.location.href);
    url.searchParams.set("variant", String.fromCharCode(65 + next));
    window.history.replaceState(null, "", url);
    setVariant(next);
  }
  async function submit() {
    setBusy(true);
    try {
      await editor.connect(query, title, latest);
      close();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not add this tab.");
      setBusy(false);
    }
  }
  return (
    <DialogContent
      onOpenAutoFocus={focusAfterMount}
      className="top-[46%] block bg-card p-0 sm:max-w-4xl"
      onKeyDown={(e) => {
        if (
          e.target instanceof HTMLElement &&
          e.target.closest("input,textarea,[contenteditable]")
        ) {
          return;
        }
        if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
          e.preventDefault();
          e.stopPropagation();
          move(e.key === "ArrowLeft" ? -1 : 1);
        }
      }}
    >
      <div className="max-h-[calc(90dvh-5rem)] overflow-auto p-6">
        <DialogTitle className="flex items-center gap-2">
          <Database size={18} />
          Add warehouse tab
        </DialogTitle>
        <DialogDescription className="mb-6 mt-1.5">
          Choose monthly data to bring into Operating plan.
        </DialogDescription>
        <Layout query={query} update={update} data={data} />
        {error && (
          <p role="alert" className="mt-4 text-sm text-bad">
            {error}
          </p>
        )}
        <div className="mt-6 flex flex-wrap items-center gap-2 border-t pt-4">
          <label className="mr-auto flex items-center gap-3 text-sm">
            Tab name
            <Input
              className="w-52"
              maxLength={31}
              value={title}
              onChange={(e) => {
                rename(e.target.value);
                setError("");
              }}
            />
          </label>
          <Button variant="ghost" disabled={busy} onClick={close}>
            Cancel
          </Button>
          <Button
            disabled={busy || !title.trim()}
            onClick={() => {
              void submit();
            }}
          >
            Add warehouse tab
          </Button>
        </div>
      </div>
      <Switch index={variant} move={move} />
    </DialogContent>
  );
}

// Storybook wraps focus in React act(). Wait for the dialog's mount to finish.
export function focusAfterMount(event: Event): void {
  event.preventDefault();
  const panel = event.target;
  if (panel instanceof HTMLElement) {
    requestAnimationFrame(() => {
      if (panel.isConnected) {
        panel
          .querySelector<HTMLElement>("button:not(:disabled),input")
          ?.focus({ preventScroll: true });
      }
    });
  }
}
