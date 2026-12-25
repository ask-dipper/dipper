// The rules that differ by surface, which run inside the command layer so no adapter has to repeat
// them (concept/commands.md).
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import Type from "typebox";
import { Value } from "typebox/value";
import { beforeAll, describe, expect, it } from "bun:test";
import { findPerson } from "./access/access.ts";
import { readAccessFile } from "./access/file.ts";
import type { Context } from "./command.ts";
import type { Surface } from "./calls/caller.ts";
import { commands, commandsOn, downloadDataset, runCommand } from "./registry.ts";
import { contactsMaskedFor, offers } from "./surface.ts";
import { clientRepo, contextIn, fixtureRepo, LOCKED, SALES } from "./test/client-repo.ts";
import { testContext } from "./test/context.ts";
import { memoryStore } from "./test/tokens.ts";

let repoDir: string;
let access: string;

beforeAll(async () => {
  repoDir = await fixtureRepo({ contactDetails: true });
  access = await readAccessFile(repoDir);
});

/** No command in these tests reaches Cube. */
const CUBE = { apiUrl: "http://127.0.0.1:1", secret: "test" };

function contextAs(email: string, surface: Surface): Context {
  return testContext({
    person: findPerson(access, email),
    cube: CUBE,
    repoDir,
    surface,
    tokens: memoryStore(),
  });
}

const CLI: Surface = { name: "cli", via: "process", scope: "write" };
const OPERATOR: Surface = { name: "cli", via: "operator", scope: "write" };
const LOGIN: Surface = { name: "cli", via: "signin", scope: "write" };
const LOGIN_READS: Surface = { name: "cli", via: "signin", scope: "read" };
const CLI_TOKEN: Surface = { name: "cli", via: "token", scope: "read" };
const MCP: Surface = { name: "mcp" };
const SESSION: Surface = { name: "web", via: "session" };
const PICKER: Surface = { name: "web", via: "picker" };
const TOKEN: Surface = { name: "web", via: "token" };
const RENDER: Surface = { name: "web", via: "render" };
const CHAT: Surface = { name: "chat" };

const forbidden = (message: string) =>
  ({ ok: false, error: { code: "forbidden", message } }) as const;
const unknown = (message: string) =>
  ({ ok: false, error: { code: "unknown_command", message } }) as const;

const NOT_SIGNED_IN = "Only someone signed in to Dipper, or on its CLI, can see or change tokens.";
const CLI_READS =
  "This sign-in to Dipper only reads. Run dipper login without --read-only to make changes.";
const SIGN_IN = "Sign in to Dipper to change anything.";

describe("on the web", () => {
  it("runs a write command for someone signed in or picked, never for a personal or render token", async () => {
    const input = { app: "sales", title: "Sales by week" };
    const asLi = async (surface: Surface) =>
      runCommand("app.set", input, {
        ...contextIn(await clientRepo(false), "li@acme.com", CUBE),
        surface,
      });
    expect(await asLi(TOKEN)).toEqual(forbidden(SIGN_IN));
    expect(await asLi(RENDER)).toEqual(forbidden(SIGN_IN));
    for (const surface of [SESSION, PICKER]) {
      expect(await asLi(surface)).toMatchObject({
        ok: true,
        result: { title: "Sales by week" },
      });
    }
  });

  it("holds a picked person to their role and to an app's lock", async () => {
    const input = { app: "sales", title: "Sales by week" };
    const picked = (repo: string, email: string) => ({
      ...contextIn(repo, email, CUBE),
      surface: PICKER,
    });
    expect(
      await runCommand("app.set", input, picked(await clientRepo(false), "sam@acme.com")),
    ).toMatchObject({ ok: false, error: { code: "forbidden" } });
    const locked = await clientRepo(false, SALES.replace("owner:", "locked: true\nowner:"));
    expect(await runCommand("app.set", input, picked(locked, "omar@acme.com"))).toEqual(LOCKED);
    expect(await runCommand("app.set", input, picked(locked, "li@acme.com"))).toMatchObject({
      ok: true,
    });
  });

  it("names a command it doesn't have", async () => {
    expect(await runCommand("nope", {}, contextAs("sam@acme.com", SESSION))).toEqual(
      unknown("The web API has no command named nope."),
    );
  });
});

