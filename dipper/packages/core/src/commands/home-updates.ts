// Only published apps with a badge opt in to a query. A failed queue never means zero.
import { kpi, type App } from "@dipper/contracts";
import { visibleApps } from "../apps/files.ts";
import { runDataset } from "../apps/run.ts";
import { defineCommand, type Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { HomeAttention } from "../home/updates.ts";
import { widgetComponents } from "../home/widgets.ts";
import { NOTHING } from "../strict.ts";

type Count = HomeAttention["items"][number];
type Missing = HomeAttention["unavailable"][number];

const isCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
async function queue(context: Context, app: App): Promise<Count | Missing | undefined> {
  const card = widgetComponents(app)
    .filter(kpi.is)
    .find((each) => each.homeBadge !== undefined);
  if (card?.homeBadge === undefined) {
    return undefined;
  }
  const source = { app: app.id, title: app.title };
  try {
    const { current } = await runDataset(context, { app, dataset: card.dataset, inputs: {} });
    const count = current.rows[0]?.[card.field];
    if (current.rows.length !== 1 || !isCount(count)) {
      return source;
    }
    return count === 0 ? undefined : { ...source, label: card.homeBadge, count };
  } catch (error) {
    if (error instanceof CommandError) {
      return source;
    }
    throw error;
  }
}

async function attention(context: Context): Promise<HomeAttention> {
  const apps = await visibleApps(context);
  const items: Count[] = [];
  const unavailable: Missing[] = [];
  // Cap the number of concurrent reads even in a workspace with many queues.
  for (let index = 0; index < apps.length; index += 4) {
    const reports = await Promise.all(
      apps.slice(index, index + 4).map(async (app) => queue(context, app)),
    );
    for (const report of reports) {
      if (report !== undefined) {
        if ("count" in report) {
          items.push(report);
        } else {
          unavailable.push(report);
        }
      }
    }
  }
  return { items, unavailable, total: items.reduce((total, item) => total + item.count, 0) };
}

export const homeAttentionList = defineCommand({
  name: "home.attention.list",
  description:
    "Lists work waiting for you in the published apps you can see. Each app can opt in with homeBadge on one KPI. Runs those datasets at their app defaults, independently of Home filters. Never treats a failed read as an empty queue.",
  input: NOTHING,
  output: HomeAttention,
  effects: "read",
  role: "viewer",
  mcp: false,
  run: async (_input, context) => ({ result: await attention(context) }),
});
