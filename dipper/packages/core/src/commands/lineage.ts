// lineage.get: traces end-to-end data lineage from raw loads and Dipper Connectors staging through
// client dbt models and Cubes/views to visible Apps, Alerts, and Home.
import Type from "typebox";
import { defineCommand } from "../command.ts";
import { CommandError } from "../errors.ts";
import { buildLineage } from "../lineage/build.ts";
import { extractNeighborhood, findLineageNodeId, markAffected } from "../lineage/graph.ts";
import { LineageGraph } from "../lineage/schema.ts";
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
