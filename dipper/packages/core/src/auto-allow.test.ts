// Which commands the chat may run without the person's Allow (concept/commands.md). One that isn't
// listed always asks.
import { Value } from "typebox/value";
import { describe, expect, it } from "bun:test";
import { asksFirst } from "./asks.ts";
import { AUTO_ALLOW_POLICY, mayAutoAllow } from "./auto-allow.ts";
import { commands } from "./registry.ts";

const named = (name: string): (typeof commands)[number] => {
  const command = commands.find((each) => each.name === name);
  if (command === undefined) {
    throw new Error(`No command ${name}.`);
  }
  return command;
};

const asks = (command: (typeof commands)[number]): boolean =>
  asksFirst(command, {}) ||
  (command.name === "app.restore_version" && asksFirst(command, { replace: true }));

describe("AUTO_ALLOW_POLICY", () => {
  it("lists only commands that exist and ask first", () => {
    const listed = Object.keys(AUTO_ALLOW_POLICY);
    expect(listed.filter((name) => !asks(named(name)))).toEqual([]);
  });

  it("never judges an external command, a routine write, or a command the agent can't run", () => {
    const wrong = commands.filter(
      ({ name, effects, agent }) =>
        AUTO_ALLOW_POLICY[name] === "judge" &&
        (effects === "external" || name.startsWith("routine.") || agent === false),
    );
    expect(wrong.map(({ name }) => name)).toEqual([]);
  });

  it("never judges access, keys, tokens, or what deletes warehouse data", () => {
    for (const name of [
      "access.edit",
      "access.person.invite",
      "connected_app.revoke",
      "session.revoke",
      "token.create",
      "token.revoke",
      "source.key.set",
      "source.key.remove",
      "ai.key.set",
      "ai.key.remove",
      "ai.provider.save",
      "ai.provider.remove",
      "ai.models.set",
      "ai.model.test",
      "source.remove",
      "source.data.remove",
      "source.table.data.remove",
      "source.table.empty.apply",
      "load.history.adopt.apply",
      "load.history.trim.apply",
      "load.history.trim.rebuild",
      "dbt.remove",
      "dbt.seed.remove",
      "dbt.snapshot.remove",
      "dbt.cleanup",
      "dbt.project.check",
      "feedback.file",
    ]) {
      expect(mayAutoAllow(named(name), {})).toBe(false);
    }
  });
});

describe("mayAutoAllow", () => {
  it("requires a separate question with the sample for any warehouse addition", () => {
    const edit = named("app.workbook.edit");
    const cells = { op: "setCells" };
    expect(mayAutoAllow(edit, { ops: [cells] })).toBe(true);
    expect(mayAutoAllow(edit, { ops: [cells, { op: "addWarehouse" }] })).toBe(false);
  });

  it("shows the person a question before deleting a sheet or entire rows or columns", () => {
    const command = named("app.workbook.edit");
    for (const op of ["deleteSheet", "deleteLines"]) {
      expect(mayAutoAllow(command, { ops: [{ op: "moveSheet" }, { op }] })).toBe(false);
    }
    expect(mayAutoAllow(command, { ops: [{ op: "moveLines" }] })).toBe(true);
  });

  it("lets Home changes be judged, but asks before starting over", () => {
    const edit = named("home.layout.edit");
    const changes = [{ op: "remove", id: "note-1" }, { op: "tidy" }];
    expect(mayAutoAllow(edit, { version: 1, changes })).toBe(true);
    expect(mayAutoAllow(edit, { version: 1, changes: [{ op: "reset" }] })).toBe(false);
    expect(mayAutoAllow(named("home.starter.set"), { version: 1, starterVersion: 0 })).toBe(true);
  });

  it("lets a model removal and a publish be judged", () => {
    expect(mayAutoAllow(named("cube.remove"), { cube: "coverage" })).toBe(true);
    expect(mayAutoAllow(named("app.publish"), { app: "weekly-sales", version: 3 })).toBe(true);
    // Only the person accepts checks that failed or couldn't run.
    const acknowledge = ["tests/period.interaction.json"];
    expect(mayAutoAllow(named("app.publish"), { app: "margin-lab", acknowledge })).toBe(false);
  });

  it("never judges a change to who sees a cube", () => {
    const publish = named("draft.publish");
    expect(mayAutoAllow(publish, { kind: "cube", name: "orders", version: 1 })).toBe(true);
    expect(mayAutoAllow(publish, { kind: "cube.access", name: "orders", version: 1 })).toBe(false);
  });

  it("never judges an app setting that changes who sees or owns the app, or locks it", () => {
    const set = named("app.set");
    expect(mayAutoAllow(set, { app: "weekly-sales", title: "Weekly revenue" })).toBe(true);
    expect(mayAutoAllow(set, { app: "weekly-sales", archived: true })).toBe(true);
    for (const field of ["visibility", "groups", "owner", "locked"]) {
      expect(mayAutoAllow(set, { app: "weekly-sales", [field]: "x" })).toBe(false);
    }
  });

  it("never judges an event's or a skill's publish, whose text carries who sees it", () => {
    const event = named("event.publish");
    const open = {
      id: "spring-sale",
      type: "launch",
      title: "Spring sale",
      dates: { start: "2026-03-05" },
    };
    const restricted = { ...open, access: { groups: ["finance"] } };
    const skill = named("skill.publish");
    const text = "---\nname: pricing\ndescription: Price a quote.\n---\n\n1. Read the list.\n";
    const calls = [
      [event, open],
      [event, restricted],
      [skill, { skill: "pricing", text }],
    ] as const;
    for (const [command, input] of calls) {
      expect(Value.Check(command.input, input)).toBe(true);
      expect(mayAutoAllow(command, input)).toBe(false);
    }
  });

  it("lets how often and when a load runs be judged, but no pause, window or undo", () => {
    const apply = named("load.schedule.apply");
    const target = { load: "orders", schedule: "refresh" };
    const daily = { ...target, cadence: "daily", at: "07:00" };
    const version = "v1";
    expect(mayAutoAllow(apply, { changes: [daily], version })).toBe(true);
    for (const change of [{ skipNext: true }, { reset: true }, { calendar: { rules: [] } }]) {
      const changes = [daily, { ...target, ...change }];
      expect(mayAutoAllow(apply, { changes, version })).toBe(false);
    }
    expect(mayAutoAllow(apply, { undo: "latest", version })).toBe(false);
  });

  it("lets a source's first schedule be judged, but no other setting", () => {
    const set = named("source.set");
    const schedule = { refresh: "daily" };
    expect(mayAutoAllow(set, { source: "meta", settings: { schedule } })).toBe(true);
    for (const settings of [{ schedule, account: "2" }, { account: "2" }, {}]) {
      expect(mayAutoAllow(set, { source: "meta", settings })).toBe(false);
    }
  });

  it("never judges a command that isn't listed", () => {
    expect(mayAutoAllow({ name: "new.thing", effects: "write" }, {})).toBe(false);
  });
});
