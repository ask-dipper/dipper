// home.offer.list and home.offer.mark: which things a person's role gets, what counts as done, and
// what a mark changes.
import { beforeAll, describe, expect, it, vi } from "bun:test";
import type { Context } from "../command.ts";
import { memoryPins } from "../home/pins.ts";
import { memoryHomeOffers } from "../home/offer-store.ts";
import { HomeOffers } from "../home/offers.ts";
import { runCommand } from "../registry.ts";
import { testContext } from "../test/context.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { clientRepo } from "./client-repo.ts";
import { Value } from "typebox/value";

const fake = fakeCube();
let repoDir: string;

beforeAll(async () => {
  repoDir = await clientRepo(false);
});

type Who = Pick<Context["person"], "role"> & Partial<Context["person"]>;

const person = (who: Who): Context["person"] => ({
  email: "Ana@acme.com",
  admin: false,
  support: false,
  groups: [],
  ...who,
});

const context = (who: Who, parts: Partial<Context> = {}): Context =>
  testContext({
    person: person(who),
    cube: fake.cube,
    repoDir,
    homeOffers: memoryHomeOffers(),
    ...parts,
  });

/** A Dipper with no database, which keeps nothing for a person. */
const unkept = (who: Who): Context =>
  testContext({ person: person(who), cube: fake.cube, repoDir });

async function run(name: string, input: unknown, ctx: Context): Promise<HomeOffers> {
  const reply = await runCommand(name, input, ctx);
  if (!reply.ok) {
    throw new Error(reply.error.message);
  }
  return Value.Parse(HomeOffers, reply.result);
}

const ids = (offers: HomeOffers): string[] => offers.things.map(({ id }) => id);

describe("home.offer.list", () => {
  it("only offers load scheduling to developers on a connected stack", async () => {
    const loads = {
      list: vi.fn(),
      switchSchedule: vi.fn(),
      start: vi.fn(),
      locations: vi.fn(),
      reload: vi.fn(),
    };
    const available = async (who: Who, parts: Partial<Context> = {}) =>
      ids(await run("home.offer.list", {}, context(who, parts)));
    expect(await available({ role: "developer" }, { loads })).toContain("schedules");
    expect(await available({ role: "developer" })).not.toContain("schedules");
    expect(await available({ role: "editor" }, { loads })).not.toContain("schedules");
  });
  it("gives a viewer the things anyone can do", async () => {
    const offers = await run("home.offer.list", {}, context({ role: "viewer" }));
    expect(ids(offers)).toEqual(["ask", "pin", "skill", "alert", "repeat", "context"]);
    expect(offers).toMatchObject({ startHidden: false, canMark: true });
  });

  it("adds building an app for an editor, and writing a skill for an admin or a developer", async () => {
    expect(ids(await run("home.offer.list", {}, context({ role: "editor" })))).toContain("build");
    expect(ids(await run("home.offer.list", {}, context({ role: "editor" })))).toContain(
      "dynamic-summary",
    );
    expect(ids(await run("home.offer.list", {}, context({ role: "editor" })))).toContain(
      "spreadsheet",
    );
    expect(ids(await run("home.offer.list", {}, context({ role: "editor" })))).not.toContain(
      "write-skill",
    );
    expect(
      ids(await run("home.offer.list", {}, context({ role: "viewer", admin: true }))),
    ).toContain("write-skill");
    expect(ids(await run("home.offer.list", {}, context({ role: "developer" })))).toContain(
      "write-skill",
    );
  });

  it("ignores an old Discover mark and rejects new ones", async () => {
    const homeOffers = memoryHomeOffers();
    const ctx = context({ role: "viewer" }, { homeOffers });
    const mark = { thing: "discover", state: "done" } as const;
    await homeOffers.mark("ana@acme.com", mark, "2026-12-13T14:00:00.000Z");
    expect(ids(await run("home.offer.list", {}, ctx))).not.toContain("discover");
    expect(await runCommand("home.offer.mark", mark, ctx)).toMatchObject({
      ok: false,
      error: { code: "invalid_input" },
    });
  });

  it("counts a pin of the person's as done", async () => {
    const pins = memoryPins();
    await pins.pin("ana@acme.com", "weekly-sales", "2026-11-18T14:00:00.000Z");
    const offers = await run("home.offer.list", {}, context({ role: "viewer" }, { pins }));
    expect(offers.things.find(({ id }) => id === "pin")?.done).toBe(true);
    expect(offers.things.find(({ id }) => id === "alert")?.done).toBe(false);
  });

  it("says nothing can be marked where there is no database", async () => {
    const offers = await run("home.offer.list", {}, unkept({ role: "viewer" }));
    expect(offers.canMark).toBe(false);
  });
});

describe("home.offer.mark", () => {
  it("marks a thing done or hidden for the person only", async () => {
    const homeOffers = memoryHomeOffers();
    const ana = context({ role: "viewer" }, { homeOffers });
    await run("home.offer.mark", { thing: "skill", state: "done" }, ana);
    const offers = await run("home.offer.mark", { thing: "repeat", state: "hidden" }, ana);
    expect(offers.things.find(({ id }) => id === "skill")).toMatchObject({ done: true });
    expect(offers.things.find(({ id }) => id === "repeat")).toMatchObject({ hidden: true });
    const sam = context({ role: "viewer", email: "sam@acme.com" }, { homeOffers });
    expect((await run("home.offer.list", {}, sam)).things.some(({ done }) => done)).toBe(false);
  });

  it("hides the list of first things", async () => {
    const ana = context({ role: "viewer" });
    const offers = await run("home.offer.mark", { thing: "start", state: "hidden" }, ana);
    expect(offers.startHidden).toBe(true);
  });

  it("refuses a thing Dipper doesn't have, and a Dipper with no database", async () => {
    const unknown = await runCommand(
      "home.offer.mark",
      { thing: "juggle", state: "done" },
      context({ role: "viewer" }),
    );
    expect(unknown).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    const none = await runCommand(
      "home.offer.mark",
      { thing: "skill", state: "done" },
      unkept({ role: "viewer" }),
    );
    expect(none).toMatchObject({ ok: false, error: { code: "not_set_up" } });
  });
});
