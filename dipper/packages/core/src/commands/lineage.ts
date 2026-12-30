// lineage.get and lineage.builds. lineage.get traces end-to-end data lineage from raw loads and Dipper Connectors staging through
// client dbt models and Cubes/views to visible Apps, Alerts, and Home. lineage.builds says which
// models ran in a window of time, when, for how long, and why.
import Type from "typebox";
import { defineCommand, type Context } from "../command.ts";
import { HISTORY_DAYS, withinHistory } from "../dagster/run-window.ts";
import { CommandError, ifRefused } from "../errors.ts";
import { buildHistory, noHistory, type Asked, type LoadRuns } from "../lineage/build-history.ts";
import { LineageBuilds } from "../lineage/build-schema.ts";
import { buildLineage } from "../lineage/build.ts";
import { extractNeighborhood, findLineageNodeId, markAffected } from "../lineage/graph.ts";
import { LineageGraph } from "../lineage/schema.ts";
import { DBT_BUILD_JOB } from "../toolkit/connector-jobs.ts";
import { FOR_WAREHOUSE_READERS, READERS_ONLY } from "./roles.ts";

const Direction = Type.Union(
  [Type.Literal("both"), Type.Literal("upstream"), Type.Literal("downstream")],
  {
    description: "Which side of the focused node to keep: both (default), upstream, or downstream.",
  },
);

export const lineageGet = defineCommand({
  name: "lineage.get",
  summary:
    "Traces end-to-end lineage across raw loads, staging tables, dbt models, cubes, apps, routines, and Home.",
  description: `Returns the workspace's end-to-end data lineage graph from Dagster loads and assets (when connected), Dipper Connectors staging tables, client dbt models, Cube models and views, and downstream Apps, Alerts, and Home tiles. A node a stale or failed source reaches is marked affected. Pass node to narrow the graph to one table, model, cube, or consumer; leave it out for the whole workspace. ${READERS_ONLY}`,
  guidance:
    "Use when asked where a metric, cube, or model gets its data from, or what downstream models, cubes, apps, and alerts a table change affects.",
  input: Type.Object(
    {
      node: Type.Optional(
        Type.String({
          description:
            "Optional node ID or name (such as fct_orders, orders, or stg_shopify_orders__orders) to return only its connected neighborhood.",
        }),
      ),
      direction: Type.Optional(Direction),
      hops: Type.Optional(
        Type.Integer({
          minimum: 1,
          description: "Maximum edge hops from node when node is set.",
        }),
      ),
    },
    { additionalProperties: false },
  ),
  output: LineageGraph,
  effects: "read",
  thread: true,
  ...FOR_WAREHOUSE_READERS,
  example: { node: "fct_orders" },
  run: async ({ node, direction, hops }, context) => {
    // Marked before the graph is narrowed, so a source outside the neighborhood still counts.
    const graph = markAffected(await buildLineage(context));
    if (node === undefined) {
      return { result: graph };
    }
    const focusId = findLineageNodeId(graph, node);
    if (focusId === undefined) {
      throw new CommandError("not_found", `No node named ${node} was found in lineage.`);
    }
    return { result: extractNeighborhood(graph, focusId, { direction, hops }) };
  },
});

const DAY_MS = 24 * 60 * 60 * 1000;
const ATTEMPTS = { usual: 200, most: 3000 } as const;

const BuildsInput = Type.Object(
  {
    model: Type.Optional(
      Type.String({
        minLength: 1,
        description: "Only this model, by its name or its node in lineage.get.",
      }),
    ),
    run: Type.Optional(
      Type.String({
        minLength: 1,
        description: "Only this project run, whole, by its id. since and until don't apply.",
      }),
    ),
    since: Type.Optional(
      Type.String({
        description: `The start of the window as an ISO instant, at most ${String(HISTORY_DAYS)} days back. A day before until, unset.`,
      }),
    ),
    until: Type.Optional(
      Type.String({ description: "The end of the window as an ISO instant. Now, unset." }),
    ),
    limit: Type.Optional(
      Type.Integer({
        minimum: 1,
        maximum: ATTEMPTS.most,
        description: `How many attempts to list, newest first. ${String(ATTEMPTS.usual)}, unset.`,
      }),
    ),
  },
  { additionalProperties: false },
);

