// The shipped chart and chat panel, connected to a local sample conversation.
import type { BarSelection, HistoryItem } from "@dipper/agent/browser";
import type { DatasetResult, SeriesComponent } from "@dipper/core/browser";
import { fakeApi } from "../../../test/client/fake-api.ts";
import { PageProvider, type Page } from "../page.ts";
import { PageChatProvider } from "../page-chat.ts";
import { drawSeries } from "./kinds/series.tsx";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { fakeChatApi } from "../../../test/client/chat/fake-chat-api.ts";
import type { About } from "../chat/ask-box.tsx";
import { ChatPanel } from "../chat/panel.tsx";
import { EMPTY_VIEW } from "../chat/state.ts";
import type { ChatController } from "../chat/use-chat.ts";
import { formatCount } from "../data/format.ts";

const api = fakeChatApi();
const chromeHeight: Record<`--${string}`, string> = { "--chrome": "0px" };
const metric = "orders.net_sales";
const dimension = "orders.date";
const chart: SeriesComponent = {
  id: "sales",
  type: "line",
  dataset: "daily",
  title: "Net sales by day",
  x: dimension,
  y: [metric],
};
const money = (n: number) => `$${formatCount(n)}`;
const channels = ["All channels", "Online store"];
const totals = [
  6486, 8228, 7303, 6080, 7728, 7560, 8190, 9384, 8784, 13195, 10419, 9504, 10500, 11534,
];
const data = channels.map((channel, i) =>
  totals.map((n, j) => ({
    channel,
    date: `2026-09-${String(15 + j)}`,
    label: `Sep ${String(15 + j)}`,
    sales: i === 0 ? n : Math.round(n * (0.7 + (j % 4) * 0.04)),
  })),
);
/** The two weeks before, a little lower. */
const BEFORE: DatasetResult["comparison"] = {
  compare: "previous_period",
  dates: { match: "in", periods: [{ first: "2026-09-01", last: "2026-09-14" }] },
  truncated: false,
  rows: totals.map((n, j) => ({
    [`${dimension}.day`]: `2026-09-${String(1 + j).padStart(2, "0")}`,
    [metric]: Math.round(n * (0.75 + (j % 3) * 0.05)),
  })),
};
const pagesOf = (comparison: DatasetResult["comparison"]) =>
  data.map((points, i): Page => {
    const result: DatasetResult = {
      columns: [
        { name: `${dimension}.day`, type: "time", title: "Day" },
        { name: metric, type: "number", title: "Net sales", format: "currency" },
      ],
      current: {
        dates: { match: "in", periods: [{ first: "2026-09-15", last: "2026-09-28" }] },
        truncated: false,
        rows: points.map((p) => ({ [`${dimension}.day`]: p.date, [metric]: p.sales })),
      },
      comparison,
      note: null,
    };
    return {
      app: {
        id: "store-performance",
        title: "Store performance",
        datasets: {
          daily: { measures: [metric], timeDimension: { dimension, granularity: "day" } },
        },
        layout: [chart],
      },
      api: fakeApi({}),
      inputs: { channel: channels[i] },
      datasets: new Map([["daily", { state: "loaded", value: result }]]),
      events: [
        {
          id: "gear-guide",
          type: "press",
          title: "Featured in a gear guide",
          dates: { start: "2026-09-23" },
          added: { by: "sam@acme.com", at: "2026-09-24" },
        },
      ],
      slotMap: {},
      weekStart: "monday",
      timezone: "America/New_York",
    };
  });