describe("an external command", () => {
  const input = { title: "The chart is blank", body: "Weekly sales drew nothing." };

  it("only files in chat and from a CLI that may write, for developers, admins and support", async () => {
    const sent: string[] = [];
    const issues = {
      file: async ({ body }: { body: string }) => {
        sent.push(body);
        return Promise.resolve({ url: "https://example.org/issues/1", number: 1 });
      },
    };
    for (const email of ["dev@acme.com", "maya@acme.com", "support@dipper.dev"]) {
      const owner = contextAs(email, CHAT);
      const person = owner.person.support
        ? { ...owner.person, role: "viewer" as const }
        : owner.person;
      const result = await runCommand("feedback.file", input, { ...owner, person, issues });
      expect(result.ok).toBe(true);
      expect(sent.at(-1)).toContain(email);
    }
    for (const email of ["sam@acme.com", "priya@acme.com"]) {
      expect(
        await runCommand("feedback.file", input, { ...contextAs(email, CHAT), issues }),
      ).toMatchObject({ ok: false, error: { code: "forbidden" } });
    }
    for (const surface of [MCP, SESSION, PICKER, TOKEN, RENDER]) {
      expect(
        await runCommand("feedback.file", input, {
          ...contextAs("support@dipper.dev", surface),
          issues,
        }),
      ).toMatchObject({ ok: false, error: { code: "unknown_command" } });
    }
    expect(sent).toHaveLength(3);
    const cli = async (surface: Surface) =>
      runCommand("feedback.file", input, { ...contextAs("dev@acme.com", surface), issues });
    for (const surface of [CLI, OPERATOR, LOGIN]) {
      expect(await cli(surface)).toMatchObject({ ok: true });
    }
    for (const surface of [LOGIN_READS, CLI_TOKEN]) {
      expect(await cli(surface)).toEqual(forbidden(CLI_READS));
    }
    expect(sent).toHaveLength(6);
  });
});

describe("the token store", () => {
  it("is reached only by someone signed in or on a CLI that writes, never through the picker", async () => {
    const input = { name: "Script", days: 7 };
    const create = async (surface: Surface) =>
      runCommand("token.create", input, contextAs("sam@acme.com", surface));
    expect(await create(PICKER)).toEqual(forbidden(NOT_SIGNED_IN));
    expect(await create(TOKEN)).toEqual(forbidden(SIGN_IN));
    expect(await create(RENDER)).toEqual(forbidden(SIGN_IN));
    for (const surface of [SESSION, CLI, OPERATOR, LOGIN]) {
      expect(await create(surface)).toMatchObject({
        ok: true,
        result: { owner: "sam@acme.com" },
      });
    }
    for (const surface of [LOGIN_READS, CLI_TOKEN]) {
      expect(await create(surface)).toEqual(forbidden(CLI_READS));
      const listing = await runCommand("token.list", {}, contextAs("sam@acme.com", surface));
      expect(listing).toEqual(forbidden(CLI_READS));
    }
    for (const surface of [PICKER, TOKEN, RENDER]) {
      expect(await runCommand("token.list", {}, contextAs("sam@acme.com", surface))).toEqual(
        forbidden(NOT_SIGNED_IN),
      );
    }
    for (const surface of [SESSION, CLI]) {
      expect(await runCommand("token.list", {}, contextAs("sam@acme.com", surface))).toEqual({
        ok: true,
        result: [],
      });
    }
  });
});

