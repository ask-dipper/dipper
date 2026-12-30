import { defineCommand } from "../command.ts";
import { runQuery } from "../query/run.ts";
import { QueryResult } from "../cube/schema.ts";
import { QueryRunInput, QueryRunToolInput } from "../query/input.ts";
import { withPastLimit } from "../past-limit.ts";

export const queryRun = defineCommand({
  name: "query.run",
  summary: "Runs a query against the workspace's governed data.",
  example: { measures: ["sales.net_revenue"] },
  description:
    "Queries the client's governed metrics in Cube, each member named by its cube, such as orders.net_revenue. Results follow the person's groups, and days start at midnight in the client's time zone. Options include compareDateRange, ungrouped, total, and sql. SQL runs on the rows Cube returns. For multiple periods use one query, e.g. timeDimensions: [{dimension: 'orders.ordered_at', compareDateRange: ['last month', 'this month']}]. Each row includes compareDateRange. A date filter alone adds no date column; set granularity to group by time.",
  guidance:
    "Use discovered names. Group metrics with a common date; use separate queries for incompatible cubes. Put compareDateRange inside one time dimension instead of dateRange, never at the root. Get totals without sql. For movers, ranks or calculations, use sql over result to return just the answers, not rows to calculate by hand.",
  input: QueryRunInput,
  toolInput: QueryRunToolInput,
  output: QueryResult,
  effects: "read",
  mcp: "analyst",
  thread: true,
  role: "viewer",
  run: async ({ pastLimit: accepted, ...input }, context) =>
    withPastLimit(context, accepted, async (as) => runQuery(input, as)),
});
