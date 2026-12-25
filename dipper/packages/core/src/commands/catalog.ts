// How an agent finds commands, cheapest first: one line per group, then a group's commands with a
// line each, then one command's details (concept/agent-runtime.md). Each lists only what the
// person's surface and role allow. The registry hands in its list, so this module needs no import
// of it.
import Type, { IsObject } from "typebox";
import { defineCommand, type Command, type Context } from "../command.ts";
import { mayRun } from "../kernel/command.ts";
import { agentGuidesFor } from "../guide/agent.ts";
import { CommandError } from "../errors.ts";
import { RemoteCommand as CommandDetails } from "../hosts/catalog.ts";
import { draft2020 } from "./json-schema.ts";
import { browsableOn, connectionOf, credentialAllowsWrite, offersLoads } from "../surface.ts";
import { componentHelp, firstSentence, opsShown, pointersShown } from "./describe-input.ts";

export type HelpTopic = "query" | "apps" | "model" | "connect" | "monitor" | "access" | "guide";

interface GroupInfo {
  readonly group: string;
  readonly about: string;
  /** Which topic in `dipper --help` lists this namespace. Omitted for non-CLI groups. */
  readonly helpTopic?: HelpTopic;
}

function helpTopic(
  topic: HelpTopic | undefined,
  entries: Readonly<Record<string, string>>,
): GroupInfo[] {
  return Object.entries(entries).map(([group, about]) => ({
    group,
    about,
    ...(topic === undefined ? {} : { helpTopic: topic }),
  }));
}

/**
 * Authoritative metadata for every command group, in topic order: one plain-English summary
 * for command.list and which CLI topic lists the namespace in `dipper --help`.
 */
