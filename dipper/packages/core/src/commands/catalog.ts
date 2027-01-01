// How an agent finds commands, cheapest first: one line per group, then a group's commands with a
// line each, then one command's details (concept/agent-runtime.md). Each lists only what the
// person's surface and role allow. The registry hands in its list, so this module needs no import
// of it.
import { firstSentence } from "../listed.ts";
import Type, { IsObject } from "typebox";
import { defineCommand, type Command, type Context } from "../command.ts";
import { mayRun, resultOf, whyNotTheirs } from "../calls/command.ts";
import { CommandError } from "../errors.ts";
import { said } from "../failure-words.ts";
import { sandboxUnavailableError } from "../sandbox/unavailable.ts";
import { RemoteCommand as CommandDetails } from "../hosts/catalog.ts";
import { draft2020 } from "./json-schema.ts";
import { browsableOn, connectionOf, credentialAllowsWrite, offersLoads } from "../surface.ts";
import { componentHelp, opsShown, pointersShown } from "./describe-input.ts";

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
    hub: "Read hubs, which hold apps as tabs under shared filters, and change them.",
    input: "List the values an app's input can take.",
    theme: "Read the workspace's chart colors, and change them.",
    view: "Open links to apps or pages in Dipper's web app.",
    home: "Arrange the person's Home: add, move, resize and remove its widgets, shortcuts and folders, change its wallpaper, and choose its metrics and days.",
    pin: "List, add, and remove the person's pinned apps and hubs.",
    routine:
      "Make, change, pause, run, and remove what Dipper does for the person by itself: alerts, which check data and tell them when something turns true, and prompts, skills or tasks on a schedule, at one time or on such a check.",
  }),
  ...helpTopic("model", {
    metric: "List the metrics people can query, with their definitions.",
    segment: "Draft and remove Cube segments, reusable filters on a cube's rows.",
    cube: "List cubes, change cube settings, draft cubes and views, review columns for personal data, join cubes, and manage cube access.",
    dimension: "Read, draft, and remove Cube dimensions.",
    model: "Rename metrics, segments, dimensions, and cubes across the model and workspace.",
    lineage: "Trace how raw tables, staging tables, dbt models, cubes, apps, and routines connect.",
    draft: "Inspect, preview, publish, and discard versioned drafts.",
    event: "List, preview, publish, and remove brand events on the calendar.",
    context: "Search and open documents, see what changed and check what Dipper always reads.",
    note: "Write down what a word means here, or what someone observed or decided and why, publish it, and read it back.",
    workspace: "Check the workspace's own files for problems.",
    skill: "List, load, and write the brand's skills, its written methods for jobs it repeats.",
  }),
  ...helpTopic("connect", {
    source:
      "Turn data sources on or off, manage keys and tables, and draft or publish custom pipes.",
    load: "List the loads that bring each source's data into the warehouse, and start one.",
    mcp: "Use the tools of outside MCP servers the workspace added, such as a helpdesk or a mailbox, and set what those tools may do.",
    connection:
      "List the outside APIs that functions can reach, look at what one returns, save or remove its key, and see what was changed through one.",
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
    connected_app: "List and disconnect the apps that act as you, such as Claude.",
    session: "List where you are signed in, and sign a browser or CLI out.",
    ai: "Read and choose the AI models the workspace uses, and manage their providers.",
    usage: "Read this month's AI model spend, set where it stops, and see how much Dipper is used.",
    feedback: "File an issue with the Dipper team about a problem in Dipper.",
  }),
  ...helpTopic("guide", {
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
  summary,
  guidance,
  effects,
  role,
  admin,
  support,
  orAdmin,
  orSupport,
  orWarehouse,
  starts,
  example,
}: Pick<
  Command,
  | "name"
  | "description"
  | "summary"
  | "guidance"
  | "effects"
  | "role"
  | "admin"
  | "support"
  | "orAdmin"
  | "orSupport"
  | "orWarehouse"
  | "starts"
  | "example"
>) {
  return {
    name,
    description,
    ...(summary === undefined ? {} : { summary }),
    ...(guidance === undefined ? {} : { guidance }),
    effects,
    role,
    ...(admin === true ? { admin: true } : {}),
    ...(support === true ? { support: true } : {}),
    ...(orAdmin === true ? { orAdmin: true } : {}),
    ...(orSupport === true ? { orSupport: true } : {}),
    ...(orWarehouse === true ? { orWarehouse: true } : {}),
    ...(starts === undefined ? {} : { starts }),
    ...(example === undefined ? {} : { example }),
  };
}

