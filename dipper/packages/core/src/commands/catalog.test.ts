import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { rm } from "node:fs/promises";
import { COMPONENT_TYPES } from "@dipper/contracts";
import Type from "typebox";
import Value from "typebox/value";
import { commandsOn, runCommand } from "../registry.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { compactCommandIndex } from "./catalog.ts";
import { clientRepo } from "../test/client-repo.ts";

const fake = fakeCube();
let repoDir: string;

beforeAll(async () => {
  repoDir = await clientRepo(false);
});

afterAll(async () => {
  await rm(repoDir, { recursive: true, force: true });
});

it("lets chat start only the table jobs that change nothing without confirmation", () => {
  const lookups = commandsOn({ name: "chat" }).filter(
    ({ name, starts, unasked }) =>
      name.startsWith("source.table.") && starts === "run" && unasked === true,
  );
  expect(lookups.map(({ name }) => name)).toEqual([
    "source.table.options",
    "source.table.empty.preview",
  ]);
});

it("says which commands can be waited on before a CLI starts them", async () => {
  const unexpected = async () => Promise.reject(new Error("Describing a command starts nothing."));
  const loads = {
    list: unexpected,
    locations: unexpected,
    start: unexpected,
    switchSchedule: unexpected,
    reload: unexpected,
  };
  const context = { ...fake.as("omar@acme.com", repoDir), loads };
  const reply = await runCommand("command.describe", { name: "load.start" }, context);
  expect(reply).toMatchObject({ ok: true, result: { name: "load.start", starts: "run" } });
});

it("says who may run a command it won't describe, as running it does", async () => {
  const sam = fake.as("sam@acme.com", repoDir);
  const refused = await runCommand("app.publish", {}, sam);
  expect(refused).toMatchObject({
    ok: false,
    error: { code: "forbidden", message: "app.publish needs the editor role or higher." },
  });
  expect(await runCommand("command.describe", { name: "app.publish" }, sam)).toEqual(refused);
  // A connection that never offers the command still knows nothing of it.
  const analyst = { ...sam, surface: { name: "mcp", scope: "write" } as const };
  expect(await runCommand("command.describe", { name: "dbt.edit" }, analyst)).toMatchObject({
    ok: false,
    error: { code: "not_found" },
  });
});

describe("catalog batch lookup", () => {
  it("describes multiple commands in one call and lists missing ones", async () => {
    const context = fake.as("sam@acme.com", repoDir);
    const reply = await runCommand(
      "command.describe",
      { names: ["app.get", "dataset.run", "no.such"] },
      context,
    );
    expect(reply).toMatchObject({
      ok: true,
      result: {
        commands: [
          { name: "app.get", effects: "read", input: { type: "object" } },
          { name: "dataset.run", effects: "read", input: { type: "object" } },
        ],
        missing: ["no.such"],
      },
    });
  });

  it("includes compact input schemas when command.list passes includeInput", async () => {
    const context = fake.as("sam@acme.com", repoDir);
    const reply = await runCommand(
      "command.list",
      { group: "calendar", includeInput: true },
      context,
    );
    expect(reply).toMatchObject({
      ok: true,
      result: {
        commands: [
          {
            name: "calendar.get",
            effects: "read",
            role: "viewer",
            input: { type: "object" },
          },
        ],
      },
    });
  });

  it("includes effects and required keys on command.list without includeInput and gates unavailable integrations", async () => {
    const dev = {
      ...fake.as("omar@acme.com", repoDir),
      surface: { name: "mcp" as const, scope: "write" as const, profile: "developer" as const },
    };
    const inspect = { name: "app.custom.interact" };
    expect(await runCommand("command.describe", inspect, dev)).toMatchObject({
      ok: false,
      error: {
        code: "not_set_up",
        message: "app.custom.interact needs Dipper's web server (DIPPER_WEB_URL).",
      },
    });
    // A credential that only reads still learns nothing of the writes it can't make.
    const readOnly = { ...dev, surface: { ...dev.surface, scope: "read" as const } };
    expect(await runCommand("command.describe", { name: "dbt.draft" }, readOnly)).toMatchObject({
      ok: false,
      error: { code: "not_found" },
    });
    expect(
      await runCommand("command.describe", inspect, { ...dev, webUrl: "http://localhost:5100" }),
    ).toMatchObject({
      ok: true,
      result: { name: inspect.name, effects: "read" },
    });
    const martReply = await runCommand("command.list", { group: "mart" }, dev);
    expect(martReply.ok).toBe(true);
    const martText = JSON.stringify(martReply);
    expect(martText).toContain('"name":"mart.get"');
    expect(martText).toContain('"effects":"read"');
    expect(martText).toContain('"required":["name"]');
    const groupsReply = await runCommand("command.list", {}, dev);
    const groupsText = JSON.stringify(groupsReply);
    expect(groupsText).not.toContain('"group":"stats"');
    expect(groupsText).not.toContain('"group":"load"');
    expect(groupsText).not.toContain('"group":"run"');
    expect(groupsText).toContain("Use warehouse.query for sample rows");
    expect(groupsText).toContain("inspect catalog tables");
    const dbtReply = await runCommand("command.list", { group: "dbt" }, dev);
    const dbtText = JSON.stringify(dbtReply);
    expect(dbtText).toContain('"name":"dbt.get"');
    expect(dbtText).not.toContain('"name":"dbt.draft"');
    expect(dbtText).not.toContain('"name":"dbt.edit"');
  });
});

