import type { Component } from "@dipper/core/browser";
import type { TemplateView, TemplateDays } from "@dipper/core/browser";
import { useCallback, useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { CARD } from "../../components/card-style.ts";
import { PlaceholderChart } from "../../components/kinds/placeholder-shapes.tsx";
import { Sparkline } from "../../components/sparkline.tsx";
import { Segmented } from "../../components/segmented.tsx";
import { useAction } from "../../data/action.ts";
import { reportWrote } from "../../data/change-signal.ts";
import { useLoad } from "../../data/load.ts";
import { navigate } from "../../navigation/router.tsx";
import { Problem } from "../../states/problem.tsx";
import { DependencyHelp } from "./request.tsx";
import { catalogueApi } from "./catalogue-api.ts";

const periods = [7, 28, 90] as const;
const choices = periods.map((n) => ({ label: `${String(n)} days`, value: String(n) }));
interface Sample {
  values: string[];
  rows: string[][];
  columns: [string, string, string];
  series: number[];
}
const money = (value: number) =>
  value.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const count = (value: number) => value.toLocaleString("en-US");

// Illustrative data is local to this preview. Only the period and template ID reach Apps.
function sampleFor(id: string, days: number): Sample {
  const series = Array.from({ length: days }, (_, i) => Math.round(47 + 10 * Math.cos(i) + i / 5));
  const units = series.reduce((a, b) => a + b, 0);
  const pace = Math.ceil(units / days);
  if (id === "template:cover") {
    const inventory = 895;
    return {
      series,
      columns: ["Product", "Units", "Cover"],
      values: [`${String(Math.floor(inventory / pace))} days`, count(inventory), count(pace)],
      rows: [
        ["Throw", "270", `${String(Math.floor(270 / (pace * 0.6)))} days`],
        ["Cushion", "625", `${String(Math.floor(625 / (pace * 0.4)))} days`],
      ],
    };
  }
  if (id === "template:repeat") {
    const repeats = Math.round(units * (0.12 + days / 500));
    return {
      series,
      columns: ["Cohort", "Customers", "Returned"],
      values: [count(repeats), count(units), `${String(Math.round((100 * repeats) / units))}%`],
      rows: [
        ["First half", count(Math.floor(units / 2)), count(Math.floor(repeats / 2))],
        ["Second half", count(Math.ceil(units / 2)), count(Math.ceil(repeats / 2))],
      ],
    };
  }
  const trading = id === "template:trading";
  const avg = 58 + Math.floor(days / 10);
  const amounts = trading
    ? [money(units * avg), count(units), money(avg)]
    : [count(units), count(7 * days), count(3 * days), count(pace)];
  const first = Math.round(units * 0.7);
  return {
    series,
    values: amounts,
    columns: trading ? ["Channel", "Orders", "Total"] : ["Group", "Count", "Total"],
    rows: [first, units - first].map((n, i) => [
      trading ? (i === 0 ? "Online" : "In store") : i === 0 ? "A" : "B",
      count(n),
      trading ? money(n * avg) : count(n * 2),
    ]),
  };
}

function SampleTable({ data, title }: { data: Sample; title: string }) {
  return (
    <table className="w-full text-right text-sm @max-[11rem]/sample:[&_tr>:nth-child(2)]:hidden">
      <caption className="mb-3 text-left font-semibold">{title}</caption>
      <thead>
        <tr>
          {data.columns.map((h) => (
            <th key={h} scope="col" className="py-2 text-xs font-medium text-fg-2 first:text-left">
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {data.rows.map(([name, total, value]) => (
          <tr key={name} className="border-t border-line-faint">
            <th className="py-3 text-left font-normal">{name}</th>
            <td>{total}</td>
            <td className="font-semibold">{value}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
function PreviewChart({ card, series }: { card: Component; series: number[] }) {
  if ("placeholder" in card && card.type !== "line") {
    const orientation = card.horizontal === true ? "horizontal " : "";
    const kind = card.type.replaceAll("_", " ");
    return (
      <div
        className="h-24"
        role="img"
        aria-label={`Sample ${orientation}${kind} chart · ${String(series.length)} days`}
      >
        <PlaceholderChart component={{ ...card, id: `${card.id}-${String(series.length)}` }} />
      </div>
    );
  }
  return (
    <Sparkline
      className="h-24"
      current={series}
      previous={series.map((n, i) => n * 0.9 + 5 * Math.cos(i))}
    />
  );
}
function Example({ card, index, data }: { card: Component; index: number; data: Sample }) {
  const title = card.title ?? card.type;
  if (card.type === "markdown") {
    return <span className="text-fg-2">Text block</span>;
  }
  if (card.type === "section") {
    return <h3 className="font-semibold">{title}</h3>;
  }
  if (card.type === "table") {
    return <SampleTable data={data} title={title} />;
  }
  if (card.type === "kpi") {
    return (
      <dl>
        <dt className="text-xs text-fg-2">{title}</dt>
        <dd className="mt-2 text-xl font-semibold tracking-tight">
          {data.values[index % data.values.length]}
        </dd>
      </dl>
    );
  }
  return (
    <>
      <h4 className="mb-2 font-semibold">{title}</h4>
      <PreviewChart card={card} series={data.series} />
      <p className="mt-3 flex justify-between text-xs text-fg-2">
        <span>Day 1</span>
        <span>Day {data.series.length}</span>
      </p>
    </>
  );
}
interface PanelProps {
  template: TemplateView;
  children: ReactNode;
}
function Share({ template }: { template: TemplateView }) {
  const action = useAction({ again: true });
  const [review, show] = useState(false);
  if (!template.canShare) {
    return null;
  }
  if (!review) {
    return (
      <Button
        variant="secondary"
        onClick={() => {
          show(true);
        }}
      >
        {template.shared ? "Stop sharing" : "Review sharing"}
      </Button>
    );
  }
  return (
    <div className="grid gap-3">
      <p>
        {template.shared
          ? "Remove this template from everyone else’s Library and Explore? Existing drafts stay private to their owners."
          : "Everyone in this workspace will see the title, description and previewed layout. Your source app keeps its own access."}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          disabled={action.busy}
          onClick={() => {
            action.run(async () => {
              await catalogueApi.shareTemplate(template);
              show(false);
              reportWrote();
            });
          }}
        >
          {template.shared ? "Make private" : "Share with workspace"}
        </Button>
        <Button
          variant="ghost"
          onClick={() => {
            show(false);
          }}
        >
          Cancel
        </Button>
      </div>
      <Problem text={action.problem} />
    </div>
  );
}

function Actions({ template, days, children }: PanelProps & { days: TemplateDays }) {
  const action = useAction({ again: true });
  return (
    <aside className="grid content-start gap-4 text-sm">
      <div>
        <h3 className="mb-2 font-semibold">What it needs</h3>
        <p className="text-fg-2">
          {template.requirements.join(" · ") || "Choose the metrics when you edit the draft."}
        </p>
      </div>
      <p className="text-fg-2">
        {template.shared ? "Available to the workspace" : "Only you can use this template"}
      </p>
      {template.canUse ? (
        <>
          <Button
            disabled={action.busy}
            onClick={() => {
              action.run(async () => {
                const path = await catalogueApi.useTemplate(template.id, days);
                reportWrote();
                navigate(path);
              });
            }}
          >
            Use template
          </Button>
          <p className="text-fg-2">
            Make a private sketch for the last {days} days. Edit it in Apps or ask Dipper to connect
            your metrics. Sample data stays here.
          </p>
        </>
      ) : (
        <p>Ask an editor or developer to create an app from this template.</p>
      )}
      <Problem text={action.problem} />
      <div className="grid gap-2 border-t border-border pt-3">
        {children}
        <DependencyHelp requirements={template.requirements} />
        <Share template={template} />
      </div>
    </aside>
  );
}
function cardPlacement(card: Component) {
  const start = (card.at?.x ?? 0) + 1;
  return { minWidth: 0, "--placement": `${String(start)} / span ${String(card.at?.w ?? 12)}` };
}
function Dashboard({ template, children }: PanelProps) {
  const [days, set] = useState<TemplateDays>(28);
  const data = sampleFor(template.id, days);
  const cards = Array.isArray(template.layout)
    ? template.layout.toSorted(
        (a, b) => (a.at?.y ?? 0) - (b.at?.y ?? 0) || (a.at?.x ?? 0) - (b.at?.x ?? 0),
      )
    : [template.layout.fill];
  return (
    <div className="grid min-w-0 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_260px]">
      <section className="grid min-w-0 gap-4 rounded-card bg-sunken/60 p-4 tabular-nums">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">Preview · sample data</h2>
          <Segmented
            look="range"
            choices={choices}
            label="Period"
            value={String(days)}
            onChange={(value) => {
              set(periods.find((n) => String(n) === value) ?? 28);
            }}
          />
        </div>
        <div className="grid min-w-0 grid-cols-12 gap-3">
          {cards.map((card, index) => (
            <div
              key={card.id}
              className={`${CARD} @container/sample col-span-12 min-w-0 [overflow-wrap:anywhere] p-4 sm:col-(--placement)`}
              style={cardPlacement(card)}
            >
              <Example card={card} index={index} data={data} />
            </div>
          ))}
          {cards.length === 0 && (
            <p className="col-span-12">Empty layout. Add cards in your new draft.</p>
          )}
        </div>
      </section>
      <Actions template={template} days={days}>
        {children}
      </Actions>
    </div>
  );
}
export function TemplatePanel({ id, children }: { id: string; children: ReactNode }): ReactNode {
  const loaded = useLoad(
    useCallback(async (signal: AbortSignal) => catalogueApi.template(id, signal), [id]),
  );
  if (loaded.state === "failed") {
    return <Problem text={loaded.message} />;
  }
  if (loaded.state === "loading") {
    return <p role="status">Opening preview…</p>;
  }
  return <Dashboard template={loaded.value}>{children}</Dashboard>;
}