describe("the external MCP", () => {
  it("reaches only commands with an MCP adapter", async () => {
    const sam = contextAs("sam@acme.com", MCP);
    for (const name of ["nope", "token.create", "token.list", "export.app", "export.dataset"]) {
      expect(await runCommand(name, {}, sam)).toEqual(
        unknown(`The MCP server has no command named ${name}.`),
      );
    }
    expect(await runCommand("calendar.get", {}, sam)).toMatchObject({ ok: true });
  });

  it("refuses the streamed dataset download too", async () => {
    const input = { app: "weekly-sales", dataset: "by_channel" };
    expect(await downloadDataset(input, contextAs("sam@acme.com", MCP))).toEqual(
      unknown("The MCP server has no command named export.dataset."),
    );
  });
});

/** What no profile may offer (concept/external-mcp.md#profiles), by group or by whole name. */
const NEVER_ON_MCP =
  /^(?:(?:ai\.key|ai\.provider|answer|connected_app|export|mcp|session|token)\..+|ai\.model\.test|app\.add_answer|connection\.(?:read|remove|save)|source\.key\.set|view\.set|web\.read)$/u;

it("offers no MCP profile a command that takes a secret, grants access, or needs the chat or a browser", () => {
  const never = commands.filter(
    ({ name, effects }) => NEVER_ON_MCP.test(name) || effects === "external",
  );
  // A renamed key command would leave the pattern, and this check, behind.
  const names = new Set(never.map(({ name }) => name));
  const known = [
    "ai.key.set",
    "connection.save",
    "mcp.secret.set",
    "source.key.set",
    "token.create",
  ];
  expect(known.filter((name) => !names.has(name))).toEqual([]);
  expect(never.filter(({ mcp }) => mcp !== false).map(({ name }) => name)).toEqual([]);
});

describe("the CLI and the web", () => {
  it("send results unmasked, since no model reads them", async () => {
    for (const surface of [CLI, SESSION, PICKER, TOKEN, RENDER]) {
      const reply = await runCommand("app.list", {}, contextAs("sam@acme.com", surface));
      expect(reply).toMatchObject({ ok: true });
      const apps = Value.Parse(
        Type.Array(Type.Record(Type.String(), Type.Unknown())),
        reply.ok ? reply.result : undefined,
      );
      expect(apps.find((app) => app["id"] === "products")).toBeDefined();
      expect(apps.find((app) => app["id"] === "weekly-sales")).toMatchObject({
        description: "Ask sam@acme.com or call 555-123-4567.",
      });
    }
  });
});

describe("the in-app agent", () => {
  it("leaves out commands with no agent adapter", async () => {
    const sam = contextAs("sam@acme.com", CHAT);
    for (const name of [
      "token.create",
      "token.list",
      "export.app",
      "export.dataset",
      "access.get",
    ]) {
      expect(await runCommand(name, {}, sam)).toEqual(
        unknown(`There is no command named ${name}. command.list lists them.`),
      );
    }
    expect(await runCommand("calendar.get", {}, sam)).toMatchObject({ ok: true });
  });
});

