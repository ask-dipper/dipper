// How an agent finds commands: groups, a group's commands, and one command's details, each limited
// to what the person's surface and role allow.
import Type from "typebox";
import { Value } from "typebox/value";
import { describe, expect, it } from "vitest";
import type { Surface } from "../command.ts";
import { commands, listCommands, listGroups, runCommand } from "../registry.ts";
import { COMMAND_GROUPS, commandGroup, describeCommand } from "./catalog.ts";
import { contextIn, supportContext } from "./client-repo.ts";

const CUBE = { apiUrl: "http://127.0.0.1:1", secret: "test" };
const CHAT: Surface = { name: "chat" };

function as(email: string, surface: Surface = CHAT) {
  return { ...contextIn("/nowhere", email, CUBE), surface };
}

describe("command.list", () => {
  it("lists a group's commands with a line each, leaving out what the role can't run", async () => {
    const viewer = await runCommand("command.list", { group: "app" }, as("sam@acme.com"));
    const editor = await runCommand("command.list", { group: "app" }, as("li@acme.com"));
    const names = (answer: unknown) => JSON.stringify(answer).match(/"name":"[^"]+"/g)?.length ?? 0;
    expect(viewer).toMatchObject({ ok: true });
    expect(JSON.stringify(viewer)).toContain('{"name":"app.list","about":"Lists');
    expect(JSON.stringify(viewer)).not.toContain("app.set");
    expect(JSON.stringify(editor)).toContain("app.set");
    expect(names(editor)).toBeGreaterThan(names(viewer));
  });

  it("names a group that doesn't exist or has nothing for the person", async () => {
    await expect(
      runCommand("command.list", { group: "token" }, as("sam@acme.com")),
    ).resolves.toEqual({
      ok: false,
      error: { code: "not_found", message: "There is no command group named token." },
    });
  });
});

/** The names of the commands the person may run there. */
const names = (email: string, surface: Surface = CHAT): string[] =>
  listCommands(as(email, surface)).map(({ name }) => name);

describe("the flat list of commands", () => {
  it("has every command the person may run, each with its first sentence", () => {
    const sam = listCommands(as("sam@acme.com"));
    const about = sam.find(({ name }) => name === "app.list")?.about ?? "";
    expect(about).toMatch(/^Lists .*\.$/);
    expect(about).not.toContain(". ");
    expect(new Set(sam.map(({ name }) => name.split(".")[0])).size).toBeGreaterThan(10);
  });

  it("leaves out what the role can't run and what the surface doesn't offer", () => {
    expect(names("sam@acme.com")).not.toContain("app.set");
    expect(names("li@acme.com")).toContain("app.set");
    expect(names("li@acme.com")).not.toContain("home.metric.run");
    expect(names("li@acme.com", { name: "cli" })).toContain("home.metric.run");
  });
});

describe("a command only a support account may run", () => {
  const support = (surface: Surface) => ({ ...supportContext("/nowhere", CUBE), surface });

  it("is left out for everyone else", async () => {
    for (const surface of [CHAT, { name: "cli" } as const]) {
      const sam = as("sam@acme.com", surface);
      expect(listGroups(sam).map(({ group }) => group)).not.toContain("feedback");
      await expect(runCommand("command.list", { group: "feedback" }, sam)).resolves.toMatchObject({
        ok: false,
        error: { code: "not_found" },
      });
      await expect(
        runCommand("command.describe", { name: "feedback.file" }, sam),
      ).resolves.toMatchObject({ ok: false, error: { code: "not_found" } });
    }
  });

  it("is listed for the support account in the chat and on the CLI", async () => {
    for (const surface of [CHAT, { name: "cli" } as const]) {
      expect(listGroups(support(surface))).toContainEqual({
        group: "feedback",
        about: "File an issue with the Dipper team about a problem in Dipper.",
      });
      await expect(
        runCommand("command.list", { group: "feedback" }, support(surface)),
      ).resolves.toEqual({
        ok: true,
        result: {
          commands: [
            {
              name: "feedback.file",
              about: "Files an issue with the Dipper team about a problem in Dipper itself.",
            },
          ],
        },
      });
      await expect(
        runCommand("command.describe", { name: "feedback.file" }, support(surface)),
      ).resolves.toMatchObject({
        ok: true,
        result: { name: "feedback.file", effects: "external" },
      });
    }
  });

  it("is left out of the external MCP, as every external command is", () => {
    const groups = listGroups(support({ name: "mcp", scope: "write" }));
    expect(groups.map(({ group }) => group)).not.toContain("feedback");
  });
});

