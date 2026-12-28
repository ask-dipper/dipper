// A routine the workspace owns (concept/routines.md#a-routine-the-workspace-owns): handing one over,
// what it may then do, who looks after it, and taking it back.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import { identityIn } from "../access/access.ts";
import type { Context } from "../command.ts";
import { runCommand } from "../registry.ts";
import { memoryStores } from "../stores.ts";
import { clientRepo } from "../test/client-repo.ts";
import { salesCube } from "../test/drafts-repo.ts";
import { answer } from "../test/result.ts";
import { dueRoutines, fakeRunner } from "../test/routines.ts";
import type { RoutineRunner } from "./runner.ts";
import { RoutineView, type StoredRoutine } from "./schema.ts";
import { withManagers } from "./workspace.ts";

const START = new Date("2026-11-18T13:30:00.000Z").getTime(); // 8:30 in New York, a Wednesday.
const DAY = 24 * 3_600_000;
const WEEKLY = { name: "Weekly check", schedule: "0 9 * * 1", prompt: "Check last week's sales." };
/** Omar is a developer in finance and marketing, Maya an admin and editor in finance alone. */
const OMAR = "omar@acme.com";
const MAYA = "maya@acme.com";
const NIA = "nia@acme.com";
const SAM = "sam@acme.com";
const fake = salesCube();

async function setup() {
  const repoDir = await clientRepo(true);
  const stores = memoryStores((error) => {
    throw error;
  });
  let at = START;
  let chats = 0;
  const ran: StoredRoutine[] = [];
  let over: Partial<RoutineRunner> = {};
  const runner = (): RoutineRunner =>
    fakeRunner({
      createConversation: async () => Promise.resolve(`chat-${String(++chats)}`),
      start: async (routine, options) => {
        ran.push(routine);
        return fakeRunner().start(routine, options);
      },
      ...over,
    });
  const access = async () => readFile(join(repoDir, "access.yaml"), "utf8");
  const as = async (email: string): Promise<Context> => {
    const { person, principalId } = identityIn(await access(), email);
    return {
      ...fake.as(OMAR, repoDir),
      ...stores,
      ...{ person, principalId, routineRunner: runner() },
      ...{ now: () => new Date(at), timezone: "America/New_York" },
    };
  };
  const run = async (email: string, name: string, input: object) =>
    runCommand(name, input, await as(email));
  const view = async (email: string, name: string, input: object) =>
    answer(RoutineView, await run(email, name, input));
  const made = await view(OMAR, "routine.create", WEEKLY);
  const { id } = made;
  return {
    ...{ repoDir, stores, access, run, view, made, id, ran },
    handOver: async (more: object = {}) =>
      view(OMAR, "routine.transfer", { id, role: "viewer", groups: ["finance"], ...more }),
    after: async (days: number, lenderGone?: () => Promise<string>) => {
      at += days * DAY;
      const place = await as(OMAR);
      return dueRoutines(
        { ...place, routines: withManagers(stores.routines, repoDir), lenderGone },
        runner(),
      );
    },
    ends: (change: Partial<RoutineRunner>) => {
      over = change;
    },
    /** The routine's threads in the person's Inbox. */
    told: async (person: string) =>
      (await stores.inbox.list(person)).filter(({ source }) => source === "routine"),
  };
}

const refused = (code: string, words: string) => {
  const message: unknown = expect.stringContaining(words);
  return { ok: false, error: { code, message } };
};

describe("handing a routine to the workspace", () => {
  it("lists its access in access.yaml and starts a new chat with nothing allowed ahead", async () => {
    const { access, handOver, id, made, stores } = await setup();
    const grant = { id: "g", command: "app.publish", target: "app:sales", label: "Publish app" };
    await stores.routines.setGrants(
      id,
      [{ ...grant, grantedAt: made.createdAt }],
      [],
      made.createdAt,
    );
    const moved = await handOver();
    expect(moved.workspace).toEqual({
      ...{ role: "viewer", groups: ["finance"], scopes: [], by: OMAR, lent: [] },
    });
    expect(moved.owner).toBe(`routine:${id}`);
    expect(moved.conversation).not.toBe(made.conversation);
    expect(moved.grants).toEqual([]);
    expect(await access()).toContain(
      `routines:\n  - id: ${id}\n    name: Weekly check\n    role: viewer\n    groups:\n      - finance\n`,
    );
  });

  it("never gives it more than the person has", async () => {
    const { access, id, run } = await setup();
    const before = await access();
    for (const more of [{ scopes: ["pii"] }, { groups: ["finance"], scopes: ["pii"] }]) {
      expect(await run(OMAR, "routine.transfer", { id, role: "viewer", ...more })).toMatchObject(
        refused("forbidden", "more access than you have"),
      );
    }
    expect(await access()).toBe(before);
  });

  it("is only for its owner, once they are an admin or developer", async () => {
    const { id, run, view } = await setup();
    expect(await run(MAYA, "routine.transfer", { id, role: "viewer" })).toMatchObject(
      refused("forbidden", "Only a routine's owner"),
    );
    const own = await view(SAM, "routine.create", WEEKLY);
    expect(await run(SAM, "routine.transfer", { id: own.id, role: "viewer" })).toMatchObject(
      refused("forbidden", "needs the developer role"),
    );
  });

  it("refuses a one-off", async () => {
    const { run, view } = await setup();
    const { schedule: _schedule, ...once } = WEEKLY;
    const { id } = await view(OMAR, "routine.create", {
      ...once,
      runAt: "2026-11-20T09:00:00-05:00",
    });
    expect(await run(OMAR, "routine.transfer", { id, role: "viewer" })).toMatchObject(
      refused("invalid_input", "recurring"),
    );
  });
});

