// function.list, function.get, and function.run (concept/functions.md): saved Python functions over
// governed data. function.draft and function.remove are beside them (function-drafts.ts).
import Type from "typebox";
import { defineCommand, type Command, type Context } from "../command.ts";
import { mayRun, type Envelope } from "../calls/command.ts";
import { CODE_PUBLISHERS } from "../drafts/authored.ts";
import { CommandError } from "../errors.ts";
import { appFunctions, finder, findFunction } from "../apps/functions.ts";
import { runFunction } from "../functions/run.ts";
import { FunctionName, FunctionResult, FunctionRunInput } from "../functions/schema.ts";
import {
  appOf,
  builtInFunctions,
  workspaceFunctions,
  type Bundle,
  type Found,
} from "../functions/shared.ts";
import { connectionsIn, describeSource, usesOf } from "../functions/source.ts";
import { functionUserNames } from "../model-use-names.ts";
import type { Talk } from "../sandbox/converse.ts";
import { functionDraft, functionRemove } from "./function-drafts.ts";

type RunCommand = (name: string, input: unknown, context: Context) => Promise<Envelope>;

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
      description: "The connections its own source reads outside APIs through.",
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
        ...problems,
      },
    };
  },
});

/**
 * Refuses a run that would reach an outside API with code nobody published. An app's own function
 * is published by whoever edits the app, so only one everyone shares may, which a developer or an
 * admin has read. They may try a draft first.
 */
function checkConnections({ person }: Context, name: string, bundle: Bundle): void {
  if (bundle.connections.length === 0) {
    return;
  }
  const own = Object.keys(bundle.sources).find((each) => appOf(each) !== undefined);
  if (own !== undefined) {
    throw new CommandError(
      "forbidden",
      `${own} is an app's own function, which can't read from an outside API. Save it for everyone with function.draft first.`,
    );
  }
  const [draft] = bundle.drafts;
  if (draft !== undefined && !mayRun(person, CODE_PUBLISHERS)) {
    throw new CommandError(
      "forbidden",
      `${name} reads from an outside API, so until ${draft} is published only a developer or an admin can run it.`,
    );
  }
}

/** Runs the reads a function makes, as the person, and nothing else. */
function readerFor(
  run: RunCommand,
  context: Context,
  { name, bundle }: { readonly name: string; readonly bundle: Bundle },
): Talk["call"] {
  const within = context.surface;
  const { connections } = bundle;
  checkConnections(context, name, bundle);
  // Its run would wait for a place the script itself holds.
  if (within.name === "sandbox") {
    throw new CommandError(
      "invalid_input",
      connections.length > 0
        ? `${name} reads from an outside API, so run it by itself with function.run, not from a script.`
        : `${name} reads through commands, so a script calls it directly: dipper.function("${name}")(...).`,
    );
  }
  const surface = { name: "sandbox", within, readOnly: true, connections } as const;
  return async (command, input, { signal }) => run(command, input, { ...context, surface, signal });
}

/** Every function.* command. `run` is the registry's, for a function that reads as it goes. */
export function functionCommands({ run }: { readonly run: RunCommand }): Command[] {
  return [
    functionList,
    functionGet,
    defineCommand({
      name: "function.run",
      description:
        "Runs one saved Python function over rows Dipper reads as you, and returns its summary, values, and tables, labeled Not governed. Give each table a query as query.run takes it, and name columns in params as the query names them. Unfinished periods are left out, and a series with a missing period is refused.",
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
      run: async (input, context) =>
        runFunction(context, input, {
          find: finder(context, input.draft ?? false),
          readsFor: (name, bundle) => readerFor(run, context, { name, bundle }),
        }),
    }),
    functionDraft,
    functionRemove,
  ];
}
