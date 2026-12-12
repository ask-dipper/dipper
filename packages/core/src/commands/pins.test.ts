// pin.add, pin.remove, pin.list, and app.recent over a copy of the fixture client.
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { findPerson } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import type { Context, Surface } from "../command.ts";
import { runCommand } from "../registry.ts";
import * as files from "../repo/files.ts";
import { testContext } from "../test/context.ts";
import { fixtureRepo } from "./client-repo.ts";
import type { OpenStores } from "../store-types.ts";
import { memoryStores } from "../stores.ts";

const SESSION: Surface = { name: "web", via: "session" };
let repoDir: string;
let access: string;
let stores: OpenStores;
/** The instant every context reads, which tests move. */
let now: string;

beforeEach(async () => {
  repoDir = await fixtureRepo();
  access = await readAccessFile(repoDir);
  stores = memoryStores((error) => {
    throw error;
  });
  now = "2026-11-18T12:00:00.000Z";
});

afterEach(async () => {
  await rm(repoDir, { recursive: true });
});

function contextAs(email: string, surface: Surface = SESSION): Context {
  return testContext({
    person: findPerson(access, email),
    cube: { apiUrl: "http://127.0.0.1:1", secret: "test" },
    repoDir,
    now: () => new Date(now),
    surface,
    usage: stores.usage,
    pins: stores.pins,
  });
}

/** Hides an app from everyone the way a broken or archived app is hidden: app.list leaves it out. */
async function hide(app: string): Promise<() => Promise<void>> {
  const file = join(repoDir, "apps", app, "app.yaml");
  const text = await readFile(file, "utf8");
  await writeFile(file, `${text}\nnot_a_key: true\n`);
  return async () => writeFile(file, text);
}

const ok = (result: unknown) => ({ ok: true, result });

describe("pins", () => {
  it("reads only files for pins and recently opened apps that exist in the catalog", async () => {
    const maya = contextAs("maya@acme.com");
    const read = vi.spyOn(files, "repoText");
    const catalog = () =>
      read.mock.calls
        .map(([, file]) => file)
        .filter((file) => file.startsWith("apps/") || file.startsWith("hubs/"));
    await expect(runCommand("pin.list", {}, maya)).resolves.toEqual(ok([]));
    await expect(runCommand("app.recent", {}, maya)).resolves.toEqual(ok([]));
    expect(catalog()).toEqual([]);

    await runCommand("app.get", { app: "weekly-sales" }, maya);
    await stores.settled();
    await stores.pins.pin("maya@acme.com", "weekly-sales", now);
    await stores.pins.pin("maya@acme.com", "gone", now);
    for (const command of ["pin.list", "app.recent"]) {
      read.mockClear();
      await expect(runCommand(command, {}, maya)).resolves.toMatchObject(
        ok([{ id: "weekly-sales" }]),
      );
      expect(catalog()).toEqual(["apps/weekly-sales/app.yaml"]);
    }
  });

  it("are each person's own, in the order they pinned", async () => {
    const maya = contextAs("maya@acme.com");
    await runCommand("pin.add", { app: "weekly-sales" }, maya);
    now = "2026-11-18T12:05:00.000Z";
    await expect(runCommand("pin.add", { app: "margins" }, maya)).resolves.toEqual(
      ok([
        { id: "weekly-sales", pinnedAt: "2026-11-18T12:00:00.000Z" },
        { id: "margins", pinnedAt: "2026-11-18T12:05:00.000Z" },
      ]),
    );
    await expect(runCommand("pin.list", {}, contextAs("sam@acme.com"))).resolves.toEqual(ok([]));
  });

  it("keep their place when an app is pinned again", async () => {
    const maya = contextAs("maya@acme.com");
    await runCommand("pin.add", { app: "weekly-sales" }, maya);
    now = "2026-11-18T13:00:00.000Z";
    await runCommand("pin.add", { app: "margins" }, maya);
    await runCommand("pin.add", { app: "weekly-sales" }, maya);
    await expect(runCommand("pin.list", {}, maya)).resolves.toMatchObject(
      ok([{ id: "weekly-sales", pinnedAt: "2026-11-18T12:00:00.000Z" }, { id: "margins" }]),
    );
  });

  it("are removed by pin.remove, which is fine with an app that isn't pinned", async () => {
    const sam = contextAs("sam@acme.com");
    await runCommand("pin.add", { app: "weekly-sales" }, sam);
    await expect(runCommand("pin.remove", { app: "weekly-sales" }, sam)).resolves.toEqual(ok([]));
    await expect(runCommand("pin.remove", { app: "weekly-sales" }, sam)).resolves.toEqual(ok([]));
  });

  it("can't be made to an app the person can't see, or one that doesn't exist", async () => {
    const sam = contextAs("sam@acme.com");
    for (const app of ["margins", "no-such-app"]) {
      await expect(runCommand("pin.add", { app }, sam)).resolves.toEqual({
        ok: false,
        error: { code: "not_found", message: `There is no app ${app}.` },
      });
    }
    await expect(runCommand("pin.list", {}, sam)).resolves.toEqual(ok([]));
  });

  it("take one app or one hub, and say only what the one named wants", async () => {
    const sam = contextAs("sam@acme.com");
    await expect(runCommand("pin.add", { hub: "Bad Id" }, sam)).resolves.toEqual({
      ok: false,
      error: {
        code: "invalid_input",
        message: '/hub must match pattern "^[a-z0-9]+(-[a-z0-9]+)*$"',
      },
    });
    for (const input of [{}, { app: "weekly-sales", hub: "revenue" }]) {
      await expect(runCommand("pin.remove", input, sam)).resolves.toMatchObject({
        ok: false,
        error: { code: "invalid_input" },
      });
    }
  });

  it("to an app app.list no longer shows are kept but hidden, and come back with the app", async () => {
    const maya = contextAs("maya@acme.com");
    await runCommand("pin.add", { app: "margins" }, maya);
    await runCommand("pin.add", { app: "weekly-sales" }, maya);
    const restore = await hide("margins");
    await expect(runCommand("pin.list", {}, maya)).resolves.toMatchObject(
      ok([{ id: "weekly-sales" }]),
    );
    await restore();
    await expect(runCommand("pin.list", {}, maya)).resolves.toMatchObject(
      ok([{ id: "margins" }, { id: "weekly-sales" }]),
    );
  });

  it("match a person whose email changes case in access.yaml", async () => {
    await runCommand("pin.add", { app: "weekly-sales" }, contextAs("sam@acme.com"));
    access = access.replace("sam@acme.com", "Sam@Acme.com");
    await expect(runCommand("pin.list", {}, contextAs("sam@acme.com"))).resolves.toMatchObject(
      ok([{ id: "weekly-sales" }]),
    );
  });

  it("need a database to live in", async () => {
    const { pins: _pins, usage: _usage, ...bare } = contextAs("sam@acme.com", { name: "cli" });
    for (const [name, input] of [
      ["pin.add", { app: "weekly-sales" }],
      ["app.recent", {}],
    ] as const) {
      await expect(runCommand(name, input, bare)).resolves.toMatchObject({
        ok: false,
        error: { code: "not_set_up" },
      });
    }
  });
});