describe("the catalog for context.publish", () => {
  const name = "context.publish";
  const group = "context";

  it("lists and describes it for an admin with the viewer role", async () => {
    const admin = as("nia@acme.com");
    expect(listCommands(admin).map((command) => command.name)).toContain(name);
    const listed = await runCommand("command.list", { group }, admin);
    expect(listed).toMatchObject({ ok: true });
    expect(JSON.stringify(listed)).toContain(`"name":"${name}"`);
    await expect(runCommand("command.describe", { name }, admin)).resolves.toMatchObject({
      ok: true,
      result: { name, effects: "write", role: "viewer" },
    });
  });

  it.each([
    { account: "a developer", context: as("omar@acme.com") },
    {
      account: "a support account",
      context: { ...supportContext("/nowhere", CUBE), surface: CHAT },
    },
  ])("hides it from $account", async ({ context }) => {
    expect(listCommands(context).map((command) => command.name)).not.toContain(name);
    const listed = await runCommand("command.list", { group }, context);
    expect(listed).toMatchObject({ ok: true });
    expect(JSON.stringify(listed)).not.toContain(`"name":"${name}"`);
    await expect(runCommand("command.describe", { name }, context)).resolves.toMatchObject({
      ok: false,
      error: { code: "not_found" },
    });
  });
});

describe("the home page's commands", () => {
  it("let the in-app agent read and choose the person's Home, and not read a tile", () => {
    expect(names("sam@acme.com")).toEqual(expect.arrayContaining(["home.metric.list", "home.set"]));
    expect(names("sam@acme.com")).not.toContain("home.metric.run");
    expect(names("sam@acme.com", { name: "cli" })).toContain("home.metric.run");
  });

  it("let Claude and ChatGPT read the person's Home, and not change it", () => {
    const mcp: Surface = { name: "mcp", scope: "write" };
    expect(names("sam@acme.com", mcp)).toContain("home.metric.list");
    expect(names("sam@acme.com", mcp)).not.toContain("home.set");
  });
});

describe("the catalog on an MCP connection that only reads", () => {
  const readOnly = (email: string) => as(email, { name: "mcp", scope: "read" });
  const effectsOf = new Map(commands.map((command) => [command.name, command.effects]));
  const Listed = Type.Object({
    ok: Type.Literal(true),
    result: Type.Object({ commands: Type.Array(Type.Object({ name: Type.String() })) }),
  });

  it("lists no write command in any group, even for a developer", async () => {
    const omar = readOnly("omar@acme.com");
    const listedNames: string[] = [];
    for (const { group } of listGroups(omar)) {
      const answer = Value.Parse(Listed, await runCommand("command.list", { group }, omar));
      listedNames.push(...answer.result.commands.map(({ name }) => name));
    }
    expect(listedNames).toContain("app.list");
    expect(listedNames.filter((name) => effectsOf.get(name) !== "read")).toEqual([]);
  });

  it("describes no write command", async () => {
    for (const name of ["app.set", "term.publish", "load.start"]) {
      await expect(
        runCommand("command.describe", { name }, readOnly("omar@acme.com")),
      ).resolves.toMatchObject({ ok: false, error: { code: "not_found" } });
    }
    await expect(
      runCommand("command.describe", { name: "app.list" }, readOnly("omar@acme.com")),
    ).resolves.toMatchObject({ ok: true });
  });
});

