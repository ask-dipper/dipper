// Only published apps with a badge opt in to a query. A failed queue never means zero.
import Type from "typebox";
import { kpi, type App } from "@dipper/contracts";
import { personOf } from "../access/person.ts";
import { visibleApps } from "../apps/files.ts";
import { runDataset } from "../apps/run.ts";
import { defineCommand, type Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { dayOf } from "../home/tile.ts";
import { HomeAttention, HomeGreeting, HomeNews, NEWS } from "../home/updates.ts";
import { widgetComponents } from "../home/widgets.ts";
import { kept } from "../kept.ts";
import { NOTHING } from "../strict.ts";
import { homeOf, readNumber } from "./home.ts";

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
  const apps = (await visibleApps(context)).filter((app) => app.archived === undefined);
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

type Move = NonNullable<HomeGreeting["biggest"]>;
const magnitude = ({ change }: Move) => Math.abs(change.amount / change.previous);

async function greeting(context: Context): Promise<HomeGreeting> {
  const { metrics, range } = await homeOf(context);
  let unavailable = 0;
  const moves = await Promise.all(
    metrics.map(async ({ name, title }): Promise<Move | undefined> => {
      try {
        const {
          result: { change },
        } = await readNumber(context, name, range);
        return change === undefined || change.direction === "none"
          ? undefined
          : { metric: name, title, change };
      } catch (error) {
        if (!(error instanceof CommandError)) {
          throw error;
        }
        unavailable += 1;
        return undefined;
      }
    }),
  );
  const [biggest] = moves
    .filter((move): move is Move => move !== undefined)
    .toSorted((a, b) => magnitude(b) - magnitude(a));
  return biggest === undefined ? { unavailable } : { biggest, unavailable };
}

export const homeGreetingGet = defineCommand({
  name: "home.greeting.get",
  description:
    "Finds the largest relative change among the visible numbers on your Home, against their comparison period. Skips unavailable or unchanged numbers and those with no comparison. Does not mark the greeting as seen.",
  input: NOTHING,
  output: HomeGreeting,
  effects: "read",
  role: "viewer",
  mcp: false,
  run: async (_input, context) => ({ result: await greeting(context) }),
});

export const homeGreetingMark = defineCommand({
  name: "home.greeting.mark",
  description:
    "Records today's Home greeting for the current person. Only the first visit on the workspace's day returns first true.",
  input: NOTHING,
  output: Type.Object({ first: Type.Boolean() }),
  effects: "write",
  role: "viewer",
  mcp: false,
  agent: false,
  run: async (_input, context) => ({
    result: {
      first: await kept(context.homeDesks, "Home greetings are").greet(
        personOf(context),
        dayOf(context).today,
      ),
    },
  }),
});

export const homeNewsList = defineCommand({
  name: "home.news.list",
  description: "Reads the recent release notes behind What’s new on Home.",
  input: NOTHING,
  output: HomeNews,
  effects: "read",
  role: "viewer",
  mcp: false,
  run: async () => Promise.resolve({ result: NEWS }),
});
