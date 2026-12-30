// function.list, function.get, and function.run (concept/functions.md): saved Python functions over
// governed data. The rest of function.* is beside them (function-drafts.ts, function-apply.ts).
import Type from "typebox";
import { defineCommand, type Command, type Commands } from "../command.ts";
import { appFunctions, findFunction } from "../apps/functions.ts";
import { runApart, runsApart } from "./run-apart.ts";
import {
  FunctionName,
  FunctionResult,
  FunctionRunInput,
  StartedFunction,
} from "../functions/schema.ts";
import { builtInFunctions, workspaceFunctions, type Found } from "../functions/shared.ts";
import { connectionsIn, describeSource, serversIn, usesOf } from "../functions/source.ts";
import { functionUserNames } from "../model-use-names.ts";
import { functionApply } from "./function-apply.ts";
import { functionApprovalList, functionApprovalRevoke } from "./function-approvals.ts";
import { functionDraft, functionRemove } from "./function-drafts.ts";
import { runDry } from "./function-run.ts";
import { withPastLimit } from "../past-limit.ts";

const Problems = Type.Optional(
  Type.Array(Type.String(), { description: "Why it can't run, when its file is wrong." }),
);

const Listed = Type.Object({
  name: Type.String(),
  summary: Type.String(),
  signature: Type.String({ description: "How to call it, with each argument's type." }),
  problems: Problems,
});

function listed({ name, source }: Found): Type.Static<typeof Listed> {
  const found = describeSource(source);
  return "problems" in found
    ? { name, summary: "", signature: "", problems: found.problems }
    : { name, summary: found.summary, signature: found.signature };
}

const functionList = defineCommand({
  name: "function.list",
  description:
    "Lists the Python functions you can run with function.run: those Dipper ships, such as builtins.stats.trend, and those saved for everyone here. Name an app to see its own too.",
  input: Type.Object({ app: Type.Optional(Type.String()) }, { additionalProperties: false }),
  output: Type.Array(Listed),
  effects: "read",
  mcp: "analyst",
  role: "viewer",
  run: async ({ app }, context) => {
    const lists = await Promise.all([
      builtInFunctions(),
      workspaceFunctions(context.repoDir),
      ...(app === undefined ? [] : [appFunctions(context, app)]),
    ]);
    return { result: lists.flat().map(listed) };
  },
});

const functionGet = defineCommand({
  name: "function.get",
  description:
    "Returns one function: what it does, how to call it, its Python source, and what it uses and is used by. A built-in's source is there to read and copy into one of your own.",
  input: Type.Object({ name: FunctionName }, { additionalProperties: false }),
  output: Type.Object({
    name: Type.String(),
    description: Type.String(),
    signature: Type.String(),
    source: Type.String(),
    uses: Type.Array(Type.String()),
    usedBy: Type.Array(Type.String()),
    connections: Type.Array(Type.String(), {
      description: "The connections its own source reaches outside APIs through.",
    }),
    servers: Type.Array(Type.String(), {
      description: "The MCP servers its own source uses, as whoever runs it.",
    }),
    problems: Problems,
  }),
  effects: "read",
  mcp: "analyst",
  role: "viewer",
  example: { name: "builtins.stats.trend" },
  run: async ({ name }, context) => {
    const { source } = await findFunction(context, name);
    const found = describeSource(source);
    const problems = "problems" in found ? { problems: found.problems } : {};
    const { description, signature } =
      "problems" in found ? { description: "", signature: "" } : found;
    const usedBy = await functionUserNames(context, name);
    return {
      result: {
        name,
        description,
        signature,
        source,
        uses: usesOf(source),
        usedBy,
        connections: connectionsIn(source),
        servers: serversIn(source),
        ...problems,
      },
    };
  },
});

/** Every function.* command. `run` is the registry's, for a function that reads as it goes. */
export function functionCommands(commands: Commands): Command[] {
  const { run } = commands;
  return [
    functionList,
    functionGet,
    defineCommand({
      name: "function.run",
      description:
        "Runs one saved Python function over rows Dipper reads as you, and returns its summary, values, and tables, labeled Custom calculation. Give each table a query as query.run takes it, and name columns in params as the query names them. Unfinished periods are left out, and a series with a missing period is refused. One that makes changes in another tool makes none here: they are listed under changes, for function.apply, up to where it needs a reply to one. One that takes longer than 20 seconds goes on by itself for up to 10 minutes and gives its run instead: run.get has the result once it ends, and run.cancel stops it.",
      guidance:
        "Use for a question a query alone can't answer: a trend, unusual periods, whether groups differ, what explains a change, or customer groups. Read function.list first for the names and arguments. When it gives a run, don't run it again. Dipper's chat follows it: say it is running and end your turn. Elsewhere, wait with run.wait.",
      input: FunctionRunInput,
      output: Type.Union([FunctionResult, StartedFunction]),
      starts: "run",
      effects: "read",
      mcp: "analyst",
      role: "viewer",
      example: {
        name: "builtins.stats.trend",
        tables: {
          data: {
            query: {
              measures: ["orders.net_revenue"],
              timeDimensions: [
                {
                  dimension: "orders.ordered_at",
                  granularity: "week",
                  dateRange: ["2026-01-05", "2026-06-28"],
                },
              ],
            },
          },
        },
        params: { value: "orders.net_revenue", time: "orders.ordered_at.week" },
      },
      run: async (input, asked) =>
        withPastLimit(asked, input.pastLimit, async (context) => {
          if (runsApart(context)) {
            return runApart(context, commands, { command: "function.run", input }, FunctionResult);
          }
          const { result, asOf } = await runDry(run, context, input);
          return { result, asOf };
        }),
    }),
    functionApply(commands),
    functionApprovalList,
    functionApprovalRevoke,
    functionDraft,
    functionRemove,
  ];
}
