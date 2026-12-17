// How an agent finds commands, cheapest first: one line per group, then a group's commands with a
// line each, then one command's details (concept/agent-runtime.md). Each lists only what the
// person's surface and role allow. The registry hands in its list, so this module needs no import
// of it.
import Type from "typebox";
import { defineCommand, mayRun, type Command, type Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { draft2020 } from "./json-schema.ts";
import { browsableOn, credentialAllowsWrite } from "../surface.ts";
import { componentHelp, firstSentence, opsShown, pointersShown } from "./describe-input.ts";

export type CliTaskId = "query" | "apps" | "model" | "connect" | "monitor" | "access" | "guide";

interface GroupInfo {
  readonly group: string;
  readonly about: string;
  /** Which task in `dipper --help` lists this namespace. Omitted for non-CLI groups. */
  readonly cliTask?: CliTaskId;
}

function cliTask(
  task: CliTaskId | undefined,
  entries: Readonly<Record<string, string>>,
): GroupInfo[] {
  return Object.entries(entries).map(([group, about]) => ({
    group,
    about,
    ...(task === undefined ? {} : { cliTask: task }),
  }));
}

/**
 * Authoritative metadata for every command group, in task-index order: one plain-English summary
 * for command.list and which CLI task lists the namespace in `dipper --help`.
 */
export const COMMAND_GROUPS: readonly GroupInfo[] = [
  ...cliTask("query", {
    discover: "Find the metrics and dimensions that match words in a question.",
    query: "Ask the Cube model for numbers.",
    stats: "Analyze relationships, trends, anomalies, differences, and customer groups.",
    dataset: "Run an app's datasets with input values.",
    export: "Export apps and datasets as files.",
    answer: "Show a chart or table in the chat as the answer.",
    calendar: "Read the client's week start.",
    web: "Read a web page.",
  }),
  ...cliTask("apps", {
    working: "Resume unfinished investigations from chat.",
    example: "Try a routine or alert without activating it.",
    question: "Ask or share reusable questions in Discover.",
    collection: "Start a collection, resume a private checklist and verify results.",
    request: "Ask workspace developers for a missing dependency and track the result.",
    template: "Preview a dashboard or make a private draft from a template.",
    catalogue: "Explore Discover and return to saved work in Library.",
    app: "Read apps and change their settings.",
    hub: "Read hubs, which hold apps as tabs under shared filters, and change them.",
    input: "List the values an app's input can take.",
    theme: "Read the client's theme.",
    view: "Take the person to an app or a page in the web app, and change its light or dark mode and accent color.",
    home: "Read and choose the metrics and days on the person's home page, and read each one's number.",
    pin: "List, add, and remove the person's pinned apps and hubs.",
    alert:
      "Make, change, pause, and remove the person's alerts, each a scheduled check on data that sends them a message when it turns true.",
    routine:
      "Make, change, pause, run, and remove the person's routines, scheduled prompts or skills that run in chat.",
  }),
  ...cliTask("model", {
    suggestion: "Review and decide on proposed Context notes.",
    metric: "List the metrics people can query, with their definitions.",
    segment: "Draft and remove Cube segments, reusable filters on a cube's rows.",
    cube: "List cubes, change cube settings, draft cubes and views, join cubes, and manage cube access.",
    dimension: "Read, draft, and remove Cube dimensions.",
    model: "Rename metrics, segments, dimensions, and cubes across the model and workspace.",
    lineage: "Trace how raw tables, staging tables, dbt models, cubes, apps, and alerts connect.",
    draft: "Inspect, preview, publish, and discard versioned drafts.",
    term: "List the brand's own words and what they mean.",
    event: "List, preview, publish, and remove brand events on the calendar.",
    note: "Find, write, verify, and review Context notes.",
    context: "Read and update the brand context file, context.md.",
    skill: "List, load, and write the brand's skills, its written methods for jobs it repeats.",
  }),
  ...cliTask("connect", {
    connector: "Inspect a connector and its sources in Discover.",
    source:
      "Turn data sources on or off, manage keys and tables, and draft or publish custom pipes.",
    load: "List the loads that bring each source's data into the lake, and start one.",
    lake: "Prepare a verified DuckLake copy in a bucket or back on disk.",
    warehouse: "Say which warehouse or data lake the workspace's data is in.",
    stack: "Say which Dipper and Pipelines versions run this workspace.",
    toolkit:
      "Say which Pipelines toolkit version the workspace runs and what newer versions change.",
    dbt: "Draft, check, preview, publish, and remove the client's own dbt models.",
    mart: "List dbt marts and read their definitions, SQL, and sample rows.",
  }),
  ...cliTask("monitor", {
    run: "See every run in flight and why a queued one waits, wait for a run to end, or cancel one.",
    freshness:
      "List how far each source's data is known to be complete. When the Cube model provides no coverage, no source has a time.",
    dagster: "List Dagster jobs, sensors, and assets.",
  }),
  ...cliTask("access", {
    access: "Read people, roles, and groups.",
    usage: "Read this month's AI model spend against the client's caps.",
    feedback: "File an issue with the Dipper team about a problem in Dipper.",
  }),
  ...cliTask("guide", {
    docs: "Search Dipper’s documentation and read an article with the commands you can use.",
    command: "List command groups, a group's commands, and one command's details.",
  }),
  ...cliTask(undefined, {
    token: "Make, list, and revoke personal API tokens.",
    code: "Run Python scripts over Dipper commands inside an offline sandbox.",
  }),
];

const ABOUT: ReadonlyMap<string, string> = new Map(
  COMMAND_GROUPS.map(({ group, about }) => [group, about]),
);

/** The group of a command: its name up to the first dot, or the whole name. */
export function commandGroup(name: string): string {
  return name.split(".")[0] ?? name;
}

/** The short description used when browsing commands. */
export function commandSummary({
  description,
  summary,
}: Pick<Command, "description" | "summary">): string {
  return summary ?? firstSentence(description);
}

function metadata({
  name,
  description,
  guidance,
  effects,
  role,
}: Pick<Command, "name" | "description" | "effects" | "role"> & Pick<Command, "guidance">) {
  return { name, description, ...(guidance === undefined ? {} : { guidance }), effects, role };
}

/** The command's details, including its portable input schema. */
export function describeCommand(command: Command): {
  name: string;
  description: string;
  guidance?: string;
  effects: Command["effects"];
  role: Command["role"];
  input: ReturnType<typeof draft2020>;
} {
  return {
    ...metadata(command),
    input: draft2020(command.input),
  };
}

/**
 * The command's input JSON Schema, made short the way command.describe shows it: a list of ops by
 * name (or with `op`, that op's whole schema), and any part another command describes as a pointer
 * to it.
 */
export function shortInput(
  all: readonly Command[],
  command: Command,
  op?: string,
): Record<string, unknown> {
  const inputOf = (name: string) => {
    const other = all.find((each) => each.name === name);
    return other === undefined ? undefined : draft2020(other.input);
  };
  return opsShown(command.name, pointersShown(draft2020(command.input), inputOf), op);
}

/**
 * The command's details as command.describe shows them: a list of ops by name, or with `op` that
 * op's whole schema, and a part another command describes as a pointer to it.
 */
function shortDescription(
  all: readonly Command[],
  command: Command,
  op: string | undefined,
): ReturnType<typeof describeCommand> {
  return { ...metadata(command), input: shortInput(all, command, op) };
}

export type CatalogContext = Pick<
  Context,
  | "person"
  | "surface"
  | "sources"
  | "lookups"
  | "loads"
  | "runs"
  | "histories"
  | "dagster"
  | "lakeMoves"
  | "warehouse"
> & {
  /** Developer chat has the signed-in workspace's offer, not its local adapters. */
  readonly workspaceEstimates?: boolean;
  readonly workspaceDagster?: boolean;
  readonly workspaceLakeMoves?: boolean;
};

function offersLakeMoves(context: CatalogContext): boolean {
  return (
    context.workspaceLakeMoves ??
    (context.warehouse?.kind === "ducklake" &&
      context.sources?.lakeMoves === true &&
      context.lakeMoves !== undefined &&
      context.runs !== undefined)
  );
}

/** Chat advertises configured adapters. A startable tag says nothing about permissions. */
function connected(name: string, context: CatalogContext): boolean {
  if (context.surface.name !== "chat") {
    return true;
  }
  const { workspaceDagster } = context;
  switch (commandGroup(name)) {
    case "load":
      return (
        workspaceDagster ??
        (context.loads !== undefined &&
          (!name.startsWith("load.history") || context.histories !== undefined))
      );
    case "run":
      return workspaceDagster ?? context.runs !== undefined;
    case "dagster":
      return workspaceDagster ?? context.dagster !== undefined;
    default:
      return true;
  }
}

/** The commands this person may run from this surface. */
export function availableCommands(all: readonly Command[], context: CatalogContext): Command[] {
  const { surface, person, sources, lookups, workspaceEstimates } = context;
  const estimates = workspaceEstimates ?? (sources?.estimates === true && lookups !== undefined);
  return all.filter(
    (command) =>
      browsableOn(surface, command) &&
      mayRun(person, command) &&
      connected(command.name, context) &&
      (!command.name.startsWith("lake.") || offersLakeMoves(context)) &&
      (command.name !== "source.table.estimate" || estimates) &&
      (command.effects === "read" || credentialAllowsWrite(surface)),
  );
}

/** Each group the person can use, with one line about it, in the order commands are listed. */
export function commandGroups(
  all: readonly Command[],
  context: Context,
): { group: string; about: string }[] {
  const groups = [
    ...new Set(availableCommands(all, context).map((command) => commandGroup(command.name))),
  ];
  return groups.map((group) => ({ group, about: ABOUT.get(group) ?? `The ${group} commands.` }));
}

/** Every command the person may run from this surface, each with the first sentence about it. */
export function commandLines(
  all: readonly Command[],
  context: CatalogContext,
): { name: string; about: string }[] {
  return availableCommands(all, context).map((command) => ({
    name: command.name,
    about: commandSummary(command),
  }));
}

const Group = Type.String({
  pattern: "^[a-z][a-z_]*$",
  description: "A group, such as app. Leave it out to list the groups.",
});

const DescribeInput = Type.Object(
  {
    name: Type.String({ minLength: 1, description: "The command, such as app.get." }),
    type: Type.Optional(
      Type.String({
        description:
          "For app.edit component.add or component.update, list this component type's fields, such as table.",
      }),
    ),
    field: Type.Optional(
      Type.String({ description: "With type, show just this field's settings, such as cells." }),
    ),
    op: Type.Optional(
      Type.String({
        minLength: 1,
        description:
          "One op of a command whose input is a list of ops, such as component.add of app.edit: gives that op's whole schema.",
      }),
    ),
  },
  { additionalProperties: false },
);

/** command.list and command.describe over the registry's commands. */
export function catalogCommands(all: () => readonly Command[]): Command[] {
  const list = defineCommand({
    name: "command.list",
    description:
      "Lists the command groups you can use, one line each. With a group, lists its commands, each with its name and one line about it. command.describe gives one command's details.",
    input: Type.Object({ group: Type.Optional(Group) }, { additionalProperties: false }),
    output: Type.Object({
      groups: Type.Optional(
        Type.Array(Type.Object({ group: Type.String(), about: Type.String() })),
      ),
      commands: Type.Optional(
        Type.Array(Type.Object({ name: Type.String(), about: Type.String() })),
      ),
    }),
    effects: "read",
    role: "viewer",
    run: async ({ group }, context) => {
      if (group === undefined) {
        return Promise.resolve({ result: { groups: commandGroups(all(), context) } });
      }
      const commands = commandLines(all(), context).filter(
        ({ name }) => commandGroup(name) === group,
      );
      if (commands.length === 0) {
        throw new CommandError("not_found", `There is no command group named ${group}.`);
      }
      return Promise.resolve({ result: { commands } });
    },
  });
  const describe = defineCommand({
    name: "command.describe",
    description:
      "Describes one command: what it does, when to use it over a command like it, whether it reads or writes, the lowest role that may run it, and the JSON Schema 2020-12 of its input. A command whose input is a list of ops, such as app.edit, lists its ops by name with a line each: give op for one op's fields. For app.edit component.add or component.update, give type to list its fields and field for one setting's schema instead of the whole input.",
    input: DescribeInput,
    output: Type.Object({
      name: Type.String(),
      description: Type.String(),
      guidance: Type.Optional(Type.String()),
      effects: Type.String(),
      role: Type.String(),
      input: Type.Optional(Type.Unknown()),
      component: Type.Optional(Type.Unknown()),
    }),
    effects: "read",
    role: "viewer",
    run: async ({ name, op, type, field }, context) => {
      const command = availableCommands(all(), context).find((each) => each.name === name);
      if (command === undefined) {
        throw new CommandError("not_found", `There is no command named ${name} that you can run.`);
      }
      if (type !== undefined || field !== undefined) {
        const component = componentHelp(name, op, type, field);
        return Promise.resolve({ result: { ...metadata(command), component } });
      }
      return Promise.resolve({ result: shortDescription(all(), command, op) });
    },
  });
  return [list, describe];
}
