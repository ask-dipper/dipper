// Which of Home's things to do a person's Home shows, and for how long one reads as New.
import { describe, expect, it } from "vitest";
import { playOffers } from "../db/scenarios.ts";
import { memoryHomeOffers } from "./offer-store.ts";
import {
  HOME_THINGS,
  homeOffersShown,
  isNewThing,
  type HomeThing,
  type HomeOffers,
} from "./offers.ts";

const thing = (id: HomeThing["id"], parts: Partial<HomeThing> = {}): HomeThing => ({
  id,
  tier: "start",
  done: false,
  hidden: false,
  ...parts,
});

const offers = (things: HomeThing[], startHidden = false): HomeOffers => ({
  things,
  startHidden,
  canMark: true,
});

const idsOf = (shown: ReturnType<typeof homeOffersShown>): string[] =>
  (shown?.things ?? []).map(({ id }) => id);

describe("homeOffersShown", () => {
  it("shows the first things, done ones too, while one is left", () => {
    const shown = homeOffersShown(
      offers([thing("ask", { done: true }), thing("pin"), thing("repeat", { tier: "more" })]),
    );
    expect(shown).toMatchObject({ phase: "start", done: 1 });
    expect(idsOf(shown)).toEqual(["ask", "pin"]);
  });

  it("counts what the page has seen done", () => {
    const shown = homeOffersShown(offers([thing("ask"), thing("pin")]), new Set(["ask"]));
    expect(shown).toMatchObject({ phase: "start", done: 1 });
  });

  it("moves on to what is left once the first things are done", () => {
    const shown = homeOffersShown(
      offers([thing("ask", { done: true }), thing("repeat", { tier: "more" })]),
    );
    expect(shown?.phase).toBe("more");
    expect(idsOf(shown)).toEqual(["repeat"]);
  });

  it("moves on once the person hides the first things, and still offers the ones not done", () => {
    const shown = homeOffersShown(offers([thing("ask"), thing("repeat", { tier: "more" })], true));
    expect(shown?.phase).toBe("more");
    expect(idsOf(shown)).toEqual(["ask", "repeat"]);
  });

  it("shows three at most, what a release added first, newest first", () => {
    const shown = homeOffersShown(
      offers(
        [
          thing("ask"),
          thing("pin"),
          thing("skill", { added: "2026-12-01" }),
          thing("alert", { added: "2026-12-08" }),
        ],
        true,
      ),
    );
    expect(idsOf(shown)).toEqual(["alert", "skill", "ask"]);
  });

  it("leaves out what is done or hidden, and shows nothing when none are left", () => {
    expect(
      homeOffersShown(
        offers([thing("ask", { done: true }), thing("repeat", { tier: "more", hidden: true })]),
      ),
    ).toBeUndefined();
  });
});

describe("isNewThing", () => {
  it("reads as New for 30 days from the day a release added it", () => {
    expect(isNewThing({ added: "2026-12-08" }, "2026-12-08")).toBe(true);
    expect(isNewThing({ added: "2026-12-08" }, "2027-01-07")).toBe(true);
    expect(isNewThing({ added: "2026-12-08" }, "2027-01-08")).toBe(false);
    expect(isNewThing({}, "2026-12-08")).toBe(false);
  });
});

describe("memoryHomeOffers", () => {
  it("keeps each person's marks apart, lets a hidden thing become done, and keeps a done thing done", async () => {
    await expect(playOffers(memoryHomeOffers())).resolves.toEqual({
      ana: [
        { thing: "repeat", state: "done" },
        { thing: "skill", state: "done" },
        { thing: "start", state: "hidden" },
      ],
      sam: [{ thing: "ask", state: "done" }],
      nobody: [],
    });
  });
});

describe("HOME_THINGS", () => {
  it("names each thing once", () => {
    const ids = HOME_THINGS.map(({ id }) => id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("gives a real day to each thing a release added, and none to the first things", () => {
    const dated = HOME_THINGS.filter(({ added }) => added !== undefined);
    expect(dated.filter(({ tier }) => tier !== "more")).toEqual([]);
    const real = ({ added = "" }: { added?: string }): boolean =>
      /^\d{4}-\d{2}-\d{2}$/.test(added) && !Number.isNaN(Date.parse(`${added}T00:00:00Z`));
    expect(dated.filter((entry) => !real(entry))).toEqual([]);
  });
});
