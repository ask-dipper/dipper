// Rules every command in the registry keeps, so its name tells the agent what it does.
import { describe, expect, it } from "bun:test";
import { commandSummary } from "./commands/catalog.ts";
import { metricDraft } from "./commands/metric-drafts.ts";
import { segmentDraft } from "./commands/segment-commands.ts";
import { DRAFT_KINDS } from "./commands/draft.ts";
import { commandIndex, commands } from "./registry.ts";
import { CONFIG_SETTINGS } from "./settings/keys.ts";
import { isRecord } from "./json.ts";

/** A dotted word, such as a command name (load.list), a file (access.yaml), or a draft kind. */
const DOTTED = /\b[a-z][a-z_]*(?:\.[a-z_]+)+\b/g;
/** A file a command's text names, such as toolkit.env or dipper.config.yaml. */
const FILE = /\.(?:env|ya?ml|md|json|js|sql|csv)$/;
/** dipper.config.yaml's keys, which can start like a command group, such as usage.ceiling. */
const CONFIG_KEYS = new Set(CONFIG_SETTINGS.map(({ key }) => key));

describe("the registry's command names", () => {
  it("keeps data search independent of the retired catalogue and its workflows", () => {
    const names = commands.map(({ name }) => name);
    expect(names).toContain("discover");
    expect(
      names.filter((name) =>
        /^(catalogue|collection|connector|example|question|request|template)\./.test(name),
      ),
    ).toEqual([]);
  });

  it("rejects two commands with the same name when building the registry", () => {
    expect(() => commandIndex([metricDraft, { ...segmentDraft, name: metricDraft.name }])).toThrow(
      "Duplicate command name: metric.draft",
    );
  });

  it("keep .draft for commands that save a draft, never for a check that saves nothing", () => {
    const reads = commands.filter(
      ({ name, effects }) => name.endsWith(".draft") && effects === "read",
    );
    expect(reads.map(({ name }) => name)).toEqual([]);
  });
});

describe("the registry's command lines", () => {
  it("name only commands that exist, so a rename leaves no dead name for the agent to call", () => {
    const named = new Set(commands.map(({ name }) => name));
    const groups = new Set(commands.map(({ name }) => name.split(".")[0]));
    const kinds = new Set<string>(DRAFT_KINDS.map(({ noun }) => noun));
    const dead = commands.flatMap((command) =>
      [commandSummary(command), command.description, command.guidance ?? ""]
        .flatMap((text) => [...text.matchAll(DOTTED)].map(([word]) => word))
        .filter(
          (word) =>
            groups.has(word.split(".")[0]) &&
            !named.has(word) &&
            !kinds.has(word) &&
            !FILE.test(word) &&
            !CONFIG_KEYS.has(word),
        )
        .map((word) => `${command.name} names ${word}`),
    );
    expect([...new Set(dead)]).toEqual([]);
  });

  it("say when to pick a command over the one the agent confuses it with", () => {
    const neighbours = [
      "discover",
      "metric.list",
      "cube.list",
      "load.list",
      "run.list",
      "run.get",
      "run.wait",
      "draft.check.get",
    ];
    const without = neighbours.filter(
      (name) => commands.find((command) => command.name === name)?.guidance === undefined,
    );
    expect(without).toEqual([]);
  });
});

/** Where a command's result names a run in Dagster it started (following.ts). */
const RUN_KEYS = ["run", "drop", "historyLoad", "projectCheck", "build"];
/** Commands that return details about a preexisting run. */
const EXISTING_RUN = new Set([
  "run.cancel",
  "run.logs",
  "load.history.cancel",
  "load.history.adopt.status",
  "load.history.trim.status",
  "source.table.empty.status",
]);

/** The keys a result can carry: the schema's own, or those of any shape a union allows. */
const propertiesOf = (schema: unknown): string[] => {
  if (!isRecord(schema)) {
    return [];
  }
  const { properties, anyOf } = schema;
  const own = isRecord(properties) ? Object.keys(properties) : [];
  return Array.isArray(anyOf) ? [...own, ...anyOf.flatMap(propertiesOf)] : own;
};

describe("the registry's commands that start a run", () => {
  it("are marked starts run, so the chat follows the run and --wait waits on it", () => {
    const unmarked = commands.filter(
      (command) =>
        !EXISTING_RUN.has(command.name) &&
        propertiesOf(command.output).some((key) => RUN_KEYS.includes(key)) &&
        command.starts !== "run",
    );
    expect(unmarked.map(({ name }) => name)).toEqual([]);
  });

  it("are writes that answer with a run, or run a saved function, which may only read", () => {
    const effects = new Map([
      ["function.run", "read"],
      ["function.apply", "external"],
    ]);
    const odd = commands.filter(
      (command) =>
        command.starts === "run" &&
        (command.effects !== (effects.get(command.name) ?? "write") ||
          !propertiesOf(command.output).some((key) => RUN_KEYS.includes(key))),
    );
    expect(odd.map(({ name }) => name)).toEqual([]);
  });
});

describe("the registry's commands that a worker thread may run", () => {
  it("only read, for anyone on the web, and need nothing that a worker lacks", () => {
    const threaded = commands.filter(({ thread }) => thread === true);
    expect(threaded.map(({ name }) => name)).toContain("app.get");
    const odd = threaded.filter(
      ({ effects, chatOnly, agentsOnly, webSession }) =>
        effects !== "read" || chatOnly === true || agentsOnly === true || webSession === true,
    );
    expect(odd.map(({ name }) => name)).toEqual([]);
  });

  // Each parses SQL in DuckDB, writes the Home mirror, opens a secret, checks code, or keeps
  // something on the main thread.
  it.each([
    ...["warehouse.query", "warehouse.catalog", "home.metric.run", "pulse.metric.run"],
    ...["app.workbook.read", "app.custom.bundle", "app.component.bundle", "app.check"],
    ...["ai.settings.get", "mcp.list"],
  ])("leave out %s", (name) => {
    expect(commands.find((command) => command.name === name)).toMatchObject({ effects: "read" });
    expect(commands.find((command) => command.name === name)?.thread).toBeUndefined();
  });
});
