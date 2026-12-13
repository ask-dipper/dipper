// Use Dipper’s actual tile editor and the same local operation history as Manual editing.
import {
  pathOf,
  type App,
  type Column,
  type Component,
  type DatasetResult,
} from "@dipper/core/browser";
import { useMemo, useState, type ReactNode } from "react";
import { apply } from "../../../stories/layout-edit.ts";
import { resultOf, sampleApi } from "../../../stories/sample.ts";
import { THEME } from "../../../test/client/fake-api.ts";
import { Button } from "../../vendor/shadcn/button.tsx";
import { AppView } from "../app-view/app-view.tsx";
import type { SendOp } from "../data/app-edit.ts";
import { Link } from "../navigation/router.tsx";
import type { Entry } from "./marketplace-catalog.ts";
import { useDemoChat } from "./marketplace-chat.ts";
import { dashboard, days, prior } from "./marketplace-sample.ts";

export interface DemoDraft {
  title: string;
  cards: Component[];
  setting: string;
}
export const draftId = (item: Entry): string => `demo-${item.id}`;
export const draftPath = (item: Entry): string => pathOf({ page: "app", app: draftId(item) });
const field = (i: number): string => `sample.metric_${String(i)}`;
const revenue: Column = {
  name: "sales.net_revenue",
  title: "Net revenue",
  type: "number",
  format: "currency",
};
const day: Column = { name: "sales.happened_at.day", title: "Day", type: "time" };

export function makeDraft(item: Entry, setting: string): DemoDraft {
  const data = dashboard(item.id, setting === item.ask?.[2]);
  const cards: Component[] = data.metrics.map(([title], i) => ({
    id: `metric_${String(i)}`,
    type: "kpi",
    title,
    dataset: "totals",
    field: field(i),
    at: { x: i * 4, y: 0, w: 4, h: 9 },
  }));
  if (item.id === "sales") {
    cards.push({
      id: "daily",
      type: "line",
      title: "Daily net revenue",
      dataset: "trend",
      x: "sales.happened_at",
      y: [revenue.name],
      at: { x: 0, y: 9, w: 12, h: 19 },
    });
  }
  const top = item.id === "sales" ? 28 : 9;
  cards.push(
    {
      id: "breakdown",
      type: "table",
      title: data.title,
      dataset: "breakdown",
      at: { x: 0, y: top, w: 12, h: 17 },
    },
    {
      id: "notes",
      type: "markdown",
      title: "Notes",
      text: data.note,
      at: { x: 0, y: top + 17, w: 12, h: 8 },
    },
  );
  return { title: item.title, setting, cards };
}

export function customizeDraft(item: Entry, draft: DemoDraft, setting: string): DemoDraft {
  const before = dashboard(item.id, draft.setting === item.ask?.[2]);
  const after = dashboard(item.id, setting === item.ask?.[2]);
  return {
    ...draft,
    setting,
    cards: draft.cards.map((card) =>
      card.type === "markdown" && card.id === "notes" && card.text === before.note
        ? { ...card, text: after.note }
        : card,
    ),
  };
}

export function dataFor(
  item: Entry,
  setting: string,
): { datasets: NonNullable<App["datasets"]>; api: ReturnType<typeof sampleApi> } {
  const alternate = setting === item.ask?.[2];
  const sample = dashboard(item.id, alternate);
  const metrics: Column[] = sample.metrics.map(([title, value], i) => ({
    name: field(i),
    title,
    type: "number",
    ...(value.startsWith("$") ? { format: "currency" } : {}),
    ...(value.endsWith("%") ? { format: "percent" } : {}),
  }));
  const values = Object.fromEntries(
    sample.metrics.map(([, value], i) => [
      field(i),
      Number(value.replaceAll(/[^0-9.]/g, "")) / (value.endsWith("%") ? 100 : 1),
    ]),
  );
  const columns: Column[] = sample.columns.map((title, i) => ({
    name: `sample.col_${String(i)}`,
    title,
    type: "string",
  }));
  const rows = sample.rows.map((row) =>
    Object.fromEntries(columns.map((col, i) => [col.name, row[i] ?? ""])),
  );
  function week(
    amounts: number[],
    first: string,
  ): Omit<NonNullable<DatasetResult["comparison"]>, "compare"> {
    const date = (i: number) =>
      new Date(Date.parse(first) + i * 86_400_000).toISOString().slice(0, 10);
    return {
      dates: { match: "in", periods: [{ first, last: date(6) }] },
      truncated: false,
      rows: amounts.map((amount, i) => ({ [day.name]: date(i), [revenue.name]: amount })),
    };
  }
  const results: Record<string, DatasetResult> = {
    totals: resultOf(metrics, [values]),
    breakdown: resultOf(columns, rows),
    trend: {
      columns: [day, revenue],
      note: null,
      current: week(days, "2026-10-26"),
      comparison: {
        ...week(prior(alternate), alternate ? "2025-10-27" : "2026-10-19"),
        compare: alternate ? "same_weekdays_last_year" : "previous_period",
      },
    },
  };
  const datasets: App["datasets"] = {
    totals: { measures: metrics.map((col) => col.name) },
    breakdown: { dimensions: columns.map((col) => col.name) },
    trend: {
      measures: [revenue.name],
      timeDimension: { dimension: "sales.happened_at", granularity: "day" },
      compare: true,
    },
  };
  const api = sampleApi({
    runDataset: async (_app, dataset) => {
      const result = results[dataset];
      if (!result) {
        throw new Error("Choose one of the example datasets.");
      }
      return Promise.resolve(result);
    },
    listEvents: async () => Promise.resolve([]),
  });
  return { datasets, api };
}