describe("command.describe", () => {
  it("gives one command's description, effects, role, and input schema", async () => {
    await expect(
      runCommand("command.describe", { name: "app.set" }, as("li@acme.com")),
    ).resolves.toMatchObject({
      ok: true,
      result: {
        name: "app.set",
        effects: "write",
        role: "editor",
        input: { type: "object", required: ["app"] },
      },
    });
  });

  it("gives the input schema as JSON Schema 2020-12, with a tuple's list under prefixItems", async () => {
    const described = await runCommand(
      "command.describe",
      { name: "query.run" },
      as("sam@acme.com"),
    );
    const text = JSON.stringify(described);
    expect(described).toMatchObject({ ok: true, result: { name: "query.run" } });
    expect(text).toContain('"prefixItems":[');
    expect(text).not.toContain('"items":[');
    expect(text).not.toContain('"additionalItems"');
  });

  it("says when to use a command over one like it, where the command says", async () => {
    const described = await runCommand(
      "command.describe",
      { name: "metric.list" },
      as("li@acme.com"),
    );
    const guidance = commands.find(({ name }) => name === "metric.list")?.guidance;
    expect(guidance).toContain("discover");
    expect(described).toMatchObject({ ok: true, result: { guidance } });
  });

  it("refuses a command the person can't run", async () => {
    await expect(
      runCommand("command.describe", { name: "app.set" }, as("sam@acme.com")),
    ).resolves.toMatchObject({ ok: false, error: { code: "not_found" } });
  });
});

/** A command's input as command.describe gives it, for a command that takes a list of ops. */
const OpsInput = Type.Object({
  input: Type.Object({
    properties: Type.Object({
      ops: Type.Object({ description: Type.Optional(Type.String()), items: Type.Unknown() }),
    }),
  }),
});

/** The ops listed by name, each with one line about it. */
const Listed = Type.Object({
  anyOf: Type.Array(
    Type.Object({
      properties: Type.Object({ op: Type.Object({ const: Type.String() }) }),
      description: Type.String(),
    }),
  ),
});

async function describeOps(input: { name: string; op?: string }) {
  const answer = await runCommand("command.describe", input, as("omar@acme.com"));
  if (!answer.ok) {
    throw new Error(answer.error.message);
  }
  const { ops } = Value.Parse(OpsInput, answer.result).input.properties;
  return { size: JSON.stringify(answer.result).length, ops };
}

describe("command.describe for a command that takes a list of ops", () => {
  it.each([
    { name: "app.edit", some: ["component.add", "layout.resize", "callout.remove"] },
    { name: "access.edit", some: ["person.add", "group.create", "scope.remove"] },
  ])(
    "lists $name's ops by name, each with one line that starts with what it does",
    async ({ name, some }) => {
      const { ops } = await describeOps({ name });
      const listed = Value.Parse(Listed, ops.items).anyOf;
      expect(listed.map(({ properties }) => properties.op.const)).toEqual(
        expect.arrayContaining(some),
      );
      for (const { description } of listed) {
        expect(description).toMatch(/^[A-Z][a-z]+s .*\.$/);
        expect(description).not.toContain(". ");
      }
      expect(ops.description).toContain("command.describe with op");
    },
  );

  it("keeps app.edit's description short", async () => {
    expect((await describeOps({ name: "app.edit" })).size).toBeLessThan(5 * 1024);
  });

  it("gives one op's whole schema, as the full schema has it", async () => {
    const command = commands.find(({ name }) => name === "app.edit");
    const whole = JSON.stringify(command === undefined ? {} : describeCommand(command).input);
    const { ops, size } = await describeOps({ name: "app.edit", op: "component.add" });
    expect(ops.items).toMatchObject({
      properties: { op: { const: "component.add" }, component: {}, at: {} },
    });
    expect(whole).toContain(JSON.stringify(ops.items));
    expect(size).toBeGreaterThan(20 * 1024);
  });

  it("gives an access op's fields", async () => {
    const { ops } = await describeOps({ name: "access.edit", op: "group.create" });
    expect(ops.items).toMatchObject({
      properties: { op: { const: "group.create" }, group: {}, description: {}, people: {} },
    });
  });

  it("refuses an op the command doesn't have, naming the ones it has", async () => {
    const answer = await runCommand(
      "command.describe",
      { name: "app.edit", op: "component.paint" },
      as("omar@acme.com"),
    );
    expect(answer).toMatchObject({ ok: false, error: { code: "not_found" } });
    expect(JSON.stringify(answer)).toContain("component.add, component.update");
  });

  it("refuses an op for a command that takes none", async () => {
    await expect(
      runCommand("command.describe", { name: "app.set", op: "x" }, as("omar@acme.com")),
    ).resolves.toMatchObject({
      ok: false,
      error: { code: "invalid_input", message: "app.set takes no ops." },
    });
  });

  it("leaves the full schema whole for help and the external MCP", () => {
    const command = commands.find(({ name }) => name === "app.edit");
    const whole = JSON.stringify(command === undefined ? {} : describeCommand(command));
    expect(whole).toContain("reference_lines");
  });
});

