// whoami, a person's own name, and their connected apps and sign-ins.
import { describe, expect, it } from "bun:test";
import type { AccountStore } from "../access/accounts.ts";
import type { Context, Surface } from "../command.ts";
import { runCommand } from "../registry.ts";
import { memoryAccounts, SAMS_BROWSER, SAMS_CLAUDE } from "../test/accounts.ts";
import { clientRepo, contextIn, failed } from "./client-repo.ts";

const CUBE = { apiUrl: "http://127.0.0.1:1", secret: "test" };
const SESSION: Surface = { name: "web", via: "session" };
const repoDir = await clientRepo(false);

const contextAs = (email: string, more: Partial<Context> = {}): Context => ({
  ...contextIn(repoDir, email, CUBE),
  ...more,
});

const signedIn = (email: string, accounts: AccountStore, more: Partial<Context> = {}): Context =>
  contextAs(email, { surface: SESSION, accounts, signsIn: true, ...more });

const NEEDS_SERVER =
  "Dipper's web server keeps sign-ins, so this needs it running. Start it and try again.";
const NO_SIGN_IN =
  "Nobody signs in to this Dipper, so it keeps no accounts, tokens, sign-ins, or connected apps.";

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
    const name = { name: "Sam" };
    expect(
      await runCommand("person.name.set", name, contextAs("sam@acme.com", { signsIn: true })),
    ).toEqual(failed("not_set_up", NEEDS_SERVER));
    expect(await runCommand("person.name.set", name, contextAs("sam@acme.com"))).toEqual(
      failed("not_set_up", NO_SIGN_IN),
    );
  });
});

describe("connection.* and session.*", () => {
  it("show a person only their own, and mark the sign-in the call came from", async () => {
    const sam = signedIn("sam@acme.com", memoryAccounts(), {
      currentSession: async () => Promise.resolve("s1"),
    });
    expect(await runCommand("connection.list", {}, sam)).toEqual({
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
      ["connection", "c2"],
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
    expect(await runCommand("connection.revoke", { id: "c1" }, maya)).toEqual({
      ok: true,
      result: { id: "c1" },
    });
    expect(await runCommand("session.revoke", { id: "s1" }, sam)).toEqual({
      ok: true,
      result: { id: "s1" },
    });
    expect(await runCommand("connection.list", {}, sam)).toEqual({ ok: true, result: [] });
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
      for (const name of ["connection.list", "session.list", "token.list"]) {
        expect(await runCommand(name, {}, context)).toMatchObject({ ok: false });
      }
      for (const name of ["connection.revoke", "session.revoke"]) {
        expect(await runCommand(name, { id: "s1" }, context)).toMatchObject({ ok: false });
      }
    }
    expect(await accounts.sessions()).toHaveLength(2);
  });

  it("say the CLI needs the web server when it runs without one", async () => {
    const cli = contextAs("sam@acme.com", { signsIn: true });
    for (const name of ["connection.list", "session.list", "token.list"]) {
      expect(await runCommand(name, {}, cli)).toEqual(failed("not_set_up", NEEDS_SERVER));
    }
    expect(await runCommand("session.list", {}, contextAs("sam@acme.com"))).toEqual(
      failed("not_set_up", NO_SIGN_IN),
    );
  });
});
