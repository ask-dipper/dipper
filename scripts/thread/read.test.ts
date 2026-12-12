import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "bun:test";
import { rejectionOf } from "../test/rejection.ts";
import {
  localStacks,
  pythonSshArgs,
  readLocal,
  readRemote,
  shellQuote,
  sshArgs,
  stackDataDir,
  threadSql,
} from "./read.ts";
import { threadOf } from "./thread.ts";

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) {
    rmSync(folder, { recursive: true, force: true });
  }
});

const SCHEMA = `
create table durable_schema (singleton integer primary key, version integer not null);
create table conversations (id integer primary key, record text not null);
create table entries (id integer primary key, conversation_id integer not null, record text not null);
create table documents (id integer primary key, kind text not null, scope_kind text not null,
  owner_id integer not null, retired_at integer);
create table document_revisions (document_id integer not null, seq integer not null,
  kind text not null, content text not null, primary key (document_id, seq));
insert into durable_schema values (1, 2);`;

const user = (text: string, timestamp: number): string =>
  JSON.stringify({ kind: "pi.user", model: [{ role: "user", content: text, timestamp }] });

/** A data folder holding a chat store shaped like Pi Durable's, with the given SQL run on it. */
function stackWith(sql: string, folder = mkdtempSync(join(tmpdir(), "thread-"))): string {
  folders.push(folder);
  mkdirSync(join(folder, "agent"), { recursive: true });
  const db = new DatabaseSync(join(folder, "agent", "pi.sqlite"));
  db.exec(SCHEMA + sql);
  db.close();
  return folder;
}

const THREAD_7 = `
insert into conversations values (7, '{}');
insert into documents values (20, '"dipper.conversation"', 'conversation', 7, null);
insert into document_revisions values (20, 1, 'base', '{"owner":"old@acme.com","title":""}');
insert into document_revisions values (20, 5, 'base', '{"owner":"sam@acme.com","title":"","createdAt":"2026-01-01T00:00:00.000Z"}');
insert into document_revisions values (20, 6, 'delta', '[["s",["title"],"Net revenue"],["s",["a","b"],1]]');
insert into entries values (9, 7, '${user("Second", 2)}');
insert into entries values (8, 7, '${user("First", 1)}');
insert into entries values (10, 7, '{"kind":"pi.future","model":[{"role":"robot"}]}');
insert into entries values (11, 8, '${user("Someone else", 3)}');`;

describe("reading a thread", () => {
  it("reads Dipper's info from its latest base and later deltas, and the entries in order", () => {
    const thread = threadOf("7", readLocal(stackWith(THREAD_7), "7"));

    expect(thread).toMatchObject({
      schema: 2,
      exists: true,
      removed: false,
      info: { owner: "sam@acme.com", title: "Net revenue", createdAt: "2026-01-01T00:00:00.000Z" },
    });
    expect(thread.entries.map((entry) => entry.id)).toEqual([8, 9, 10]);
    expect(thread.entries[2]).toEqual({
      id: 10,
      raw: '{"kind":"pi.future","model":[{"role":"robot"}]}',
    });
  });

  it("says when the owner removed it, and when there is no such thread", () => {
    const folder = stackWith(`${THREAD_7} update documents set retired_at = 1 where id = 20;`);

    expect(threadOf("7", readLocal(folder, "7")).removed).toBe(true);
    expect(threadOf("8", readLocal(folder, "8")).exists).toBe(false);
  });

  it("refuses an ID that isn't a whole number, so nothing else reaches the SQL", () => {
    expect(() => threadSql("7 or 1=1")).toThrow("A thread ID is a whole number");
    expect(() => threadSql("007")).toThrow("A thread ID is a whole number");
  });

  it("says when a data folder has no chat store", () => {
    const folder = mkdtempSync(join(tmpdir(), "thread-"));
    folders.push(folder);

    expect(() => readLocal(folder, "7")).toThrow("has no chat store");
  });
});

describe("finding stacks", () => {
  it("lists Acme, then each client, that has a chat store", () => {
    const home = mkdtempSync(join(tmpdir(), "home-"));
    folders.push(home);
    stackWith("", join(home, ".dipper", "acme"));
    stackWith("", join(home, ".dipper", "clients", "zed"));
    stackWith("", join(home, ".dipper", "clients", "bee"));
    mkdirSync(join(home, ".dipper", "clients", "empty"));

    expect(localStacks(home).map(({ name }) => name)).toEqual(["acme", "bee", "zed"]);
    expect(stackDataDir("acme", home)).toBe(join(home, ".dipper", "acme"));
    expect(stackDataDir("bee", home)).toBe(join(home, ".dipper", "clients", "bee"));
  });
});

describe("reading over ssh", () => {
  it("quotes every word for the remote shell, keeping ~/ as the remote home folder", () => {
    expect(shellQuote("it's")).toBe(`'it'\\''s'`);
    expect(shellQuote("~/.dipper/acme")).toBe(`"$HOME"/'.dipper/acme'`);

    const [, , host, command] = sshArgs("box", "/srv/dipper data", "7");

    expect(host).toBe("box");
    expect(command).toMatch(
      /^sqlite3 '-readonly' '-json' '\/srv\/dipper data\/agent\/pi.sqlite' 'select /,
    );
  });

  it("never waits at a password prompt, and refuses a host that reads as an ssh option", () => {
    expect(sshArgs("box", "/srv", "7").slice(0, 2)).toEqual(["-o", "BatchMode=yes"]);
    expect(() => sshArgs("-oProxyCommand=x", "/srv", "7")).toThrow("is not an ssh host");
    expect(() => pythonSshArgs("-oProxyCommand=x", "/srv", "7")).toThrow("is not an ssh host");
  });

  it("falls back to python3 over ssh when the remote host has no sqlite3 CLI", async () => {
    const run = vi
      .fn<(args: string[]) => Promise<string>>()
      .mockRejectedValueOnce(
        Object.assign(new Error("Command failed"), {
          code: 127,
          stderr: "zsh:1: command not found: sqlite3\n",
        }),
      )
      .mockResolvedValueOnce(JSON.stringify([{ part: "schema", seq: 0, value: "2" }]));

    const rows = await readRemote("box", "/srv/dipper", "7", run);

    expect(run.mock.calls).toHaveLength(2);
    expect(run.mock.calls[0]?.[0][3]).toMatch(/^sqlite3 /);
    expect(run.mock.calls[1]?.[0][3]).toMatch(/^python3 '-c' /);
    expect(rows).toEqual([{ part: "schema", seq: 0, value: "2" }]);
  });

  it("does not fall back on other ssh errors", async () => {
    const run = vi.fn<(args: string[]) => Promise<string>>().mockRejectedValueOnce(
      Object.assign(new Error("Permission denied"), {
        code: 255,
        stderr: "Permission denied",
      }),
    );

    expect((await rejectionOf(readRemote("box", "/srv/dipper", "7", run))).message).toMatch(
      "Permission denied",
    );
    expect(run.mock.calls).toHaveLength(1);
  });
});
