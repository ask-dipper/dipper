// Which commands the chat may run without the person's Allow (concept/commands.md). One that isn't
// listed always asks.
import { describe, expect, it } from "bun:test";
import { asksFirst } from "./asks.ts";
import {
  AUTO_ALLOW_POLICY,
  batchRefusal,
  changesWhoSees,
  mayAutoAllow,
  REVERSIBLE_SETTINGS,
} from "./auto-allow.ts";
import { grantTargetOf } from "./routines/grants.ts";
import { commands } from "./registry.ts";
import { CONFIG_SETTINGS } from "./settings/keys.ts";

const named = (name: string): (typeof commands)[number] => {
  const command = commands.find((each) => each.name === name);
  if (command === undefined) {
    throw new Error(`No command ${name}.`);
  }
  return command;
};

const asks = (command: (typeof commands)[number]): boolean =>
  asksFirst(command, {}) ||
  (command.name.endsWith(".restore_version") && asksFirst(command, { replace: true }));

/** Every command the agent may run that always asks, whatever the input, with why. */
const ALWAYS_ASKS: Readonly<Record<string, string>> = {
  // Deletes data, a secret, or the only copy of something, for good.
  "app.remove": "deletes the rows the app stored",
  "app.table.restore": "adds draft records to the live app, with no way to take them back at once",
  "dbt.remove": "deletes the model's table",
  "dbt.cleanup": "deletes the model's table",
  "dbt.snapshot.remove": "deletes history kept nowhere else",
  "dbt.seed.remove": "deletes the seed's table",
  "source.data.remove": "deletes what the source loaded",
  "source.table.data.remove": "deletes what the table loaded",
  "source.table.empty.apply": "deletes the table's rows",
  "load.history.trim.apply": "deletes older rows",
  "load.history.trim.rebuild": "rebuilds models without the trimmed rows",
  "source.key.remove": "deletes a key",
  "source.remove": "loses the source's old links",
  "mcp.server.remove": "deletes the server's key and sign-ins",
  "skill.delete": "keeps no copy",
  "skill.edit": "a personal skill keeps no earlier text",
  "note.supersede": "can't be undone",
  "note.withdraw": "can't be undone",
  "context.upgrade": "rewrites many files at once, so a person looks at its preview first",
  "stack.migrate": "has no way back to the old tables",
  // Sends something outside Dipper or to someone.
  "access.person.invite": "emails the person",
  "feedback.file": "files an issue",
  "function.apply": "changes another tool",
  "inbox.request": "sends someone a request",
  "mcp.call": "has its own setting",
  "schedule.run": "runs what is due, sending what that sends",
  // The question carries a choice, a cost, or a warning.
  "note.publish": "its Allow is tied to the evidence shown, and withdrawing is final",
  "load.history.adopt.apply": "shows the days and tables the copy lacks",
  "source.table.key.check": "the tool bills the read",
  "dbt.project.publish": "makes the reviewed project live and starts a build",
  "routine.create": "the person picks how it starts",
  "routine.update": "as routine.create",
  "routine.run": "as routine.create",
  "routine.resume": "as routine.create",
  "routine.remove": "as routine.create",
  // Whether it can be undone can't be told from the call.
  "run.retry": "the work it repeats can be anything",
  "source.table.set": "a setting can change which rows and columns the next load keeps",
};

describe("AUTO_ALLOW_POLICY", () => {
  it("lists only commands that exist and ask first", () => {
    const listed = Object.keys(AUTO_ALLOW_POLICY);
    expect(listed.filter((name) => !asks(named(name)))).toEqual([]);
  });

  it("says of every command the agent can ask to run whether it may run unasked", () => {
    const asking = commands.filter((command) => command.agent !== false && asks(command));
    const listed = [...Object.keys(AUTO_ALLOW_POLICY), ...Object.keys(ALWAYS_ASKS)];
    expect(listed.toSorted()).toEqual(asking.map(({ name }) => name).toSorted());
  });

  it("never judges an external command, a write that gives a routine more, or a command the agent can't run", () => {
    const wrong = commands.filter(
      ({ name, effects, agent }) =>
        name in AUTO_ALLOW_POLICY &&
        (effects === "external" ||
          (name.startsWith("routine.") &&
            !["routine.pause", "routine.grant.revoke"].includes(name)) ||
          agent === false),
    );
    expect(wrong.map(({ name }) => name)).toEqual([]);
  });

  it.each([
    ...Object.keys(ALWAYS_ASKS),
    "connected_app.revoke",
    "session.revoke",
    "token.create",
    "token.revoke",
    "source.key.set",
    "ai.key.set",
    "ai.key.remove",
    "ai.provider.save",
    "ai.provider.remove",
    "ai.model.test",
    "note.erase",
  ])("never judges %s", (name) => {
    expect(mayAutoAllow(named(name), {})).toBe(false);
  });

  it("names only settings that settings.set changes", () => {
    const known = new Set([
      ...CONFIG_SETTINGS.filter((each) => each.with === undefined).map(({ key }) => key),
      "dbt.build_after_loads",
      "alerts.slack.dagster_url",
    ]);
    expect([...REVERSIBLE_SETTINGS].filter((key) => !known.has(key))).toEqual([]);
  });
});

