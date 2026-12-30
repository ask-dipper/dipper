// function.list, function.get, and function.run (concept/functions.md): saved Python functions over
// governed data. The rest of function.* is beside them (function-drafts.ts, function-apply.ts).
import Type from "typebox";
import { defineCommand, type Command, type Context } from "../command.ts";
import { appFunctions, bundleOf, findFunction } from "../apps/functions.ts";
import { CommandError } from "../errors.ts";
import { codeName } from "../functions/code.ts";
import { FunctionName, FunctionResult, FunctionRunInput } from "../functions/schema.ts";
import { builtInFunctions, workspaceFunctions, type Found } from "../functions/shared.ts";
import { connectionsIn, describeSource, serversIn, usesOf } from "../functions/source.ts";
import { functionUserNames } from "../model-use-names.ts";
import { functionApply } from "./function-apply.ts";
import { functionApprovalList, functionApprovalRevoke } from "./function-approvals.ts";
import { functionDraft, functionRemove } from "./function-drafts.ts";
import { runDry, type RunCommand } from "./function-run.ts";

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

/** Names the function's code with all it uses, or undefined when something it uses is gone. */
async function codeOf(context: Context, found: Found): Promise<string | undefined> {
  try {
    return codeName((await bundleOf(context, found)).sources);
  } catch (error) {
    if (error instanceof CommandError) {
      return undefined;
    }
    throw error;
  }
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
    code: Type.Optional(
      Type.String({
        description:
          "Names its code as it is now, with all it uses, for a routine that runs function.apply. function.run gives the same in changes.code.",
      }),
    ),
    problems: Problems,
  }),
  effects: "read",
  mcp: "analyst",
  role: "viewer",
  example: { name: "builtins.stats.trend" },
  run: async ({ name }, context) => {
    const saved = await findFunction(context, name);
    const { source } = saved;
    const found = describeSource(source);
    const problems = "problems" in found ? { problems: found.problems } : {};
    const { description, signature } =
      "problems" in found ? { description: "", signature: "" } : found;
    const [usedBy, code] = await Promise.all([
      functionUserNames(context, name),
      codeOf(context, saved),
    ]);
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
        ...(code === undefined ? {} : { code }),
        ...problems,
      },
    };
  },
});

/** Every function.* command. `run` is the registry's, for a function that reads as it goes. */
export function functionCommands({ run }: { readonly run: RunCommand }): Command[] {
  return [
    functionList,
    functionGet,
    defineCommand({
      name: "function.run",
      description:
        "Runs one saved Python function over rows Dipper reads as you, and returns its summary, values, and tables, labeled Custom calculation. Give each table a query as query.run takes it, and name columns in params as the query names them. Unfinished periods are left out, and a series with a missing period is refused. One that makes changes in another tool makes none here: they are listed under changes, for function.apply, up to where it needs a reply to one.",
      guidance:
        "Use for a question a query alone can't answer: a trend, unusual periods, whether groups differ, what explains a change, or customer groups. Read function.list first for the names and arguments.",
      input: FunctionRunInput,
      output: FunctionResult,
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
      run: async (input, context) => {
        const { result, asOf } = await runDry(run, context, input);
        return { result, asOf };
      },
    }),
    functionApply(run),
    functionApprovalList,
    functionApprovalRevoke,
    functionDraft,
    functionRemove,
  ];
}