export interface HelpSelector {
  readonly op?: string | undefined;
  readonly type?: string | undefined;
  readonly field?: string | undefined;
}

/** One command's details for help or command.describe, with optional op/component/field drill-down. */
export function describeForHelp(
  all: readonly Command[],
  command: Command,
  { op, type, field }: HelpSelector = {},
): Type.Static<typeof CommandDetails> {
  // A lookup of a component's fields comes after the command's own, so it doesn't repeat that.
  return type !== undefined || field !== undefined
    ? {
        ...metadata(command),
        description: commandSummary(command),
        component: componentHelp(command.name, op, type, field),
      }
    : { ...metadata(command), input: shortInput(all, command, op) };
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
  | "warehouse"
  | "sandbox"
  | "dbtChecks"
  | "pipeChecks"
  | "drops"
  | "webUrl"
  | "sandboxUnavailable"
  | "resultsDir"
>;

/** A part of the workspace's setup that commands are offered with. */
interface Need {
  readonly ready: (context: CatalogContext) => boolean;
  /** Why the command isn't offered while the part is missing. */
  readonly missing: (command: string, context: CatalogContext) => CommandError;
}

const dagsterNeed = (ready: Need["ready"]): Need => ({
  ready,
  missing: (command) => new CommandError("not_set_up", said("notOffered", { command })),
});

const sandbox: Need = {
  ready: (context) => context.sandbox !== undefined,
  missing: (command, context) => sandboxUnavailableError(context, command),
};
const dbtChecks = dagsterNeed((context) => context.dbtChecks !== undefined);
const anyChecks = dagsterNeed(
  (context) => context.dbtChecks !== undefined || context.pipeChecks !== undefined,
);
const histories = dagsterNeed((context) => context.histories !== undefined);
const browser: Need = {
  ready: ({ surface, webUrl }) => connectionOf(surface).name !== "mcp" || webUrl !== undefined,
  missing: (command) =>
    new CommandError("not_set_up", `${command} needs Dipper's web server (DIPPER_WEB_URL).`),
};

/** Without a sandbox nothing can be worked out, and without the folder and Dagster nothing saved. */
const results: Need = {
  ready: ({ sandbox: runs, loads, resultsDir }) =>
    runs !== undefined && loads !== undefined && resultsDir !== undefined,
  missing: (command, context) =>
    context.sandbox === undefined
      ? sandbox.missing(command, context)
      : context.loads === undefined
        ? histories.missing(command, context)
        : new CommandError("not_set_up", said("noResults")),
};

/** What a command, or every command of a group, needs the workspace to have configured. */
const NEEDS: ReadonlyMap<string, Need> = new Map([
  ["function.run", sandbox],
  ["function.write", results],
  ["function.draft", sandbox],
  ["code.run", sandbox],
  ["code.read", sandbox],
  ["source.pipe.test", sandbox],
  ["app.custom.function", sandbox],
  ["dbt.draft", dbtChecks],
  ["dbt.edit", dbtChecks],
  ["dbt.snapshot.draft", dbtChecks],
  ["dbt.snapshot.edit", dbtChecks],
  ["dbt.seed.draft", dbtChecks],
  ["dbt.seed.edit", dbtChecks],
  ["dbt.project.edit", dbtChecks],
  ["dbt.project.check", dbtChecks],
  ["dbt.project.publish", dbtChecks],
  ["dbt.cleanup", dagsterNeed(({ drops }) => drops !== undefined)],
  ["draft.check", anyChecks],
  ["draft.check.get", anyChecks],
  ["load", dagsterNeed(offersLoads)],
  ["run", dagsterNeed(({ runs }) => runs !== undefined)],
  ["dagster", dagsterNeed(({ dagster }) => dagster !== undefined)],
  ["view.screenshot", browser],
  ["app.custom.interact", browser],
  ["app.custom.test", browser],
]);

/** The parts a command needs that this workspace doesn't have. */
function lacking(name: string, context: CatalogContext): Need | undefined {
  const needs = [
    ...(name.startsWith("load.history") ? [histories] : []),
    NEEDS.get(name) ?? NEEDS.get(commandGroup(name)),
  ];
  return needs.find((need) => need?.ready(context) === false);
}

/** Whether the surface, the person's role and their credential let them run the command. */
const allowed = (command: Command, { surface, person }: CatalogContext): boolean =>
  browsableOn(surface, command) &&
  mayRun(person, command) &&
  (command.effects === "read" || credentialAllowsWrite(connectionOf(surface)));

/**
 * The commands this person may run from this surface. A script that only reads still learns of the
 * writes its connection may make outside it. A command is offered only where the workspace has the
 * parts it needs.
 */
export function availableCommands(all: readonly Command[], context: CatalogContext): Command[] {
  return all.filter(
    (command) => allowed(command, context) && lacking(command.name, context) === undefined,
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
  if (group === "view" && names.has("view.screenshot")) {
    return "Open links to apps or pages in Dipper's web app, and take screenshots of apps and custom app drafts.";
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
          "For app.edit component.add or component.update, list this component type's fields, such as table, each with its type and purpose.",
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
    mustBeTheirs(all, group, context);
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

function describeBatch(all: readonly Command[], names: readonly string[], context: Context) {
  const available = availableCommands(all, context);
  const commands = [];
  const missing: string[] = [];
  for (const name of new Set(names)) {
    const command = available.find((each) => each.name === name);
    if (command === undefined) {
      missing.push(name);
      continue;
    }
    commands.push({ ...metadata(command), input: shortInput(all, command) });
  }
  return missing.length === 0 ? { commands } : { commands, missing };
}

/**
 * Throws why help can't show a command or a group that Dipper has, so it doesn't tell someone that
 * a command they hear of elsewhere isn't there: what running it says when their role or account
 * can't, or else what this workspace lacks for it.
 */
export function mustBeTheirs(all: readonly Command[], name: string, context: CatalogContext): void {
  const { surface, person } = context;
  const command = all.find((each) => each.name === name);
  const refused =
    command !== undefined && browsableOn(surface, command)
      ? whyNotTheirs(person, command)
      : undefined;
  if (refused !== undefined) {
    resultOf(refused);
  }
  const theirs = all.filter(
    (each) => (each.name === name || commandGroup(each.name) === name) && allowed(each, context),
  );
  const needs = theirs.map((each) => lacking(each.name, context));
  if (needs.every((need) => need !== undefined)) {
    const [missing] = needs;
    if (missing !== undefined) {
      throw missing.missing(name, context);
    }
  }
}

function describeSingle(
  all: readonly Command[],
  { name, op, type, field }: { name: string } & HelpSelector,
  context: Context,
) {
  const command = availableCommands(all, context).find((each) => each.name === name);
  if (command === undefined) {
    mustBeTheirs(all, name, context);
    throw new CommandError("not_found", `There is no command named ${name} that you can run.`);
  }
  return describeForHelp(all, command, { op, type, field });
}

/** command.list and command.describe over the registry's commands. */
export function catalogCommands(all: () => readonly Command[]): Command[] {
  const describe = defineCommand({
    name: "command.describe",
    description:
      "Describes one command (with name) or several commands in one call (with names): what each does, when to use it over a command like it, whether it reads or writes, the lowest role that may run it, and the JSON Schema 2020-12 of its input. A command whose input is a list of ops, such as app.edit, lists its ops by name with a line each: give op for one op's fields. For app.edit component.add or component.update, give type to list its fields, each with its type and purpose, and add field for one setting's whole schema, instead of the whole input.",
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
        return Promise.resolve({ result: describeBatch(all(), names, context) });
      }
      if (name === undefined) {
        throw new CommandError("invalid_input", "Give name or names to describe.");
      }
      return Promise.resolve({
        result: describeSingle(all(), { name, op, type, field }, context),
      });
    },
  });
  return [commandList(all), describe];
}
