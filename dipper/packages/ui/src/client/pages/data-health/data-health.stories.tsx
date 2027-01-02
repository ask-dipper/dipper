// The Data health page, drawn from Acme's made-up runs and loads through a fake API
// (stories/sample-health.ts), and a load's History dialog (stories/sample-history.ts).
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { userEvent, within } from "storybook/test";
import { failing, never } from "../../../../test/client/fake-api.ts";
import { sampleApi } from "../../../../stories/sample.ts";
import {
  ACME_LOADS,
  HEALTH_NOW,
  SAMPLE_CHECK_TABLES,
  START_ONLY_LOADS,
} from "../../../../stories/sample-health.ts";
import { MANY_SOURCES } from "../../../../stories/sample-many-sources.ts";
import {
  KLAVIYO_CHECK,
  KLAVIYO_DRAFT,
  KLAVIYO_KEPT,
  KLAVIYO_LOADED,
} from "../../../../stories/sample-pipe-drafts.ts";
import {
  RUNS_WITH_HISTORY,
  sampleHistory,
  type HistoryState,
} from "../../../../stories/sample-history.ts";
import {
  ACME_RUNS,
  FIVE_MINUTE_RUNS,
  MANY_HISTORY_BATCHES,
  STAGED_RUNS,
  START_ONLY_RUNS,
} from "../../../../stories/sample-runs.ts";
import { DraftChat } from "../../../../stories/draft-chat.tsx";
import { DataHealthPage } from "./data-health.tsx";

const meta = {
  title: "Pages/Data health",
  component: DataHealthPage,
  parameters: { layout: "fullscreen" },
  args: { now: HEALTH_NOW },
  render: function Render(args) {
    const [api] = useState(() => sampleApi());
    return (
      <div className="min-h-screen bg-background">
        <DataHealthPage api={api} {...args} />
      </div>
    );
  },
} satisfies Meta<typeof DataHealthPage>;
export default meta;

type Story = StoryObj<typeof meta>;

/** Every run on the timeline, and every load with a row for each schedule that starts it. */
export const RunsAndLoads: Story = {};

/** A developer, who picks how often each schedule runs, or Off to stop it, and starts a run. */
export const ChangingSchedules: Story = {
  args: { runsLoads: true },
};

/** Many sources with long names, several schedules each, and a group in each state of its summary. */
export const ManySources: Story = {
  args: {
    runsLoads: true,
    api: sampleApi({ listLoads: async () => Promise.resolve(MANY_SOURCES) }),
  },
};

/** A connected Dagster that only starts loads: Run now stays, and each schedule is plain words. */
export const StartOnly: Story = {
  args: {
    runsLoads: true,
    api: sampleApi({
      listLoads: async () => Promise.resolve(START_ONLY_LOADS),
      runHistory: async () => Promise.resolve(START_ONLY_RUNS),
    }),
  },
};

/** A connected scheduler advertises a preset or an existing calendar on each editable row. */
export const CustomSchedule: Story = {
  args: {
    runsLoads: true,
    api: sampleApi({
      listLoads: async () =>
        Promise.resolve({
          loads: ACME_LOADS.loads.map((load) => ({
            ...load,
            schedules: load.schedules.map((row) => ({
              ...row,
              calendar: { cron: row.cron, zone: row.timeZone ?? "America/New_York", value: {} },
            })),
          })),
        }),
      listKeptDrafts: async () => Promise.resolve([]),
      previewSchedules: failing("This sample has no live scheduler. No changes were made."),
    }),
  },
  render: (args) => (
    <DraftChat>
      <DataHealthPage {...args} />
    </DraftChat>
  ),
  play: async ({ canvasElement }) => {
    await userEvent.click(
      await within(canvasElement).findByRole("button", {
        name: /^How often Shopify orders Keep up to date runs/u,
      }),
    );
  },
};

/** A new cadence shows on its row at once, while Dagster still checks it. */
export const CheckingSchedule: Story = {
  args: { runsLoads: true, api: sampleApi({ applySchedules: never }) },
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    const often = { name: /^How often Shopify orders Keep up to date runs/u };
    await userEvent.click(await body.findByRole("button", often));
    await userEvent.click(await body.findByRole("radio", { name: "Daily" }));
    await userEvent.click(await body.findByRole("button", { name: "Run daily" }));
  },
};

/** A pipe's draft as a developer sees it, given its latest check. */
const pipeDraft = (check = KLAVIYO_CHECK) => ({
  runsLoads: true,
  api: sampleApi({
    listKeptDrafts: async () => Promise.resolve([KLAVIYO_DRAFT]),
    getPipeDraft: async () => Promise.resolve(KLAVIYO_KEPT),
    getPipeCheck: async () => Promise.resolve(check),
    keptDraftSummary: async () => Promise.resolve({ summary: null, details: null }),
  }),
});

/** A pipe's draft above the loads: its check loaded, so a developer marks personal data and publishes. */
export const PipeDraft: Story = {
  args: pipeDraft(),
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole("button", { name: "email" }));
  },
};

/** A pipe's draft whose check failed, so it can't be published. */
export const PipeDraftCheckFailed: Story = {
  args: pipeDraft({
    version: 3,
    check: {
      ...KLAVIYO_LOADED,
      run: { id: "check-8", status: "failed" },
      reason: "a.klaviyo.com answered 401: the key was refused",
      tables: [],
    },
  }),
};