describe("who looks after it", () => {
  it("shows it to admins, its words to those with its access, and nothing to others", async () => {
    const { handOver, id, run, view } = await setup();
    await handOver();
    expect(await view(MAYA, "routine.get", { id })).toMatchObject({ prompt: WEEKLY.prompt });
    const other = await view(NIA, "routine.get", { id });
    expect(other).toMatchObject({ name: WEEKLY.name });
    expect(other.prompt).toBeUndefined();
    expect(await run(SAM, "routine.get", { id })).toMatchObject(refused("not_found", id));
    const listed = async (email: string) => {
      const list = await run(email, "routine.list", {});
      return JSON.stringify(list).includes(id);
    };
    expect(await Promise.all([OMAR, MAYA, NIA, SAM].map(listed))).toEqual([
      ...[true, true, false, false],
    ]);
  });

  it("lets them change, run and pause it, and other admins only pause it", async () => {
    const { access, handOver, id, ran, run, view } = await setup();
    await handOver();
    expect(await view(MAYA, "routine.update", { id, name: "Sales check" })).toMatchObject({
      ...{ name: "Sales check", owner: `routine:${id}` },
    });
    expect(await access()).toContain("name: Sales check");
    expect(await run(MAYA, "routine.run", { id })).toMatchObject({ ok: true });
    expect(ran.map(({ owner }) => owner)).toEqual([`routine:${id}`]);
    expect(await run(NIA, "routine.update", { id, name: "Mine" })).toMatchObject(
      refused("forbidden", "Only an admin or developer with at least this routine's access"),
    );
    expect(await run(NIA, "routine.run", { id })).toMatchObject({ ok: false });
    expect(await run(NIA, "routine.pause", { id })).toMatchObject({ ok: true });
  });

  it("keeps it from people who hold less than it does", async () => {
    const { handOver, id, run } = await setup();
    await handOver({ groups: ["finance", "marketing"] });
    expect(await run(MAYA, "routine.update", { id, name: "Mine" })).toMatchObject(
      refused("forbidden", "with at least this routine's access"),
    );
  });
});

describe("its runs", () => {
  it("goes on by itself, and reports to whoever handed it over", async () => {
    const { after, handOver, id, ran, told } = await setup();
    await handOver();
    expect(await after(6)).toBe(1);
    expect(ran[0]?.owner).toBe(`routine:${id}`);
    expect((await told(OMAR)).map(({ subject }) => subject)).toEqual([WEEKLY.name]);
    expect(await told(MAYA)).toEqual([]);
  });

  it("tells everyone who looks after it when it fails", async () => {
    const { after, ends, handOver, told } = await setup();
    await handOver();
    ends({
      look: async () =>
        Promise.resolve({
          ...{ outcome: "failed", summary: null, error: "It broke." },
          ...{ conversation: "chat", costUsd: 0 },
        }),
    });
    await after(6);
    expect((await Promise.all([OMAR, MAYA, NIA].map(told))).map(({ length }) => length)).toEqual([
      ...[1, 1, 0],
    ]);
  });

  it("pauses and asks for another sign-in once the one it was lent has ended", async () => {
    const { after, handOver, id, ran, told, view } = await setup();
    await handOver();
    expect(await after(6, async () => Promise.resolve("Lend it yours."))).toBe(0);
    expect(ran).toEqual([]);
    expect(await view(MAYA, "routine.get", { id })).toMatchObject({
      state: "paused",
      pausedReason: "Lend it yours.",
    });
    expect((await Promise.all([OMAR, MAYA].map(told))).flat()).toMatchObject([
      { preview: "Lend it yours." },
      { preview: "Lend it yours." },
    ]);
  });

  it("makes nothing that only a person keeps", async () => {
    const { handOver, id, run } = await setup();
    await handOver({ role: "editor" });
    const key = `routine:${id}`;
    for (const [name, input] of [
      ["routine.create", WEEKLY],
      ["pin.add", { app: "sales" }],
    ] as const) {
      expect(await run(key, name, input)).toMatchObject(refused("forbidden", "is for people"));
    }
    expect(await run(key, "app.list", {})).toMatchObject({ ok: true });
  });
});

describe("taking it back", () => {
  it("makes it the person's, and ends its access", async () => {
    const { access, handOver, id, view } = await setup();
    const before = await access();
    const moved = await handOver();
    const taken = await view(MAYA, "routine.take", { id });
    expect(taken).toMatchObject({ owner: MAYA, grants: [] });
    expect(taken.workspace).toBeUndefined();
    expect(taken.conversation).not.toBe(moved.conversation);
    expect(await access()).toBe(before);
  });

  it("ends its access when an admin removes it", async () => {
    const { access, handOver, id, run } = await setup();
    const before = await access();
    await handOver();
    expect(await run(NIA, "routine.remove", { id })).toMatchObject({ ok: true });
    expect(await access()).toBe(before);
  });
});