describe("app.recent", () => {
  const open = async (email: string, app: string, at: string) => {
    now = at;
    await runCommand("app.get", { app }, contextAs(email));
    await stores.settled();
  };

  it("lists the apps the person opened, most recently opened first, with the last time", async () => {
    await open("maya@acme.com", "weekly-sales", "2026-11-16T09:00:00.000Z");
    await open("maya@acme.com", "margins", "2026-11-17T09:00:00.000Z");
    await open("maya@acme.com", "weekly-sales", "2026-11-18T09:00:00.000Z");
    await open("sam@acme.com", "weekly-sales", "2026-11-18T10:00:00.000Z");
    // An app Sam can't see doesn't open, so it isn't one he opened.
    await open("sam@acme.com", "margins", "2026-11-18T11:00:00.000Z");
    now = "2026-11-18T12:00:00.000Z";
    await expect(runCommand("app.recent", {}, contextAs("maya@acme.com"))).resolves.toEqual(
      ok([
        { id: "weekly-sales", openedAt: "2026-11-18T09:00:00.000Z" },
        { id: "margins", openedAt: "2026-11-17T09:00:00.000Z" },
      ]),
    );
    await expect(runCommand("app.recent", {}, contextAs("sam@acme.com"))).resolves.toEqual(
      ok([{ id: "weekly-sales", openedAt: "2026-11-18T10:00:00.000Z" }]),
    );
  });

  it("counts drawing the app's parts as nothing more than the open", async () => {
    await open("sam@acme.com", "weekly-sales", "2026-11-18T09:00:00.000Z");
    now = "2026-11-18T10:00:00.000Z";
    const sam = contextAs("sam@acme.com");
    await runCommand("input.options", { app: "weekly-sales", input: "channel" }, sam);
    await stores.settled();
    await expect(runCommand("app.recent", {}, sam)).resolves.toEqual(
      ok([{ id: "weekly-sales", openedAt: "2026-11-18T09:00:00.000Z" }]),
    );
  });

  it("goes back 90 days, the days whose events keep names", async () => {
    await open("sam@acme.com", "weekly-sales", "2026-08-19T23:00:00.000Z");
    now = "2026-11-18T12:00:00.000Z";
    await expect(runCommand("app.recent", {}, contextAs("sam@acme.com"))).resolves.toEqual(ok([]));
    await open("sam@acme.com", "weekly-sales", "2026-08-20T01:00:00.000Z");
    now = "2026-11-18T12:00:00.000Z";
    await expect(runCommand("app.recent", {}, contextAs("sam@acme.com"))).resolves.toMatchObject(
      ok([{ id: "weekly-sales" }]),
    );
  });

  it("hides an app app.list no longer shows, and brings it back with the app", async () => {
    await open("maya@acme.com", "margins", "2026-11-18T09:00:00.000Z");
    const restore = await hide("margins");
    await expect(runCommand("app.recent", {}, contextAs("maya@acme.com"))).resolves.toEqual(ok([]));
    await restore();
    await expect(runCommand("app.recent", {}, contextAs("maya@acme.com"))).resolves.toMatchObject(
      ok([{ id: "margins" }]),
    );
  });
});