function instantOf(name: string, value: string): number {
  const at = Date.parse(value);
  if (Number.isNaN(at)) {
    throw new CommandError(
      "invalid_input",
      `${name} takes an ISO instant, such as 2026-11-21T00:00:00Z.`,
    );
  }
  return at;
}

function askedOf(
  { since, until, limit = ATTEMPTS.usual, ...which }: Type.Static<typeof BuildsInput>,
  { now, timezone }: Context,
): Asked {
  const today = now().getTime();
  const end = until === undefined ? today : instantOf("until", until);
  const start = since === undefined ? end - DAY_MS : instantOf("since", since);
  if (start >= end) {
    throw new CommandError("invalid_input", "since must be before until.");
  }
  if (!withinHistory(start, today)) {
    throw new CommandError(
      "invalid_input",
      `Builds can be read at most ${String(HISTORY_DAYS)} days back. Pass run to read an older one.`,
    );
  }
  const window = { since: new Date(start).toISOString(), until: new Date(end).toISOString() };
  return { ...window, ...which, timezone, limit };
}

/** The window's runs of loads, or undefined where they can't be listed. The builds still show. */
async function loadRunsIn(
  { loads, runs, signal }: Context,
  { since, until, run }: Asked,
): Promise<LoadRuns | undefined> {
  if (loads === undefined || runs === undefined || run !== undefined) {
    return undefined;
  }
  const unlisted = ifRefused(undefined, "upstream", "not_set_up");
  const [listed, history] = await Promise.all([
    loads.list(signal).catch(unlisted),
    runs.history({ since, until }, signal).catch(unlisted),
  ]);
  if (listed === undefined || history === undefined) {
    return undefined;
  }
  const jobs = new Set(listed.map(({ name }) => name).filter((name) => name !== DBT_BUILD_JOB));
  return { ...history, runs: history.runs.filter(({ job }) => jobs.has(job)) };
}

export const lineageBuilds = defineCommand({
  name: "lineage.builds",
  summary: "Says which dbt models ran in a window of time, when, for how long, and why.",
  description: `Reads the dbt project's runs and what each did to every model: built it, failed, skipped it after a failure, or left it unchanged. A run that succeeded doesn't mean every model was built. For each model it gives how often it was built, its last successful build, its usual (median) time, and its time added up; for each run, its wait in the queue and its time on the clock apart from its models' added time. Each attempt says why the run chose the model and which loads' data it was the first to include. Unknown times and causes are left out or marked, never shown as zero. The window is the last 24 hours unless since and until say, at most ${String(HISTORY_DAYS)} days back. Pass model or run to drill in. Without Dagster, or with a toolkit that records no model results, gap says why. ${READERS_ONLY}`,
  guidance:
    "Use when asked which models ran, how often or how long a model takes, or why one was built. Pass model for one model's runs, then run for one run's models. Say a cause only when it is listed: a load that ended near a build didn't cause it unless newLoads names it.",
  input: BuildsInput,
  output: LineageBuilds,
  effects: "read",
  ...FOR_WAREHOUSE_READERS,
  example: { model: "fct_orders" },
  run: async (input, context) => {
    const asked = askedOf(input, context);
    if (context.dagster === undefined) {
      return {
        result: noHistory(asked, "This workspace has no Dagster, so no builds are recorded."),
      };
    }
    try {
      const [found, loads] = await Promise.all([
        context.dagster.builds(asked, context.signal),
        loadRunsIn(context, asked),
      ]);
      if (asked.run !== undefined && found.runs.length === 0) {
        throw new CommandError("not_found", `The dbt project has no run ${asked.run}.`);
      }
      return { result: buildHistory(found, asked, loads) };
    } catch (error) {
      if (error instanceof CommandError && error.code === "upstream") {
        return { result: noHistory(asked, error.message) };
      }
      throw error;
    }
  },
});
