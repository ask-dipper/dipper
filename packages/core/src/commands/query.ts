import { defineCommand } from "../command.ts";
import { runQuery } from "../cube/query.ts";
import { QueryInput, QueryResult, QueryToolInput } from "../cube/schema.ts";

export const queryRun = defineCommand({
  name: "query.run",
  summary: "Runs a query against the workspace's governed data.",
  example: { measures: ["sales.net_revenue"] },
  description:
    "Queries the client's governed metrics in Cube, each member named by its cube, such as orders.net_revenue. Results follow the person's groups, and days start at midnight in the client's time zone. compareDateRange, ungrouped, total, and sql extend Cube's query format; sql runs over the rows Cube returns.",
  guidance:
    "Use it for a number or two, and to read rows before you answer. Add sql when the answer needs rounding, ranks, running totals, shares of a total, or math across metrics, instead of working the numbers out yourself: Dipper can then check the numbers you quote.",
  input: QueryInput,
  toolInput: QueryToolInput,
  output: QueryResult,
  effects: "read",
  role: "viewer",
  run: async (input, context) => runQuery(input, context),
});