describe("the CLI", () => {
  it("has every command, and its help lists them unless the credential only reads", () => {
    for (const surface of [CLI, OPERATOR, LOGIN, LOGIN_READS, CLI_TOKEN]) {
      expect(commands.filter((command) => !offers(surface, command))).toEqual([]);
    }
    expect(commandsOn(CLI)).toEqual(commands);
  });

  it("changes nothing with a credential that only reads, even one marked to write", async () => {
    const both: Surface = { name: "cli", via: "token", scope: "write" };
    for (const surface of [LOGIN_READS, CLI_TOKEN, both]) {
      const dev = contextAs("dev@acme.com", surface);
      const input = { app: "sales", title: "Sales by week" };
      expect(await runCommand("app.set", input, dev)).toEqual(forbidden(CLI_READS));
      expect(await runCommand("code.run", { code: "1" }, dev)).toEqual(forbidden(CLI_READS));
      expect(await runCommand("calendar.get", {}, dev)).toMatchObject({ ok: true });
    }
  });

  it("says the web server is missing, not a setting, for work only the server does", async () => {
    const { tokens: _tokens, ...alone } = contextAs("maya@acme.com", CLI);
    const calls = [
      ["token.list", {}],
      ["access.person.invite", { email: "sam@acme.com" }],
      ["home.mirror.refresh", {}],
    ] as const;
    for (const [name, input] of calls) {
      const reply = await runCommand(name, input, alone);
      expect(reply).toMatchObject({ ok: false, error: { code: "not_set_up" } });
      expect(JSON.stringify(reply)).toContain("needs Dipper's running web server");
      const served = await runCommand(name, input, { ...alone, served: true });
      expect(served).toMatchObject({ ok: false, error: { code: "not_set_up" } });
      expect(JSON.stringify(served)).not.toContain("running web server");
    }
  });

  it("names a command it doesn't have and points to its help", async () => {
    expect(await runCommand("nope", {}, contextAs("sam@acme.com", CLI))).toEqual(
      unknown("There is no command named nope. Run dipper --help."),
    );
  });
});

describe("the streamed dataset download", () => {
  it("runs the command's own checks", async () => {
    expect(
      await downloadDataset({ app: "weekly-sales" }, contextAs("sam@acme.com", SESSION)),
    ).toMatchObject({ ok: false, error: { code: "invalid_input" } });
  });
});

it("uses the person's pii scope to decide whether the model may see contact details", () => {
  const context = contextAs("sam@acme.com", CHAT);
  const person = { ...context.person, scopes: ["pii"] };
  expect(contactsMaskedFor(context)).toBe(true);
  expect(contactsMaskedFor({ ...context, person })).toBe(false);
  expect(contactsMaskedFor({ ...context, person, surface: MCP })).toBe(false);
});

describe("contact masking for someone who manages access", () => {
  /** The fixture with an admin and a developer who hold no pii scope. */
  async function managed(): Promise<{ dir: string; text: string }> {
    const dir = await fixtureRepo({ contactDetails: true });
    const text = (await readAccessFile(dir)).replace(
      "  - { email: sam@acme.com",
      "  - { email: ops@acme.com, role: viewer, admin: true, groups: [marketing] }\n" +
        "  - { email: build@acme.com, role: developer, groups: [marketing] }\n" +
        "  - { email: sam@acme.com",
    );
    await writeFile(join(dir, "access.yaml"), text);
    return { dir, text };
  }

  const as = (at: { dir: string; text: string }, email: string, surface: Surface): Context => ({
    ...contextAs("sam@acme.com", surface),
    person: findPerson(at.text, email),
    repoDir: at.dir,
  });

  it("shows an admin or developer without pii the workspace's own emails", async () => {
    const at = await managed();
    for (const email of ["ops@acme.com", "build@acme.com"]) {
      const reply = await runCommand("access.list", {}, as(at, email, CHAT));
      expect(JSON.stringify(reply)).toContain("sam@acme.com");
      expect(JSON.stringify(reply)).not.toContain("[email]");
    }
  });

  it("still masks phone numbers and emails access.yaml doesn't list", async () => {
    const at = await managed();
    const appFile = join(at.dir, "apps", "weekly-sales", "app.yaml");
    await writeFile(
      appFile,
      (await readFile(appFile, "utf8")).replace(
        "Ask sam@acme.com",
        "Ask sam@acme.com or jo@shopper.example",
      ),
    );
    const reply = await runCommand("app.list", {}, as(at, "ops@acme.com", MCP));
    expect(JSON.stringify(reply)).toContain("Ask sam@acme.com or [email] or call [phone].");
  });

  it("masks the workspace's emails too for everyone else without pii", async () => {
    const at = await managed();
    const reply = await runCommand("app.list", {}, as(at, "sam@acme.com", MCP));
    expect(JSON.stringify(reply)).toContain("Ask [email] or call [phone].");
  });
});
