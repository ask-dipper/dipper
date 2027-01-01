import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { rm } from "node:fs/promises";
import Type from "typebox";
import Value from "typebox/value";
import { commands, commandsOn, runCommand } from "../registry.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { COMMAND_GROUPS, compactCommandIndex } from "./catalog.ts";
import { clientRepo } from "../test/client-repo.ts";

const fake = fakeCube();
let repoDir: string;

beforeAll(async () => {
  repoDir = await clientRepo(false);
});

afterAll(async () => {
  await rm(repoDir, { recursive: true, force: true });
});

it("describes only groups that have commands, so help names none that were removed", () => {
  const used = new Set(commands.map(({ name }) => name.split(".")[0]));
  expect(COMMAND_GROUPS.map(({ group }) => group).filter((group) => !used.has(group))).toEqual([]);
});

describe("catalog batch lookup", () => {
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

  it("says where the code goes in the custom component brief", async () => {
    const fields = await fieldsOf("custom");
    const about = fields.get("source")?.about;
    expect(about).toContain("components/channel-bubbles/index.tsx");
  });

  it("requires no field of an update, which changes only the ones it names", async () => {
    const fields = await fieldsOf("kpi", "component.update");
    expect(fields.get("dataset")).toMatchObject({ type: "string" });
    expect([...fields.values()].filter(({ required }) => required !== undefined)).toEqual([]);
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
