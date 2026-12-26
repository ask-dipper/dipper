// whoami, a person's own name, and their connected apps and sign-ins.
import { describe, expect, it } from "bun:test";
import { memoryFluency } from "../access/fluency.ts";
import type { AccountStore } from "../access/accounts.ts";
import type { Context } from "../command.ts";
import type { Surface } from "../calls/caller.ts";
import { runCommand } from "../registry.ts";
import { memoryAccounts, SAMS_BROWSER, SAMS_CLAUDE } from "../test/accounts.ts";
import { clientRepo, contextIn, failed } from "../test/client-repo.ts";

const CUBE = { apiUrl: "http://127.0.0.1:1", secret: "test" };
const SESSION: Surface = { name: "web", via: "session" };
const repoDir = await clientRepo(false);

const contextAs = (email: string, more: Partial<Context> = {}): Context => ({
  ...contextIn(repoDir, email, CUBE),
  ...more,
});

const signedIn = (email: string, accounts: AccountStore, more: Partial<Context> = {}): Context =>
  contextAs(email, { surface: SESSION, accounts, signsIn: true, ...more });

const needsServer = (what: string) =>
  failed(
    "not_set_up",
    `${what} needs Dipper's running web server. Start it, or run dipper login to use a hosted one.`,
  );

describe("whoami", () => {
  it("tells a viewer their own role, groups, scopes, admins, and connection", async () => {
    const reply = await runCommand("whoami", {}, signedIn("sam@acme.com", memoryAccounts()));
    expect(reply).toMatchObject({
      ok: true,
      result: {
        email: "sam@acme.com",
        name: "Sam",
        role: "viewer",
        admin: false,
        support: false,
        admins: ["maya@acme.com", "nia@acme.com"],
        groups: ["everyone", "finance"],
        scopes: [],
        connection: { surface: "web", via: "session", write: true },
      },
    });
  });

  it("answers without sign-in's store, just with no name", async () => {
    const reply = await runCommand("whoami", {}, contextAs("sam@acme.com"));
    expect(reply).toMatchObject({ ok: true, result: { connection: { surface: "cli" } } });
    expect(reply.ok && reply.result).not.toHaveProperty("name");
  });

  it("masks workspace emails for a viewer without pii on model surfaces", async () => {
    const surfaces: Surface[] = [{ name: "chat" }, { name: "mcp" }];
    for (const surface of surfaces) {
      expect(await runCommand("whoami", {}, contextAs("sam@acme.com", { surface }))).toMatchObject({
        ok: true,
        result: { email: "[email]", role: "viewer", admins: ["[email]", "[email]"] },
      });
    }
  });

  it("says when the connection only reads", async () => {
    const surfaces: Surface[] = [{ name: "web", via: "token" }, { name: "mcp" }];
    for (const surface of surfaces) {
      expect(await runCommand("whoami", {}, contextAs("sam@acme.com", { surface }))).toMatchObject({
        ok: true,
        result: { connection: { surface: surface.name, write: false } },
      });
    }
  });
});

describe("person.name.set", () => {
  it("renames only the caller, trimmed", async () => {
    const accounts = memoryAccounts();
    const sam = signedIn("sam@acme.com", accounts);
    expect(await runCommand("person.name.set", { name: " Sam Rivera " }, sam)).toEqual({
      ok: true,
      result: { email: "sam@acme.com", name: "Sam Rivera" },
    });
    expect(await runCommand("whoami", {}, sam)).toMatchObject({ result: { name: "Sam Rivera" } });
    expect(await accounts.profile("maya@acme.com")).toEqual({ name: "Maya" });
  });

  it("never renames the person the local picker shows", async () => {
    const accounts = memoryAccounts();
    const picked = signedIn("sam@acme.com", accounts, { surface: { name: "web", via: "picker" } });
    expect(await runCommand("person.name.set", { name: "Eve" }, picked)).toMatchObject({
      ok: false,
      error: { code: "forbidden" },
    });
    expect(await accounts.profile("sam@acme.com")).toEqual({ name: "Sam" });
  });

  it("refuses a blank or long name, someone with no account, and a place with no accounts", async () => {
    const sam = signedIn("sam@acme.com", memoryAccounts());
    for (const name of ["  ", "x".repeat(81)]) {
      expect(await runCommand("person.name.set", { name }, sam)).toMatchObject({
        ok: false,
        error: { code: "invalid_input" },
      });
    }
    const li = signedIn("li@acme.com", memoryAccounts());
    expect(await runCommand("person.name.set", { name: "Li" }, li)).toMatchObject({
      ok: false,
      error: { code: "not_found" },
    });
    expect(await runCommand("person.name.set", { name: "Sam" }, contextAs("sam@acme.com"))).toEqual(
      needsServer("Changing your name"),
    );
  });
});

