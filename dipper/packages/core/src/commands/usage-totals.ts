// usage.totals (concept/measurement.md#usage-events): how Dipper has been used, from the daily
// totals that outlive the named events. It names no one.
import Type from "typebox";
import { AppId } from "@dipper/contracts";
import { visibleApps } from "../apps/files.ts";
import { defineCommand, type Context } from "../command.ts";
import { addDays, Day } from "../dates/calendar.ts";
import { CommandError } from "../errors.ts";
import { visibleHubs } from "../hubs/files.ts";
import { kept } from "../kept.ts";
import { DailyTotal } from "../usage/events.ts";
import { dayOf } from "../usage/rollup.ts";

const DEFAULT_DAYS = 30;
const MAX_ROWS = 5000;

async function visibleToCaller(
  context: Context,
  rows: readonly DailyTotal[],
): Promise<DailyTotal[]> {
  if (context.person.admin) {
    return [...rows];
  }
  const appIds = new Set(
    rows.filter((row) => row.app !== "" && row.command !== "hub.get").map((row) => row.app),
  );
  const hubIds = new Set(
    rows.filter((row) => row.app !== "" && row.command === "hub.get").map((row) => row.app),
  );
  const [apps, hubs] = await Promise.all([
    appIds.size === 0 ? [] : visibleApps(context, { only: appIds, selection: "all" }),
    hubIds.size === 0 ? [] : visibleHubs(context, hubIds),
  ]);
  const openApps = new Set(apps.map(({ id }) => id));
  const openHubs = new Set(hubs.map(({ hub }) => hub.id));
  return rows.filter(
    (row) =>
      row.app === "" || (row.command === "hub.get" ? openHubs.has(row.app) : openApps.has(row.app)),
  );
}

export const usageTotals = defineCommand({
  name: "usage.totals",
  description:
    "Shows how Dipper has been used, for developers and admins: each day's calls, distinct requests, failures, and number of people by command, surface, and app. Requests are counted within a row, including retries only once. The count is null for rows with older calls that lack a request ID. It names nobody. A day is added after it ends, in UTC. Without dates it covers the last 30 finished days. For AI model spend, use usage.status.",
  example: { from: "2026-11-01", to: "2026-11-30", command: "query.run" },
  input: Type.Object(
    {
      from: Type.Optional(Type.Unsafe<string>({ ...Day, description: "The first UTC day." })),
      to: Type.Optional(Type.Unsafe<string>({ ...Day, description: "The last UTC day." })),
      command: Type.Optional(Type.String({ description: "Only this command, such as app.get." })),
      surface: Type.Optional(Type.String({ description: "Only this surface, such as web." })),
      app: Type.Optional(AppId),
    },
    { additionalProperties: false },
  ),
  output: Type.Object({
    from: Type.String(),
    to: Type.String(),
    totals: Type.Array(DailyTotal, { description: "By day, then command, surface, and app." }),
    truncated: Type.Boolean({
      description: "Whether there were more rows than fit. Ask for fewer days or one command.",
    }),
  }),
  effects: "read",
  role: "developer",
  orAdmin: true,
  mcp: "developer",
  run: async (input, context) => {
    const { command, surface, app } = input;
    const to = input.to ?? addDays(dayOf(context.now()), -1);
    const from = input.from ?? addDays(to, 1 - DEFAULT_DAYS);
    if (from > to) {
      throw new CommandError("invalid_input", `from, ${from}, is after to, ${to}.`);
    }
    const all = await kept(context.usage, "Usage is").totals(from, addDays(to, 1));
    const matched = all.filter(
      (row) =>
        (command === undefined || row.command === command) &&
        (surface === undefined || row.surface === surface) &&
        (app === undefined || row.app === app),
    );
    const totals = await visibleToCaller(context, matched);
    return {
      result: {
        from,
        to,
        totals: totals.slice(0, MAX_ROWS),
        truncated: totals.length > MAX_ROWS,
      },
    };
  },
});