export const COMMAND_GROUPS: readonly GroupInfo[] = [
  ...helpTopic("query", {
    discover: "Find the metrics and dimensions that match words in a question.",
    query: "Ask the Cube model for numbers.",
    function:
      "Run Python functions over governed data, from trends to customer groups, and save your own.",
    dataset: "Run an app's datasets with input values.",
    export: "Export apps and datasets as files.",
    answer: "Show a chart or table in the chat as the answer.",
    conversation:
      "Ask Dipper and read its replies: start, continue, stop, and remove your chats, answer what it asks, and rate or save its answers.",
    calendar: "Read the client's week start.",
    web: "Read a web page.",
  }),
  ...helpTopic("apps", {
    app: "Read apps and change their settings.",
    component:
      "List the components everyone here can put in an app, and save one from an app's own code.",
    hub: "Read hubs, which hold apps as tabs under shared filters, and change them.",
    input: "List the values an app's input can take.",
    theme: "Read the workspace's chart colors, and change them.",
    view: "Take the person to an app or a page in the web app, and change its light or dark mode and accent color.",
    home: "Arrange the person's Home: add, move, resize and remove its widgets, shortcuts and folders, change its wallpaper, and choose its metrics and days.",
    pin: "List, add, and remove the person's pinned apps and hubs.",
    alert:
      "Make, change, pause, run, and remove the person's alerts, each a scheduled check on data that sends them a message when it turns true.",
    routine:
      "Make, change, pause, run, and remove the person's routines, scheduled prompts or skills that run in chat.",
  }),
  ...helpTopic("model", {
    metric: "List the metrics people can query, with their definitions.",
    segment: "Draft and remove Cube segments, reusable filters on a cube's rows.",
    cube: "List cubes, change cube settings, draft cubes and views, review columns for personal data, join cubes, and manage cube access.",
    dimension: "Read, draft, and remove Cube dimensions.",
    model: "Rename metrics, segments, dimensions, and cubes across the model and workspace.",
    lineage: "Trace how raw tables, staging tables, dbt models, cubes, apps, and alerts connect.",
    draft: "Inspect, preview, publish, and discard versioned drafts.",
    term: "List the brand's own words and what they mean.",
    event: "List, preview, publish, and remove brand events on the calendar.",
    context: "Read and update the brand context file, context.md.",
    workspace: "Check the workspace's own files for problems.",
    skill: "List, load, and write the brand's skills, its written methods for jobs it repeats.",
  }),
  ...helpTopic("connect", {
    source:
      "Turn data sources on or off, manage keys and tables, and draft or publish custom pipes.",
    load: "List the loads that bring each source's data into the lake, and start one.",
    mcp: "Use the tools of outside MCP servers the workspace added, such as a helpdesk or a mailbox, and set what those tools may do.",
    lake: "Prepare a verified DuckLake copy in a bucket or back on disk.",
    warehouse: "Say which warehouse or data lake the workspace's data is in.",
    stack:
      "Say which app and connector library versions run this workspace and which features are set up, and update its database.",
    toolkit:
      "Say which Dipper Connectors version the workspace runs and what newer versions change.",
    dbt: "Draft, check, preview, publish, and remove the client's own dbt models, and change its macros, tests, and project settings.",
    mart: "List dbt marts and read their definitions, SQL, and sample rows.",
  }),
  ...helpTopic("monitor", {
    run: "See every run in flight and why a queued one waits, wait for a run to end, or cancel one.",
    freshness:
      "List how far each source's data is known to be complete. When the Cube model provides no coverage, no source has a time.",
    dagster: "List Dagster jobs, sensors, and assets.",
    schedule: "See the work Dipper starts by itself, and make one of its scheduled passes now.",
  }),
  ...helpTopic("access", {
    whoami: "Say who you are to Dipper and what you may do.",
    settings: "Read and change every setting of the workspace.",
    access: "Read people, roles, and groups.",
    person: "Change your own name.",
    token: "Make, list, and revoke personal API tokens.",
    connection: "List and disconnect the apps that act as you, such as Claude.",
    session: "List where you are signed in, and sign a browser or CLI out.",
    ai: "Read and choose the AI models the workspace uses, and manage their providers.",
    usage: "Read this month's AI model spend, set where it stops, and see how much Dipper is used.",
    feedback: "File an issue with the Dipper team about a problem in Dipper.",
  }),
  ...helpTopic("guide", {
    guide: "Find and read Dipper’s instructions for agents doing a task.",
    docs: "Search Dipper’s documentation and read an article with the commands you can use.",
    command: "List command groups, a group's commands, and one command's details.",
  }),
  ...helpTopic(undefined, {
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
  starts,
}: Pick<Command, "name" | "description" | "guidance" | "effects" | "role" | "starts">) {
  return {
    name,
    description,
    ...(guidance === undefined ? {} : { guidance }),
    effects,
    role,
    ...(starts === undefined ? {} : { starts }),
  };
}

/** The command's details, including its portable input schema. */
export function describeCommand(command: Command): {
  name: string;
  description: string;
  guidance?: string;
  effects: Command["effects"];
  role: Command["role"];
  starts?: "run";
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

export type CatalogContext = Pick<
  Context,
  | "person"
  | "surface"
  | "sources"
  | "loads"
  | "runs"
  | "histories"
  | "dagster"
  | "lakeMoves"
  | "warehouse"
  | "sandbox"
  | "dbtChecks"
  | "pipeChecks"
  | "drops"
  | "webUrl"
> & {
  /** Developer chat has the signed-in workspace's offer, not its local adapters. */
  readonly workspaceDagster?: boolean;
  readonly workspaceLakeMoves?: boolean;
  readonly workspaceSandbox?: boolean;
};

function offersLakeMoves(context: CatalogContext): boolean {
  return (
    context.workspaceLakeMoves ??
    (context.warehouse?.kind === "ducklake" &&
      context.sources !== undefined &&
      context.lakeMoves !== undefined &&
      context.runs !== undefined)
  );
}

type Ready = (context: CatalogContext) => boolean;

const sandbox: Ready = ({ workspaceSandbox, sandbox: local }) =>
  workspaceSandbox ?? local !== undefined;
const dbtChecks: Ready = ({ workspaceDagster, dbtChecks: checks }) =>
  workspaceDagster ?? checks !== undefined;
const anyChecks: Ready = ({ workspaceDagster, dbtChecks: checks, pipeChecks }) =>
  workspaceDagster ?? (checks !== undefined || pipeChecks !== undefined);
const browser: Ready = ({ surface, webUrl }) =>
  connectionOf(surface).name !== "mcp" || webUrl !== undefined;

/** What a command, or every command of a group, needs the workspace to have configured. */
const NEEDS: ReadonlyMap<string, Ready> = new Map([
  ["function.run", sandbox],
  ["function.draft", sandbox],
  ["code.run", sandbox],
  ["code.read", sandbox],
  ["source.pipe.test", sandbox],
  ["app.python.run", sandbox],
  ["dbt.draft", dbtChecks],
  ["dbt.edit", dbtChecks],
  ["dbt.snapshot.draft", dbtChecks],
  ["dbt.snapshot.edit", dbtChecks],
  ["dbt.seed.draft", dbtChecks],
  ["dbt.seed.edit", dbtChecks],
  ["dbt.project.edit", dbtChecks],
  ["dbt.cleanup", ({ workspaceDagster, drops }) => workspaceDagster ?? drops !== undefined],
  ["draft.check", anyChecks],
  ["draft.check.get", anyChecks],
  ["load", offersLoads],
  ["run", ({ workspaceDagster, runs }) => workspaceDagster ?? runs !== undefined],
  ["dagster", ({ workspaceDagster, dagster }) => workspaceDagster ?? dagster !== undefined],
  ["lake", offersLakeMoves],
  ["view.screenshot", browser],
  ["app.custom.interact", browser],
  ["app.custom.test", browser],
]);

/** Advertise only commands whose backing runtime integration is configured on this workspace. */
function connected(name: string, context: CatalogContext): boolean {
  if (
    name.startsWith("load.history") &&
    context.workspaceDagster !== true &&
    context.histories === undefined
  ) {
    return false;
  }
  const ready = NEEDS.get(name) ?? NEEDS.get(commandGroup(name));
  return ready?.(context) ?? true;
}

/**
 * The commands this person may run from this surface. A script that only reads still learns of the
 * writes its connection may make outside it.
 */
export function availableCommands(all: readonly Command[], context: CatalogContext): Command[] {
  const { surface, person } = context;
  return all.filter(
    (command) =>
      browsableOn(surface, command) &&
      mayRun(person, command) &&
      connected(command.name, context) &&
      (command.effects === "read" || credentialAllowsWrite(connectionOf(surface))),
  );
}

function groupSummary(group: string, names: ReadonlySet<string>): string {
  if (group === "mart") {
    return names.has("mart.rows")
      ? "List dbt marts and read their definitions, SQL, and sample rows."
      : "List dbt marts and read their definitions and SQL. Use warehouse.query for sample rows.";
  }
  if (group === "warehouse") {
    return names.has("warehouse.catalog") || names.has("warehouse.query")
      ? "Read warehouse info, inspect catalog tables and columns, and run read-only SQL queries."
      : "Say which warehouse or data lake the workspace's data is in.";
  }
  if (group === "view" && !names.has("view.set")) {
    return names.has("view.screenshot")
      ? "Open links to apps or pages in Dipper's web app, and take screenshots of apps and custom app drafts."
      : "Open links to apps or pages in Dipper's web app.";
  }
  return ABOUT.get(group) ?? `The ${group} commands.`;
}

/** Each group the person can use, with one line about it, in the order commands are listed. */
function commandGroups(
  all: readonly Command[],
  context: Context,
): { group: string; about: string }[] {
  const available = availableCommands(all, context);
  const names = new Set(available.map(({ name }) => name));
  const groups = [...new Set(available.map((command) => commandGroup(command.name)))];
  return groups.map((group) => ({ group, about: groupSummary(group, names) }));
}

const Group = Type.String({
  pattern: "^[a-z][a-z_]*$",
  description: "A group, such as app. Leave it out to list the groups.",
});

const DescribeInput = Type.Object(
  {
    name: Type.Optional(
      Type.String({ minLength: 1, description: "The command, such as app.get." }),
    ),
    names: Type.Optional(
      Type.Array(Type.String({ minLength: 1 }), {
        minItems: 1,
        maxItems: 20,
        description:
          "Several commands to describe in one call, such as [app.get, dataset.run]. Give name or names, not both.",
      }),
    ),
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

const BatchDetails = Type.Object({
  commands: Type.Array(CommandDetails),
  missing: Type.Optional(Type.Array(Type.String())),
});

const ListOutput = Type.Object({
  groups: Type.Optional(Type.Array(Type.Object({ group: Type.String(), about: Type.String() }))),
  commands: Type.Optional(
    Type.Array(
      Type.Object({
        name: Type.String(),
        about: Type.String(),
        effects: Type.Optional(Type.String()),
        required: Type.Optional(Type.Array(Type.String())),
        role: Type.Optional(Type.String()),
        input: Type.Optional(Type.Unknown()),
      }),
    ),
  ),
});

function requiredKeysOf(command: Command): string[] {
  if (!IsObject(command.input)) {
    return [];
  }
  return Array.isArray(command.input.required) ? [...command.input.required] : [];
}

/**
 * Formats available commands as a compact grouped index for MCP server instructions, marking
 * write commands with `[w]` and listing required input keys in parentheses. An index longer than
 * `limit` characters names only the groups, for command.list to open.
 */
export function compactCommandIndex(
  commands: readonly Command[],
  exclude: ReadonlySet<string> = new Set(),
  limit = Number.POSITIVE_INFINITY,
): string {
  const hidden = new Set([...exclude, "command.list", "command.describe"]);
  const shown = commands.filter(({ name }) => !hidden.has(name));
  const entry = (command: Command): string => {
    const required = requiredKeysOf(command);
    const tag = command.effects === "write" ? "[w]" : "";
    return `${command.name}${tag}${required.length === 0 ? "" : `(${required.join(", ")})`}`;
  };
  const groups = Map.groupBy(shown, ({ name }) => commandGroup(name));
  const index = [...groups]
    .map(([group, each]) => `${group}: ${each.map(entry).join(", ")}`)
    .join("\n");
  return index.length <= limit
    ? index
    : `Command groups, which command.list opens: ${[...groups.keys()].join(", ")}`;
}

function listGroupCommands(
  all: readonly Command[],
  group: string,
  includeInput: boolean,
  context: Context,
) {
  const matched = availableCommands(all, context).filter(
    ({ name }) => commandGroup(name) === group,
  );
  if (matched.length === 0) {
    throw new CommandError("not_found", `There is no command group named ${group}.`);
  }
  return matched.map((command) => {
    const required = requiredKeysOf(command);
    return {
      name: command.name,
      about: commandSummary(command),
      effects: command.effects,
      ...(required.length === 0 ? {} : { required }),
      ...(includeInput ? { role: command.role, input: shortInput(all, command) } : {}),
    };
  });
}

function commandList(all: () => readonly Command[]): Command {
  return defineCommand({
    name: "command.list",
    description:
      "Lists the command groups you can use, one line each. With a group, lists its commands, each with its name and one line about it. Pass includeInput: true with a group to include each command's compact input schema, effects, and role. command.describe gives one or more commands' details.",
    input: Type.Object(
      {
        group: Type.Optional(Group),
        includeInput: Type.Optional(
          Type.Boolean({
            description:
              "With group, include each command's compact input JSON Schema, effects, and role so you don't need a follow-up command.describe call for each one.",
          }),
        ),
      },
      { additionalProperties: false },
    ),
    output: ListOutput,
    effects: "read",
    mcp: "analyst",
    role: "viewer",
    run: async ({ group, includeInput }, context) => {
      if (group === undefined) {
        if (includeInput === true) {
          throw new CommandError("invalid_input", "Pass group with includeInput.");
        }
        return Promise.resolve({ result: { groups: commandGroups(all(), context) } });
      }
      return Promise.resolve({
        result: { commands: listGroupCommands(all(), group, includeInput === true, context) },
      });
    },
  });
}

/** A command's details with the agent guides that name it, when any does. */
function withGuides<T extends { readonly name: string }>(
  details: T,
  available: readonly { readonly name: string; readonly commands: readonly string[] }[],
) {
  const guides = available
    .filter(({ commands }) => commands.includes(details.name))
    .map(({ name }) => name);
  return guides.length === 0 ? details : { ...details, guides };
}

async function describeBatch(all: readonly Command[], names: readonly string[], context: Context) {
  const available = availableCommands(all, context);
  const guides = await agentGuidesFor(context);
  const commands = [];
  const missing: string[] = [];
  for (const name of new Set(names)) {
    const command = available.find((each) => each.name === name);
    if (command === undefined) {
      missing.push(name);
      continue;
    }
    commands.push(withGuides({ ...metadata(command), input: shortInput(all, command) }, guides));
  }
  return missing.length === 0 ? { commands } : { commands, missing };
}

async function describeSingle(
  all: readonly Command[],
  {
    name,
    op,
    type,
    field,
  }: { name: string } & Partial<Record<"op" | "type" | "field", string | undefined>>,
  context: Context,
) {
  const command = availableCommands(all, context).find((each) => each.name === name);
  if (command === undefined) {
    throw new CommandError("not_found", `There is no command named ${name} that you can run.`);
  }
  const details =
    type !== undefined || field !== undefined
      ? { ...metadata(command), component: componentHelp(name, op, type, field) }
      : { ...metadata(command), input: shortInput(all, command, op) };
  return withGuides(details, await agentGuidesFor(context));
}

/** command.list and command.describe over the registry's commands. */
export function catalogCommands(all: () => readonly Command[]): Command[] {
  const describe = defineCommand({
    name: "command.describe",
    description:
      "Describes one command (with name) or several commands in one call (with names): what each does, when to use it over a command like it, whether it reads or writes, the lowest role that may run it, the JSON Schema 2020-12 of its input and related agent guides to read with guide.get. A command whose input is a list of ops, such as app.edit, lists its ops by name with a line each: give op for one op's fields. For app.edit component.add or component.update, give type to list its fields and field for one setting's schema instead of the whole input.",
    input: DescribeInput,
    output: Type.Union([CommandDetails, BatchDetails]),
    effects: "read",
    mcp: "analyst",
    role: "viewer",
    run: async ({ name, names, op, type, field }, context) => {
      if (name !== undefined && names !== undefined) {
        throw new CommandError("invalid_input", "Give name or names, not both.");
      }
      if (names !== undefined) {
        if (op !== undefined || type !== undefined || field !== undefined) {
          throw new CommandError("invalid_input", "Use op, type, or field only with name.");
        }
        return { result: await describeBatch(all(), names, context) };
      }
      if (name === undefined) {
        throw new CommandError("invalid_input", "Give name or names to describe.");
      }
      return { result: await describeSingle(all(), { name, op, type, field }, context) };
    },
  });
  return [commandList(all), describe];
}