export function DraftEditor({
  item,
  draft,
  save,
  customize,
  discover,
}: {
  item: Entry;
  draft: DemoDraft;
  save: (draft: DemoDraft) => void;
  customize: (setting: string) => void;
  discover: string;
}): ReactNode {
  const start = useDemoChat();
  function ask() {
    const options = item.ask;
    if (!options) {
      return;
    }
    start({
      title: `Customize · ${draft.title || item.title}`,
      prompt: `Help me customize “${draft.title || item.title}”.`,
      reply: `The current setting is **${draft.setting}**. I can update the numbers and the sample notes in your draft without changing the template.`,
      choice: {
        question: {
          header: "Customize draft",
          question: options[0],
          options: options.slice(1).map((label) => ({
            label,
            description: label === draft.setting ? "Current setting" : "Use this in your draft",
          })),
        },
        finish: (setting) => {
          customize(setting);
          return `Your draft now uses **${setting}**. Nothing was published.`;
        },
      },
    });
  }
  const [undo, remember] = useState<Component[][]>([]);
  const [review, show] = useState(false);
  const { datasets, api } = useMemo(() => dataFor(item, draft.setting), [item, draft.setting]);
  const edit: SendOp = async (op) => {
    const cards = apply(draft.cards, op);
    remember((history) => [...history, draft.cards]);
    save({ ...draft, cards });
    await Promise.resolve();
  };
  const app: App = {
    id: draftId(item),
    title: draft.title || item.title,
    datasets,
    layout: draft.cards,
  };
  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center justify-between gap-3 px-6 pt-4 text-sm text-fg-2">
        <Link href={discover} className="text-info hover:underline">
          Back to Discover
        </Link>
        <span>Demo draft · {draft.setting} · Sample data · Not published</span>
        {!review && (
          <Button variant="outline" size="sm" onClick={ask}>
            Customize with Dipper
          </Button>
        )}
      </div>
      <AppView
        app={app}
        theme={THEME}
        api={api}
        timezone="America/New_York"
        weekStart="monday"
        onInputsChange={() => undefined}
        edit={review ? undefined : edit}
        heading={
          review ? (
            <h1 className="text-xl font-semibold">{app.title}</h1>
          ) : (
            <input
              className="w-full max-w-sm rounded-control bg-card px-3 py-2 text-xl font-semibold tracking-tight outline-ring"
              aria-label="Draft title"
              value={draft.title}
              placeholder={item.title}
              onChange={(event) => {
                save({ ...draft, title: event.target.value });
              }}
            />
          )
        }
        headingDescription={
          review
            ? "Review only. This demo won’t publish or share your app."
            : "Rename the app or select a tile to edit it. Changes stay in this browser."
        }
        actions={
          <div className="flex items-center gap-2">
            {!review && undo.length > 0 && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  save({ ...draft, cards: undo.at(-1) ?? draft.cards });
                  remember(undo.slice(0, -1));
                }}
              >
                Undo
              </Button>
            )}
            <Button
              size="sm"
              onClick={() => {
                show(!review);
              }}
            >
              {review ? "Keep editing" : "Review draft"}
            </Button>
          </div>
        }
      />
    </div>
  );
}
