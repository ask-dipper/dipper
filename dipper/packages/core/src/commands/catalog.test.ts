import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { rm } from "node:fs/promises";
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

it("names only the groups once the command index is over its limit", () => {
  const offered = commandsOn({ name: "mcp" });
  const whole = compactCommandIndex(offered);
  expect(compactCommandIndex(offered, new Set(), whole.length)).toBe(whole);
  const short = compactCommandIndex(offered, new Set(), whole.length - 1);
  expect(short).toMatch(/^Command groups, which command\.list opens: .*\bapp\b/u);
  expect(short).not.toContain("app.list");
});