const TIMING = { load: "orders", schedule: "refresh" };
const MCP = { server: "helpdesk" };
const settings = (values: object) => ({ settings: values });
const source = (values: object) => ({ source: "meta", settings: values });
const ops = (...names: string[]) => ({ ops: names.map((op) => ({ op })) });

describe("mayAutoAllow", () => {
  it.each([
    ["cube.remove", { cube: "coverage" }],
    ...[
      "dbt",
      "dbt.seed",
      "dbt.snapshot",
      "dbt.project",
      "source.pipe",
      "function",
      "component",
    ].map((kind): [string, object] => ["draft.publish", { kind, name: "orders", version: 1 }]),
    ["draft.publish", { kind: "cube", name: "orders", version: 1 }],
    ["draft.publish", { kind: "cube.edit", name: "orders", version: 1 }],
    ["draft.publish", { kind: "cube.view.edit", name: "sales", version: 1 }],
    ["draft.publish", { kind: "cube.access", name: "orders", version: 1 }],
    ["draft.publish", { kind: "cube.review", name: "orders", version: 1 }],
    ["draft.publish", { drafts: [{ kind: "metric" }, { kind: "segment" }] }],
    ["app.publish", { app: "weekly-sales", version: 3 }],
    ["app.set", { app: "weekly-sales", archived: true }],
    ["app.set", { app: "weekly-sales", visibility: "everyone" }],
    ["app.set", { app: "weekly-sales", groups: ["finance"] }],
    ["app.set", { app: "weekly-sales", owner: "sam@acme.com" }],
    ["app.set", { app: "weekly-sales", locked: true }],
    ["event.publish", { id: "spring-sale", access: { groups: ["finance"] } }],
    ["term.publish", { id: "stockist", title: "Stockist", description: "A store." }],
    ["skill.publish", { skill: "pricing", text: "" }],
    ["access.edit", ops("person.add", "group.add_people", "scope.give")],
    ["app.workbook.edit", ops("setCells", "deleteSheet", "deleteLines")],
    ["app.workbook.edit", ops("setCells", "addWarehouse")],
    // The one change here that can't be undone: the person's own, and forgetting is what they asked.
    ["memory.forget", { category: "store" }],
    ["routine.pause", { id: "weekly" }],
    ["routine.grant.revoke", { id: "weekly", grantId: "grant-1" }],
    ["dbt.project.check", { commit: "abc" }],
    ["app.workbook.refresh", { app: "plan", sheetId: "a", revision: 1 }],
    ["home.layout.edit", { version: 1, changes: [{ op: "remove", id: "note-1" }] }],
    ["home.starter.set", { version: 1, starterVersion: 0 }],
    ["load.schedule.apply", { changes: [{ ...TIMING, cadence: "daily" }], version: "v1" }],
    ["load.schedule.apply", { changes: [{ ...TIMING, skipNext: true }], version: "v1" }],
    ["load.schedule.apply", { undo: "latest", version: "v1" }],
    ["source.set", source({ schedule: { refresh: "daily" } })],
    ["source.set", source({ maximum_bytes_billed: 1, location: "US" })],
    ["settings.set", settings({ week_start: "sunday", "chat.sharing": false })],
    ["ai.models.set", { regular: "a/b", enabled: true }],
    ["usage.limits.set", { personUsd: 5 }],
    ["mcp.server.edit", { ...MCP, title: "Help" }],
    ["mcp.limit.set", { ...MCP, reads: "allow", changes: "never", tools: { send: "ask" } }],
    ["mcp.choice.set", { ...MCP, changes: "ask" }],
  ])("lets %s %j be judged", (name, input) => {
    expect(mayAutoAllow(named(name), input)).toBe(true);
  });

  it.each([
    ["app.publish", { app: "margin-lab", acknowledge: ["tests/a.json"] }],
    ...["term.publish", "event.publish"].flatMap((name): [string, object][] => [
      [name, { id: "spring", audience: { groups: ["finance"] } }],
      [name, { id: "spring", audience: null }],
      [name, { id: "spring", activation: "always" }],
      [name, { id: "spring", activation: "on_demand" }],
      [name, { id: "spring", alwaysFor: { admins: true } }],
    ]),
    ["access.edit", ops("person.add", "person.remove")],
    ["access.edit", ops("group.remove")],
    ["access.edit", ops("scope.remove")],
    ["access.edit", ops("something.new")],
    ["access.edit", ops()],
    ["app.workbook.refresh", { app: "plan", sheetId: "a", revision: 1, confirm: "a" }],
    ["home.layout.edit", { version: 1, changes: [{ op: "reset" }] }],
    ["source.set", source({ schedule: { refresh: "daily" }, account: "2" })],
    ["source.set", source({ history_start: "2026-01-01" })],
    ["source.set", source({ prune_deletes: true })],
    ["source.set", source({})],
    ["settings.set", settings({ week_start: "sunday", "ducklake.time_travel_days": 1 })],
    ["settings.set", settings({ "dbt.full_refresh_after_history": true })],
    ["settings.set", settings({ reporting_time_zone: "UTC" })],
    ["settings.set", settings({ "something.new": 1 })],
    ["ai.models.set", { enabled: false }],
    ["mcp.server.edit", { ...MCP, title: "Help", url: "https://a.test/mcp" }],
    ["mcp.limit.set", { ...MCP, changes: "allow" }],
    ["mcp.limit.set", { ...MCP, tools: { send: "allow" } }],
    ["mcp.choice.set", { ...MCP, tools: { send: null } }],
  ])("always asks about %s %j", (name, input) => {
    expect(mayAutoAllow(named(name), input)).toBe(false);
  });

  it("never judges a command that isn't listed", () => {
    for (const name of ["new.thing", "constructor", "toString"]) {
      expect(mayAutoAllow({ name, effects: "write" }, {})).toBe(false);
    }
  });
});

