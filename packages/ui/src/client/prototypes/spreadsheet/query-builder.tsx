// #273. Two ways to prepare the same read-only warehouse tab.
import { ArrowRight, Check, Database, LockKeyhole } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { DialogContent, DialogDescription, DialogTitle } from "../../../vendor/shadcn/dialog.tsx";
import { Input } from "../../../vendor/shadcn/input.tsx";
import { DateRangeControl } from "../../inputs/date-range-control.tsx";
import { ruleText } from "../../inputs/date-range-text.ts";
import type { Editor } from "./engine.ts";
import { money } from "./plan.ts";
import {
  firstQuery,
  breakdowns,
  dateFields,
  timezone,
  type Grain,
  metrics,
  sample,
  sampleRequest,
  tabName,
  type Dataset,
  type Metric,
  type Query,
  type Split,
} from "./warehouse.ts";

const modes = ["Browse metrics", "Ask Dipper"];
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
      <div className="max-h-56 overflow-auto rounded-control border">
        <table className="w-full text-right text-xs whitespace-nowrap tabular-nums">
          <caption className="sr-only">{data.name}</caption>
          <thead className="sticky top-0 z-10 bg-sunken">
            <tr>
              {data.headings.map((heading) => (
                <th
                  key={heading}
                  className="bg-sunken px-3 py-2 text-left first:sticky first:left-0"
                >
                  {heading}
                </th>
              ))}
              {data.months.map((m) => (
                <th className="px-3 py-2" key={m}>
                  {m}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.rows.map((row) => (
              <tr className="border-t last:font-semibold" key={row.key}>
                {row.labels.map((label, i) => (
                  <td
                    key={data.headings[i]}
                    className="bg-card px-3 py-2 text-left first:sticky first:left-0"
                  >
                    {label}
                  </td>
                ))}
                {row.values.map((v, i) => (
                  <td className="px-3 py-2 text-info" key={data.months[i]}>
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

const catalog = [
  {
    cube: "Orders",
    entries: [
      {
        metric: "Revenue",
        id: "orders.net_revenue",
        definition: "Sales after discounts and returns, excluding tax and shipping.",
      },
      {
        metric: "COGS",
        id: "orders.cogs",
        definition: "Cost of goods sold, excluding fulfillment and marketing.",
      },
    ],
  },
  {
    cube: "Marketing",
    entries: [
      {
        metric: "Marketing",
        id: "marketing.spend",
        definition: "Ad spend across paid marketing channels.",
      },
    ],
  },
  {
    cube: "Inventory",
    entries: [
      {
        metric: "Inventory",
        id: "inventory.value",
        definition: "Cost of stock currently on hand. No date field.",
      },
    ],
  },
] satisfies { cube: string; entries: { metric: Metric; id: string; definition: string }[] }[];

function Browse({ query, update }: Props) {
  const [search, setSearch] = useState("");
  const words = search.trim().toLowerCase().split(/\s+/);
  const results = catalog
    .map(({ cube, entries }) => ({
      cube,
      entries: entries.filter(({ metric, id, definition }) => {
        const text = [cube, metric, metrics[metric], id, definition].join(" ").toLowerCase();
        return words.every((word) => text.includes(word));
      }),
    }))
    .filter((group) => group.entries.length);
  return (
    <div className="space-y-3">
      <h3 className="text-sm font-semibold">Metric</h3>
      <Input
        type="search"
        aria-label="Search metrics"
        placeholder="Search metrics or cubes"
        value={search}
        onChange={(e) => {
          setSearch(e.target.value);
        }}
      />
      <div className="max-h-56 space-y-3 overflow-auto">
        {results.length === 0 && (
          <p role="status" className="text-sm text-fg-2">
            No matching metrics. Try revenue, cost or spend.
          </p>
        )}
        {results.map(({ cube, entries }) => (
          <fieldset key={cube}>
            <legend className="mb-1 px-2 text-xs font-medium text-fg-2">{cube}</legend>
            {entries.map(({ metric, id, definition }) => (
              <button
                type="button"
                key={id}
                title={id}
                aria-pressed={metric === query.metric}
                className="block w-full rounded-control p-2 text-left hover:bg-hover aria-pressed:bg-selected"
                onClick={() => {
                  update({
                    ...query,
                    metric,
                    dimensions: query.dimensions.filter((key) => breakdowns(metric).includes(key)),
                  });
                }}
              >
                <span className="flex items-center justify-between text-sm font-medium">
                  {metrics[metric]}
                  {metric === query.metric && <Check size={14} />}
                </span>
                <span className="mt-1 block text-xs leading-4 text-fg-2">{definition}</span>
              </button>
            ))}
          </fieldset>
        ))}
      </div>
    </div>
  );
}

function Ask({ update, invalidate }: Props & { invalidate: () => void }) {
  const [prompt, setPrompt] = useState("");
  const [hint, setHint] = useState("");
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        const result = sampleRequest(prompt);
        if (typeof result === "string") {
          setHint(result);
          return;
        }
        update(result);
        setHint("Preview ready. You can adjust the breakdown and dates before adding the tab.");
      }}
    >
      <label className="block text-sm font-medium">
        What data do you need?
        <textarea
          className="mt-2 block w-full resize-none rounded-control border bg-background p-3 text-sm font-normal"
          rows={4}
          value={prompt}
          placeholder="Show marketing spend by region for the last 6 months"
          onChange={(e) => {
            invalidate();
            setPrompt(e.target.value);
            setHint("");
          }}
        />
      </label>
      <Button type="submit" size="sm" disabled={!prompt.trim()}>
        Preview request <ArrowRight />
      </Button>
      <p role="status" className="text-xs leading-5 text-fg-2">
        {hint}
      </p>
      <p className="text-xs leading-5 text-fg-2">
        Sample requests support revenue, cost of goods or marketing spend by channel, region or
        category for 3 or 6 months.
      </p>
    </form>
  );
}

const groups: Record<Split, string> = {
  Channel: "Channel",
  Region: "Region",
  Category: "Product category",
};
function details(metric: Metric): Record<Split, string> {
  return {
    Channel:
      metric === "Marketing" ? "Where the ad budget was spent." : "Where the order was placed.",
    Region:
      metric === "Inventory"
        ? "Region where stock is stored."
        : metric === "Marketing"
          ? "Region targeted by the campaign."
          : "Customer’s shipping region.",
    Category: "Product family, such as bedding or bath.",
  };
}
function Breakdown({ query, update }: Props) {
  const [search, setSearch] = useState("");
  const description = details(query.metric);
  const matches = breakdowns(query.metric).filter((key) =>
    `${groups[key]} ${description[key]}`.toLowerCase().includes(search.trim().toLowerCase()),
  );
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold">
          Break down by <span className="font-normal text-fg-3">· Rows</span>
        </h3>
        {query.dimensions.length > 0 && (
          <button
            type="button"
            className="text-xs text-info hover:underline"
            onClick={() => {
              update({ ...query, dimensions: [] });
            }}
          >
            Clear
          </button>
        )}
      </div>
      <Input
        type="search"
        aria-label="Search dimensions"
        placeholder="Search dimensions"
        value={search}
        onChange={(e) => {
          setSearch(e.target.value);
        }}
      />
      <p className="text-xs text-fg-2">Select one or more dimensions in row order.</p>
      <div className="max-h-52 overflow-auto">
        {matches.length === 0 && (
          <p className="text-xs text-fg-2">No matching dimensions for {metrics[query.metric]}.</p>
        )}
        {matches.map((key) => (
          <button
            key={key}
            type="button"
            className="block w-full rounded-control p-2 text-left hover:bg-hover aria-pressed:bg-selected"
            aria-pressed={query.dimensions.includes(key)}
            onClick={() => {
              update({
                ...query,
                dimensions: query.dimensions.includes(key)
                  ? query.dimensions.filter((item) => item !== key)
                  : [...query.dimensions, key],
              });
            }}
          >
            <span className="flex items-center justify-between text-sm font-medium">
              {groups[key]}
              {query.dimensions.includes(key) && (
                <span className="grid size-5 place-items-center rounded-full bg-info text-xs text-white">
                  {query.dimensions.indexOf(key) + 1}
                </span>
              )}
            </span>
            <span className="mt-1 block text-xs leading-4 text-fg-2">{description[key]}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
const grains: Grain[] = ["total", "day", "week", "month", "quarter", "year"];
const labels: Record<Grain, string> = {
  total: "One total",
  day: "Day",
  week: "Week",
  month: "Month",
  quarter: "Quarter",
  year: "Year",
};
function Timing({ query, update }: Props) {
  return (
    <div className="max-h-80 space-y-4 overflow-auto">
      <h3 className="text-sm font-semibold">Dates</h3>
      <div className="flex min-w-0">
        <DateRangeControl
          allowComparison={false}
          label={dateFields[query.metric] ?? "Date"}
          value={query.range}
          weekStart="monday"
          timezone={timezone}
          onChange={(range) => {
            update({ ...query, range });
          }}
        />
      </div>
      <fieldset>
        <legend className="mb-2 text-xs font-medium text-fg-2">Group dates by · Columns</legend>
        <div className="grid grid-cols-2 gap-1">
          {grains.map((grain) => (
            <button
              key={grain}
              type="button"
              className="flex items-center justify-between rounded-control px-2 py-1.5 text-sm hover:bg-hover aria-pressed:bg-selected aria-pressed:font-medium"
              aria-pressed={grain === query.grain}
              onClick={() => {
                update({ ...query, grain });
              }}
            >
              {labels[grain]}
              {query.grain === grain && <Check size={14} />}
            </button>
          ))}
        </div>
      </fieldset>
      <p className="text-xs leading-5 text-fg-2">Sample data covers July through December 2026.</p>
    </div>
  );
}
function Layout({
  ask,
  props,
  ready,
  invalidate,
}: {
  ask: boolean;
  props: Props;
  ready: boolean;
  invalidate: () => void;
}) {
  const { query, data } = props;
  const dated = dateFields[query.metric] !== null;
  const show = !ask || ready;
  return (
    <>
      <div className={`grid min-w-0 gap-4 ${dated ? "md:grid-cols-3" : "md:grid-cols-2"}`}>
        <div className="min-w-0">
          {ask ? <Ask {...props} invalidate={invalidate} /> : <Browse {...props} />}
        </div>
        {show ? (
          <>
            <div className="min-w-0 md:border-l md:pl-4">
              <Breakdown key={query.metric} {...props} />
            </div>
            {dated && (
              <div className="min-w-0 md:border-l md:pl-4">
                <Timing {...props} />
              </div>
            )}
          </>
        ) : (
          <div className="grid place-items-center rounded-control border border-dashed p-4 text-sm text-fg-2 md:col-start-2 md:-col-end-1">
            Preview a request to adjust its rows and dates.
          </div>
        )}
      </div>
      {show && (
        <div className="mt-4 border-t pt-3">
          <p className="mb-2 text-sm font-medium">
            {metrics[query.metric]}
            {query.dimensions.length === 0
              ? ""
              : ` by ${query.dimensions.map((key) => groups[key]).join(" → ")}`}{" "}
            · {dated ? `${labels[query.grain]} · ${ruleText(query.range)}` : "Current snapshot"}
          </p>
          {data.months.length === 0 ? (
            <p role="status" className="text-sm text-fg-2">
              No sample data for these dates. Try July–December 2026 or All dates.
            </p>
          ) : (
            <Preview data={data} />
          )}
        </div>
      )}
    </>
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
  const [mode, setMode] = useState(0);
  const [ready, setReady] = useState(false);
  const [query, update] = useState(firstQuery);
  const [name, rename] = useState<string>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const title = name ?? tabName(query);
  const data = sample(query, title, latest);
  const props = {
    query,
    data,
    update: (next: Query) => {
      update(next);
      setReady(true);
      setError("");
    },
  };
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
    <DialogContent onOpenAutoFocus={focusAfterMount} className="block bg-card p-0 sm:max-w-6xl">
      <div className="max-h-[90dvh] overflow-auto p-6">
        <DialogTitle className="flex items-center gap-2">
          <Database size={18} />
          Add warehouse tab
        </DialogTitle>
        <DialogDescription className="sr-only">
          Create a read-only tab using sample warehouse data.
        </DialogDescription>
        <div className="my-4 flex gap-5 border-b">
          {modes.map((label, index) => (
            <button
              type="button"
              key={label}
              aria-pressed={mode === index}
              disabled={busy}
              onClick={() => {
                setMode(index);
                setReady(false);
                setError("");
              }}
              className="-mb-px border-b-2 border-transparent pb-2 text-sm font-medium text-fg-2 aria-pressed:border-foreground aria-pressed:text-foreground"
            >
              {label}
            </button>
          ))}
        </div>
        <Layout
          props={props}
          ask={mode !== 0}
          ready={ready}
          invalidate={() => {
            setReady(false);
          }}
        />
        {error && (
          <p role="alert" className="mt-4 text-sm text-bad">
            {error}
          </p>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t pt-4">
          <label className="mr-auto flex items-center gap-3 text-sm">
            Tab name
            <Input
              className="w-52"
              maxLength={31}
              disabled={mode !== 0 && !ready}
              value={mode !== 0 && !ready ? "" : title}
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
            disabled={busy || data.months.length === 0 || !title.trim() || (mode !== 0 && !ready)}
            onClick={() => {
              void submit();
            }}
          >
            Add warehouse tab
          </Button>
        </div>
      </div>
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