describe("connection.* and session.*", () => {
  it("show a person only their own, and mark the sign-in the call came from", async () => {
    const sam = signedIn("sam@acme.com", memoryAccounts(), {
      currentSession: async () => Promise.resolve("s1"),
    });
    expect(await runCommand("connected_app.list", {}, sam)).toEqual({
      ok: true,
      result: [SAMS_CLAUDE],
    });
    expect(await runCommand("session.list", {}, sam)).toEqual({
      ok: true,
      result: [{ ...SAMS_BROWSER, current: true }],
    });
  });

  it("let an admin list and end everyone's, and nobody else", async () => {
    const accounts = memoryAccounts();
    const sam = signedIn("sam@acme.com", accounts);
    const maya = signedIn("maya@acme.com", accounts);
    for (const [group, others] of [
      ["connected_app", "c2"],
      ["session", "s2"],
    ] as const) {
      expect(await runCommand(`${group}.list`, { everyone: true }, sam)).toMatchObject({
        ok: false,
        error: { code: "forbidden" },
      });
      expect(await runCommand(`${group}.revoke`, { id: others }, sam)).toMatchObject({
        ok: false,
        error: { code: "not_found" },
      });
      expect(await runCommand(`${group}.list`, { everyone: true }, maya)).toMatchObject({
        ok: true,
        result: [{ owner: "sam@acme.com" }, { owner: "maya@acme.com" }],
      });
    }
    expect(await runCommand("connected_app.revoke", { id: "c1" }, maya)).toEqual({
      ok: true,
      result: { id: "c1" },
    });
    expect(await runCommand("session.revoke", { id: "s1" }, sam)).toEqual({
      ok: true,
      result: { id: "s1" },
    });
    expect(await runCommand("connected_app.list", {}, sam)).toEqual({ ok: true, result: [] });
    expect(await runCommand("session.list", {}, sam)).toEqual({ ok: true, result: [] });
  });

  it("are never reached by a personal token, a picked person, an app, or the agent", async () => {
    const surfaces: Surface[] = [
      { name: "web", via: "token" },
      { name: "web", via: "picker" },
      { name: "mcp", scope: "write", profile: "developer" },
      { name: "chat" },
    ];
    const accounts = memoryAccounts();
    for (const surface of surfaces) {
      const context = signedIn("maya@acme.com", accounts, { surface });
      for (const name of ["connected_app.list", "session.list", "token.list"]) {
        expect(await runCommand(name, {}, context)).toMatchObject({ ok: false });
      }
      for (const name of ["connected_app.revoke", "session.revoke"]) {
        expect(await runCommand(name, { id: "s1" }, context)).toMatchObject({ ok: false });
      }
    }
    expect(await accounts.sessions()).toHaveLength(2);
  });

  it("say what is missing where sign-in keeps nothing: the web server, or sign-in itself", async () => {
    for (const [name, what] of [
      ["connected_app.list", "connected apps"],
      ["session.list", "sign-ins"],
      ["token.list", "tokens"],
    ] as const) {
      expect(await runCommand(name, {}, contextAs("sam@acme.com"))).toEqual(
        needsServer(`Seeing or changing ${what}`),
      );
      expect(await runCommand(name, {}, contextAs("sam@acme.com", { served: true }))).toEqual(
        failed(
          "not_set_up",
          `Nobody signs in to this Dipper, so it keeps no ${what}. Set DIPPER_AUTH_SECRET first.`,
        ),
      );
    }
  });

  it("work for a CLI signed in to write, and refuse one that only reads", async () => {
    const accounts = memoryAccounts();
    const from = (scope: "read" | "write") =>
      signedIn("sam@acme.com", accounts, { surface: { name: "cli", via: "signin", scope } });
    for (const name of ["connected_app.list", "session.list"]) {
      expect(await runCommand(name, {}, from("write"))).toMatchObject({ ok: true });
      expect(await runCommand(name, {}, from("read"))).toMatchObject({
        ok: false,
        error: { code: "forbidden" },
      });
    }
    expect(await runCommand("whoami", {}, from("read"))).toMatchObject({
      result: { connection: { surface: "cli", via: "signin", write: false } },
    });
  });
});

describe("person.fluency.set", () => {
  it("starts from what the role does, then keeps each person's own choice", async () => {
    const fluency = memoryFluency();
    const levelOf = async (email: string) => {
      const reply = await runCommand("whoami", {}, contextAs(email, { fluency }));
      return reply.ok ? reply.result : reply;
    };
    expect(await levelOf("sam@acme.com")).toMatchObject({ fluency: "plain" });
    expect(await levelOf("omar@acme.com")).toMatchObject({ fluency: "engineer" });
    const sam = contextAs("Sam@acme.com", { fluency });
    expect(await runCommand("person.fluency.set", { fluency: "technical" }, sam)).toEqual({
      ok: true,
      result: { fluency: "technical" },
    });
    expect(await levelOf("sam@acme.com")).toMatchObject({ fluency: "technical", role: "viewer" });
    expect(await levelOf("omar@acme.com")).toMatchObject({ fluency: "engineer" });
  });

  it("refuses where nothing keeps it", async () => {
    const reply = await runCommand(
      "person.fluency.set",
      { fluency: "data" },
      contextAs("sam@acme.com"),
    );
    expect(reply).toMatchObject({ ok: false, error: { code: "not_set_up" } });
  });
});