describe("command.describe for an input another command describes", () => {
  it.each(["alert.create", "alert.update"])(
    "points %s's query at query.run instead of repeating it",
    async (name) => {
      const answer = await runCommand("command.describe", { name }, as("sam@acme.com"));
      const text = JSON.stringify(answer);
      expect(answer).toMatchObject({
        ok: true,
        result: { input: { properties: { query: { properties: { dates: {} } } } } },
      });
      expect(text).toContain(
        "For query.run's fields, see its tool, or command.describe query.run.",
      );
      expect(text).not.toContain("timeDimensions");
      expect(text).not.toContain("x-same-as");
      expect(text.length).toBeLessThan(8 * 1024);
    },
  );
});

describe("component setting help", () => {
  const lookup = async (selectors: Record<string, string>) =>
    runCommand(
      "command.describe",
      { name: "app.edit", op: "component.update", ...selectors },
      as("omar@acme.com"),
    );

  it.each(["component.add", "component.update"])(
    "shows only the table cell setting for %s",
    async (op) => {
      const result = await lookup({ op, type: "table", field: "cells" });
      expect(result).toMatchObject({
        ok: true,
        result: { component: { schema: { examples: [{ "sales.net_revenue": { show: "bar" } }] } } },
      });
      expect(JSON.stringify(result)).not.toContain("reference_lines");
    },
  );
  it("lists fields for a chart whose type shares a schema", async () => {
    const answer = await lookup({ type: "line" });
    expect(answer.ok).toBe(true);
    const text = JSON.stringify(answer);
    expect(text).toContain('"y_axis"');
    expect(text).toContain('"placeholder"');
  });
  it.each(["stacked_bar", "stacked_area"])(
    "exposes percent on command.describe for app.edit component.add (%s) and answer.show",
    async (type) => {
      const edit = await lookup({ op: "component.add", type, field: "percent" });
      expect(edit.ok).toBe(true);
      expect(JSON.stringify(edit)).toContain("normalizes each bucket to 100%");
      const shown = await runCommand(
        "command.describe",
        { name: "answer.show" },
        as("omar@acme.com"),
      );
      expect(shown.ok).toBe(true);
      expect(JSON.stringify(shown)).toContain('"percent"');
      expect(JSON.stringify(shown)).toContain("normalizes each bucket to 100%");
    },
  );
  it.each([
    [{ field: "cells" }, "type"],
    [{ type: "pie" }, "table"],
    [{ type: "table", field: "bars" }, "cells"],
    [{ op: "layout.move", type: "table" }, "component.update"],
    [{ name: "app.get", type: "table" }, "app.edit"],
  ] as const)("explains invalid selectors %o", async (selectors, hint) => {
    const answer = await lookup(selectors);
    expect(answer.ok ? undefined : answer.error.message).toContain(hint);
  });
});

describe("COMMAND_GROUPS", () => {
  it("lists every registered command group once with a non-empty summary", () => {
    const listed = COMMAND_GROUPS.map(({ group }) => group);
    const registered = [...new Set(commands.map(({ name }) => commandGroup(name)))];
    expect(new Set(listed).size).toBe(listed.length);
    expect(listed.toSorted()).toEqual(registered.toSorted());
    expect(
      COMMAND_GROUPS.filter(({ about }) => about.trim().length === 0).map(({ group }) => group),
    ).toEqual([]);
  });
});
