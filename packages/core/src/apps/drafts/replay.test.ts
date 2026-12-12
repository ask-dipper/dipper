// A draft against the published file: what it publishes, and when the published file drifted.
import { describe, expect, it } from "bun:test";
import { parseDocument } from "yaml";
import type { AppOp, App } from "@dipper/contracts";
import {
  replay,
  appIn,
  changesSentence,
  draftState,
  hashOf,
  publishMessage,
  titlesIn,
} from "./replay.ts";
import type { DraftBody, DraftEntry } from "./schema.ts";

const BASE = `# Sales, for tests.
id: sales
title: Sales
owner: li@acme.com
locked: true
datasets:
  totals: { measures: [orders.count] }
layout:
  - {
      id: a,
      type: kpi,
      title: Orders,
      at: { x: 0, y: 0, w: 6, h: 8 },
      dataset: totals,
      field: orders.count,
    }
  - {
      id: b,
      type: kpi,
      title: Revenue,
      at: { x: 6, y: 0, w: 6, h: 8 },
      dataset: totals,
      field: orders.count,
    } # keep me
  - { id: c, type: kpi, at: { x: 0, y: 8, w: 12, h: 8 }, dataset: totals, field: orders.count }
  - { id: d, type: kpi, at: { x: 0, y: 16, w: 12, h: 8 }, dataset: totals, field: orders.count }
`;

const op = (made: AppOp, by = "li@acme.com"): DraftEntry => ({
  kind: "op",
  id: `${made.op}-${by}`,
  by,
  at: "2026-11-18T14:00:00.000Z",
  op: made,
});

function draftOf(entries: DraftEntry[], hash: string | null = hashOf(BASE)): DraftBody {
  return {
    app: "sales",
    base: { text: BASE, hash },
    entries,
    createdAt: "2026-11-18T14:00:00.000Z",
    createdBy: "li@acme.com",
    updatedAt: "2026-11-18T14:00:00.000Z",
  };
}

const app = (text: string): App => {
  const found = appIn(parseDocument(text), "monday");
  if (found === undefined) {
    throw new Error("The test app doesn't check.");
  }
  return found;
};

const retitleA = op({ op: "component.update", id: "a", set: { title: "Orders placed" } });
const resizeB = op({ op: "layout.resize", id: "b", w: 4 });
/** The published file, after someone changed a's title in the repo. */
it("replays old positions before applying fixed-height placements", () => {
  const base =
    "id: sales\ntitle: Sales\nlayout:\n  - {id: heading, type: section, title: Sales, at: {x: 0, y: 0, w: 12, h: 20}}\n  - {id: first, type: markdown, text: Details, at: {x: 0, y: 20, w: 12, h: 4}}";
  const add = op({
    op: "component.add",
    component: { type: "markdown", id: "note", text: "Notes" },
    at: { x: 0, y: 20, w: 12, h: 4 },
  });
  const doc = replay(base, [add], "monday");
  expect(doc.getIn(["layout", 1, "id"])).toBe("note");
  expect(doc.getIn(["layout", 1, "at", "y"])).toBe(20);
});

const PUBLISHED = BASE.replace("title: Orders,", "title: Order count,");

describe("draftState", () => {
  it("publishes the draft over whatever else changed in the published file, and says so", () => {
    const state = draftState(draftOf([resizeB]), PUBLISHED, "monday");
    expect(state).toMatchObject({ drift: true, problems: [] });
    expect(state.doc.toString()).toBe(
      BASE.replace("x: 6, y: 0, w: 6, h: 8", "x: 6, y: 0, w: 4, h: 8"),
    );
  });

  it("keeps the published file's settings, which don't count as drift", () => {
    const renamed = BASE.replace(
      "title: Sales",
      "title: Weekly sales\ndescription: Sales and returns.",
    ).replace("locked: true\n", "");
    const state = draftState(draftOf([retitleA]), renamed, "monday");
    expect(state).toMatchObject({ drift: false, problems: [] });
    expect(state.app).toMatchObject({ title: "Weekly sales", description: "Sales and returns." });
    expect(state.app?.locked).toBeUndefined();
    expect(state.doc.toString()).toContain("title: Orders placed,");
  });

  it("finds no drift while the published file is the one the draft began from", () => {
    expect(draftState(draftOf([resizeB]), BASE, "monday")).toMatchObject({
      drift: false,
      problems: [],
    });
  });

  it("refuses a new app's draft once a file with its id appears, and a draft whose file went", () => {
    expect(draftState(draftOf([], null), BASE, "monday").problems).toEqual([
      "Someone published an app sales meanwhile.",
    ]);
    expect(draftState(draftOf([]), undefined, "monday").problems).toEqual([
      "The published app's file was removed, so the draft can't be published.",
    ]);
  });

  it("restores an earlier version with the current file's settings", () => {
    const older = BASE.replace("locked: true\n", "").replace(
      "owner: li@acme.com",
      "owner: sam@acme.com",
    );
    const restore: DraftEntry = {
      kind: "restore",
      id: "r",
      by: "li@acme.com",
      at: "2026-11-18T14:00:00.000Z",
      commit: "abcdef1234",
      text: older.replace("title: Sales", "title: Old sales"),
    };
    const state = draftState(draftOf([restore]), BASE, "monday");
    expect(state.app).toMatchObject({ title: "Old sales", owner: "li@acme.com", locked: true });
  });
});

describe("publishMessage", () => {
  it("names each change with its component's title, once for a run of the same change", () => {
    const titles = titlesIn(app(BASE));
    expect(publishMessage("Sales", [retitleA, retitleA, resizeB], titles, false)).toBe(
      "Sales: change Orders, resize Revenue",
    );
    expect(publishMessage("Sales", [], titles, true)).toBe("Sales: create the app");
    const many = ["a", "b", "c", "d", "a", "b"].map((id) => op({ op: "component.remove", id }));
    expect(publishMessage("Sales", many, titles, false)).toBe(
      "Sales: remove Orders, remove Revenue, remove c, remove d, and 2 more changes",
    );
  });

  it("says the same changes as a sentence, or nothing for no changes", () => {
    const titles = titlesIn(app(BASE));
    expect(changesSentence([], titles, true)).toBe("Create the app.");
    expect(changesSentence([], titles, false)).toBeUndefined();
  });
});