describe("batchRefusal", () => {
  it.each([
    ["memory.forget", { category: "store" }],
    ["routine.pause", { id: "weekly" }],
    ["routine.grant.revoke", { id: "weekly", grantId: "grant-1" }],
    ["dbt.project.check", { commit: "abc" }],
    ["app.workbook.edit", ops("addWarehouse")],
  ])("keeps a question of its own for %s %j", (name, input) => {
    expect(batchRefusal(named(name), input)).toBeDefined();
  });
});

describe("changesWhoSees", () => {
  it("never lets the decision model publish a note, whose input doesn't say who may read it", () => {
    expect(mayAutoAllow(named("note.publish"), { id: "note", revision: "draft" })).toBe(false);
  });

  it("still lets a routine change a term's words alone", () => {
    const words = { id: "stockist", title: "Stockist", description: "A store that resells." };
    expect(changesWhoSees("term.publish", words)).toBe(false);
    expect(grantTargetOf("term.publish", words)).toMatchObject({ target: "term:stockist" });
  });

  it.each([
    ["draft.publish", { kind: "metric", name: "orders.aov", version: 1 }],
    ["draft.publish", { kind: "segment", name: "orders.big", version: 1 }],
    ["draft.publish", { kind: "dimension", name: "orders.email", version: 1 }],
    ["draft.publish", { kind: "cube.view", name: "sales", version: 1 }],
    ["draft.publish", { kind: "cube.access", name: "orders", version: 1 }],
    ["draft.publish", { kind: "cube.edit", name: "orders", version: 1 }],
    ["draft.publish", { kind: "cube.review", name: "orders", version: 1 }],
    ["draft.publish", { kind: "cube.view.edit", name: "sales", version: 1 }],
    ["app.set", { app: "weekly-sales", visibility: "everyone" }],
    ["event.publish", { id: "spring-sale" }],
    ["event.publish", { id: "spring-sale", audience: { groups: ["finance"] } }],
    ["event.publish", { id: "spring-sale", activation: "always", alwaysFor: { admins: true } }],
    ["note.publish", { id: "note", revision: "draft" }],
    ["skill.publish", { skill: "pricing", text: "" }],
    ["term.publish", { id: "stockist", audience: { groups: ["finance"] } }],
    ["term.publish", { id: "stockist", audience: null }],
    ["term.publish", { id: "stockist", activation: "always" }],
    ["term.publish", { id: "stockist", alwaysFor: { admins: true } }],
    ["access.edit", ops("group.add_people")],
  ])("keeps %s %j from a routine's grants and a shared question", (name, input) => {
    expect(changesWhoSees(name, input)).toBe(true);
    expect(grantTargetOf(name, input)).toBeUndefined();
    expect(batchRefusal(named(name), input)).toBeDefined();
  });
});