/** A load that runs every five minutes, over the last hour, where its runs stand apart. */
export const FiveMinuteLoads: Story = {
  args: { api: sampleApi({ runHistory: async () => Promise.resolve(FIVE_MINUTE_RUNS) }) },
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole("radio", { name: "1 hour" }));
  },
};

/** Hundreds of batches from a single history load stay in one row until opened. */
export const ManyHistoryBatches: Story = {
  args: {
    api: sampleApi({ runHistory: async () => Promise.resolve(MANY_HISTORY_BATCHES) }),
  },
};

/** Three running loads: one waits for another's API limit, one reads, one's models build. */
export const WaitingPartway: Story = {
  args: { api: sampleApi({ runHistory: async () => Promise.resolve(STAGED_RUNS) }) },
};

/** A stack with no Dagster: one quiet line for loads. */
export const LoadsNotConnected: Story = {
  args: {
    api: sampleApi({
      listLoads: failing("Loads aren't set up here. Set DIPPER_DAGSTER_URL.", "not_set_up"),
      runHistory: failing("Runs aren't set up here. Set DIPPER_DAGSTER_URL.", "not_set_up"),
    }),
  },
};

/** Maintenance jobs a server lists beside the loads never show: only Build models sits above the table. */
export const MaintenanceJobsHidden: Story = {
  args: {
    api: sampleApi({
      listLoads: async () =>
        Promise.resolve({
          loads: [
            ...["google_sheets_tabs", "lake_move", "lake_rollback"].map((name) => ({
              name,
              title: name,
              location: "ops",
              settings: [],
              schedules: [],
            })),
            ...ACME_LOADS.loads,
          ],
        }),
    }),
  },
};

/** A Dagster with nothing to start. */
export const NothingToList: Story = {
  args: {
    api: sampleApi({
      listLoads: async () => Promise.resolve({ loads: [] }),
    }),
  },
};

/** The loads while they load. */
export const Loading: Story = {
  args: { api: sampleApi({ listLoads: never }) },
};

/** Acme with Shopify orders' days in one state, and its history load's run in flight if one runs. */
const withHistory = (state: HistoryState) =>
  sampleApi({
    ...sampleHistory(state),
    runHistory: async () => Promise.resolve(state === "running" ? RUNS_WITH_HISTORY : ACME_RUNS),
  });

/** Opens Shopify orders' History dialog. */
const openOrders: Story["play"] = async ({ canvasElement }) => {
  await userEvent.click(
    await within(canvasElement).findByRole("button", { name: /^History of Shopify orders/u }),
  );
};

/** A History button under each load kept by day, with how much of a history load has loaded. */
export const HistoryInTheTable: Story = {
  args: { api: withHistory("running"), runsLoads: true },
};

/** Shopify orders has loaded only the days since its refresh was switched on. */
export const HistoryNeverLoaded: Story = {
  args: { api: withHistory("never"), runsLoads: true },
  play: openOrders,
};

/** A few spans of days are missing. */
export const HistoryPartlyLoaded: Story = {
  args: { api: withHistory("gaps"), runsLoads: true },
  play: openOrders,
};

/** A Developer can make earlier days available without starting the backfill. */
export const ExtendHistory: Story = {
  args: {
    api: {
      ...withHistory("gaps"),
      loadHistory: async (load) => {
        const history = await sampleHistory("gaps").loadHistory(load);
        return { ...history, canExtend: true };
      },
    },
    runsLoads: true,
  },
  play: async (context) => {
    await openOrders(context);
    const body = within(context.canvasElement.ownerDocument.body);
    await userEvent.click(await body.findByRole("button", { name: "Extend history…" }));
  },
};

/** An earlier start date shows at once, while Dagster still checks it. */
export const CheckingStartDate: Story = {
  args: {
    api: {
      ...withHistory("gaps"),
      loadHistory: async (load) => {
        const history = await sampleHistory("gaps").loadHistory(load);
        return { ...history, canExtend: true };
      },
      extendHistory: never,
    },
    runsLoads: true,
  },
  play: async (context) => {
    await openOrders(context);
    const body = within(context.canvasElement.ownerDocument.body);
    await userEvent.click(await body.findByRole("button", { name: "Extend history…" }));
    await userEvent.click(await body.findByRole("button", { name: "Earlier start date" }));
    await userEvent.click(await body.findByRole("button", { name: /December 1st, 2022/u }));
    await userEvent.click(await body.findByRole("button", { name: "Save start date" }));
  },
};

/** A history load under way, with Cancel. */
export const HistoryRunning: Story = {
  args: { api: withHistory("running"), runsLoads: true },
  play: openOrders,
};

/** The last history load failed on two runs' days, which the form offers to load again. */
export const HistoryFailed: Story = {
  args: { api: withHistory("failed"), runsLoads: true },
  play: openOrders,
};

/** Someone who isn't a developer reads the days and the progress, with no form or Cancel. */
export const HistoryForReaders: Story = {
  args: { api: withHistory("running") },
  play: openOrders,
};

/** A developer whose workspace only reports what checks left, and one drop that failed. */
export const ChecksReportOnly: Story = {
  args: {
    runsLoads: true,
    api: sampleApi({
      listCheckTables: async () =>
        Promise.resolve({
          ...SAMPLE_CHECK_TABLES,
          deletes: false,
          checks: SAMPLE_CHECK_TABLES.checks.map((check) =>
            check.name === "fct_orders"
              ? { ...check, state: "failed" as const, problem: "Insufficient privileges." }
              : check,
          ),
        }),
    }),
  },
};