// A deterministic readout, not an invented explanation for a spike.
function answer(bar: BarSelection | undefined) {
  if (!bar) {
    return "Select a chart point to compare a day in this sample store.";
  }
  const n = Number(bar.point?.value);
  const series = data.find((group) => group[0]?.channel === bar.inputs["channel"]);
  const before =
    series?.[series.findIndex((p) => bar.bucket?.start.startsWith(p.date) === true) - 1]?.sales;
  const comparison =
    typeof before === "number"
      ? ` That’s **${((100 * Math.abs(n - before)) / before).toFixed(1)}% ${n >= before ? "higher" : "lower"}** than the day before (${money(before)}).`
      : " The previous day is outside the sample.";
  return `**${bar.label}**.${comparison} This sample shows daily totals, so it can’t tell us what caused the change.`;
}
const noop = () => undefined;
function useSampleChat(): ChatController {
  const [history, update] = useState<HistoryItem[]>([]);
  return {
    listed: true,
    listFailure: undefined,
    current: undefined,
    conversations: [],
    view: { ...EMPTY_VIEW, history },
    send: ({ text, bar }) => {
      update((prior) => [
        ...prior,
        {
          type: "person",
          text,
          ...(bar ? { bar: { ...bar, categories: [...(bar.categories ?? [])] } } : {}),
        },
        { type: "agent", text: answer(bar) },
      ]);
    },
    startNew: () => {
      update([]);
    },
    stop: noop,
    select: noop,
    retry: noop,
    withdraw: noop,
    readAgain: noop,
    refresh: noop,
    answer: async () => Promise.resolve(),
    remove: async () => Promise.resolve(),
  };
}

function StoreHeader({
  channel,
  filter,
}: {
  readonly channel: number;
  readonly filter: (index: number) => void;
}) {
  return (
    <header className="mb-6 flex flex-wrap items-center justify-between gap-3">
      <div>
        <h1 className="text-2xl font-semibold">Store performance</h1>
        <p className="mt-1 text-sm text-fg-2">September 15–28, 2026</p>
      </div>
      <div role="group" aria-label="Channel" className="flex rounded-control bg-sunken p-1">
        {channels.map((name, i) => (
          <button
            key={name}
            type="button"
            aria-pressed={channel === i}
            className="rounded-control px-3 py-1.5 text-sm text-fg-2 aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-card"
            onClick={() => {
              filter(i);
            }}
          >
            {name}
          </button>
        ))}
      </div>
    </header>
  );
}

const PLAIN = pagesOf(null);
const COMPARED = pagesOf(BEFORE);

function Example({ compared = false }: { readonly compared?: boolean }) {
  const [channel, filter] = useState(0);
  const [open, show] = useState(false);
  const [about, attach] = useState<About>();
  const chat = useSampleChat();
  const page = (compared ? COMPARED : PLAIN)[channel];
  const ask = (bar: BarSelection, question?: string) => {
    show(true);
    attach({
      bar,
      question,
      taken: () => {
        attach(undefined);
      },
    });
  };
  return (
    <div className="flex min-h-screen bg-background text-foreground" style={chromeHeight}>
      <main className="isolate min-w-0 flex-1 p-8">
        <div className="mx-auto max-w-5xl">
          <StoreHeader channel={channel} filter={filter} />
          <div className="h-96">
            <PageChatProvider
              value={{ askAboutBar: ask, conversations: undefined, ask: noop, open: noop }}
            >
              <PageProvider value={page}>{drawSeries(chart).view}</PageProvider>
            </PageChatProvider>
          </div>
          <p className="mt-4 text-sm text-fg-2">
            Select a day, then choose what to ask. Try the September 24 spike, beside a press
            mention.
          </p>
          <p className="mt-2 text-xs text-fg-3">
            Sample store · Replies compare daily totals locally. No live AI or customer data.
          </p>
        </div>
      </main>
      {open ? (
        <ChatPanel
          api={api}
          chat={chat}
          about={about}
          onClose={() => {
            show(false);
            attach(undefined);
          }}
        />
      ) : null}
    </div>
  );
}
const meta = {
  title: "Components/Ask about a point",
  component: Example,
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof Example>;
export default meta;
export const SalesByDay: StoryObj<typeof meta> = {};

/** Two values share each date, so the one nearest the pointer is picked and the other is offered. */
export const WithComparison: StoryObj<typeof meta> = { args: { compared: true } };