describe("a component's fields", () => {
  const Described = Type.Object({
    description: Type.String(),
    input: Type.Optional(Type.Unknown()),
    component: Type.Optional(
      Type.Object({
        location: Type.String(),
        fields: Type.Optional(
          Type.Array(
            Type.Object({
              name: Type.String(),
              type: Type.String(),
              required: Type.Optional(Type.Boolean()),
              about: Type.Optional(Type.String()),
              pattern: Type.Optional(Type.String()),
            }),
          ),
        ),
        field: Type.Optional(Type.String()),
        schema: Type.Optional(Type.Unknown()),
      }),
    ),
  });
  const described = async (input: object) => {
    const context = fake.as("omar@acme.com", repoDir);
    const reply = await runCommand("command.describe", { name: "app.edit", ...input }, context);
    if (!reply.ok) {
      throw new Error(reply.error.message);
    }
    return { size: JSON.stringify(reply.result).length, ...Value.Parse(Described, reply.result) };
  };
  const fieldsOf = async (type: string, op = "component.add") => {
    const { component } = await described({ op, type });
    return new Map((component?.fields ?? []).map((field) => [field.name, field]));
  };

  it("gives each field's type, choices, purpose and whether it's required in one lookup", async () => {
    const kpi = await fieldsOf("kpi");
    expect(kpi.get("title")).toEqual({ name: "title", type: "string" });
    expect(kpi.get("dataset")).toEqual({
      name: "dataset",
      type: "string",
      required: true,
      pattern: "^[a-z][a-z0-9_]*$",
    });
    expect(kpi.get("better")).toEqual({
      name: "better",
      type: "'higher' | 'lower'",
      about:
        "Whether a higher or a lower number is good, which colors the change against the comparison.",
    });
    expect(kpi.get("compare")?.type).toBe(
      "{ label: string, field?: string, dataset?: string, row?: integer, value?: number }",
    );
    const line = await fieldsOf("line");
    expect(line.get("y")).toMatchObject({ type: "string[]", required: true });
    expect(line.get("strokes")?.type).toBe("{ [name]: 'dashed' | 'dotted' }");
    expect(line.get("reference_lines")?.type).toMatch(/^\(\{ value: .* \| \{ how: .* \}\)\[\]$/u);
    const table = await fieldsOf("table");
    expect(table.get("totals")?.type).toMatch(/^true \| \{ \[name\]: 'sum'/u);
  });

  it("shows both shared and app-local sources in the custom component brief", async () => {
    const fields = await fieldsOf("custom");
    const about = fields.get("source")?.about;
    expect(about).toContain("workspace.channel_bubbles");
    expect(about).toContain("components/channel-bubbles/index.tsx");
  });

  it("requires no field of an update, which changes only the ones it names", async () => {
    const fields = await fieldsOf("kpi", "component.update");
    expect(fields.get("dataset")).toMatchObject({ type: "string" });
    expect([...fields.values()].filter(({ required }) => required !== undefined)).toEqual([]);
  });

  it("keeps every type's list short, and one field's whole schema a lookup away", async () => {
    for (const type of COMPONENT_TYPES) {
      expect((await described({ op: "component.add", type })).size).toBeLessThan(5000);
    }
    const { component } = await described({ op: "component.add", type: "table", field: "cells" });
    expect(component).toMatchObject({ field: "cells", schema: { type: "object" } });
    expect(JSON.stringify(component)).toContain("A PDF or PNG leaves pictures blank.");
  });

  it("repeats the command's whole description only when the command or an op is described", async () => {
    const whole = "If any edit leaves the app invalid, nothing is saved.";
    expect((await described({})).description).toContain(whole);
    expect((await described({ op: "component.add" })).description).toContain(whole);
    const title = await described({ op: "component.add", type: "table", field: "title" });
    expect(title.description).toBe(
      "Changes an app's draft with one or more edits, without publishing it.",
    );
    expect(title.component).toMatchObject({ field: "title", schema: { type: "string" } });
    expect(title.size).toBeLessThan(500);
  });
});

it("names only the groups once the command index is over its limit", () => {
  const offered = commandsOn({ name: "mcp" });
  const whole = compactCommandIndex(offered);
  expect(compactCommandIndex(offered, new Set(), whole.length)).toBe(whole);
  const short = compactCommandIndex(offered, new Set(), whole.length - 1);
  expect(short).toMatch(/^Command groups, which command\.list opens: .*\bapp\b/u);
  expect(short).not.toContain("app.list");
});
