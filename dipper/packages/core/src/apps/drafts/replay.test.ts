import { describe, expect, it } from "bun:test";
import type { AppOp } from "@dipper/contracts";
import { reapplyOp } from "../ops/apply.ts";
import { appIn, checkAdded, draftState, formatted, replay } from "./replay.ts";
import { hashOf } from "../../drafts/text-edit.ts";
import { keptStart } from "./replayed.ts";
import type { DraftBody, DraftEntry } from "./schema.ts";

const GRID = `# What sold each week.
id: sales
title: Weekly sales
inputs:
  dates:
    type: date_range
    default: { operator: in_last, count: 6, unit: month, completed: true }
  unused_input: { type: number, default: 1 }
datasets:
  kpis: { measures: [orders.revenue, orders.count] } # both measures
  unused: { measures: [orders.count] }
layout:
  - { id: rev, type: kpi, title: Revenue, at: { x: 0, y: 0, w: 6, h: 8 }, dataset: kpis, field: orders.revenue }
  - { id: ord, type: kpi, at: { x: 6, y: 0, w: 6, h: 8 }, dataset: kpis, field: orders.count }
  - id: tree
    type: driver_tree
    at: { x: 0, y: 8, w: 12, h: 30 }
    root:
      id: total
      label: Revenue
      dataset: kpis
      field: orders.revenue
      children:
        - { id: orders_node, label: Orders, dataset: kpis, field: orders.count }
        - { id: aov_node, label: Order value, dataset: kpis, field: orders.revenue }
`;

/** One change of each kind, so a new kind of change can't be left out. */
const OPS = {
  "component.add": {
    op: "component.add",
    component: { id: "note", type: "markdown", text: "Net of returns." },
  },
  "component.update": { op: "component.update", id: "rev", set: { title: "Total", format: null } },
  "component.remove": { op: "component.remove", id: "ord" },
  "layout.move": { op: "layout.move", id: "ord", x: 0, y: 0 },
  "layout.resize": { op: "layout.resize", id: "rev", w: 4, h: 9 },
  "dataset.add": { op: "dataset.add", name: "more", dataset: { measures: ["orders.count"] } },
  "dataset.update": {
    op: "dataset.update",
    name: "unused",
    set: { measures: ["orders.revenue"] },
  },
  "dataset.remove": { op: "dataset.remove", name: "unused" },
  "input.add": { op: "input.add", name: "least", input: { type: "number", default: 10 } },
  "input.update": { op: "input.update", name: "dates", set: { label: "Period" } },
  "input.configure": {
    op: "input.configure",
    name: "unused_input",
    set: { label: "Limit" },
    connections: [],
  },
  "input.remove": { op: "input.remove", name: "unused_input" },
  "driver_tree.node.add": {
    op: "driver_tree.node.add",
    component: "tree",
    parent: "orders_node",
    node: { id: "new_node", label: "New orders", dataset: "kpis", field: "orders.count" },
  },
  "driver_tree.node.update": {
    op: "driver_tree.node.update",
    component: "tree",
    node: "orders_node",
    set: { label: "All orders" },
  },
  "driver_tree.node.remove": {
    op: "driver_tree.node.remove",
    component: "tree",
    node: "aov_node",
  },
  "driver_tree.node.move": {
    op: "driver_tree.node.move",
    component: "tree",
    node: "aov_node",
    position: 0,
  },
  "app.instructions": { op: "app.instructions", text: "Keep it to six cards." },
} satisfies Record<Exclude<AppOp["op"], "component.code" | "app.code" | `slide.${string}`>, AppOp>;

const CASES = Object.values(OPS).map((op): [string, AppOp] => [op.op, op]);

let made = 0;

/** A change by li, with an id of its own unless the test gives one. */
function entry(op: AppOp, id = `e${String((made += 1))}`): DraftEntry {
  return { kind: "op", id, by: "li@acme.com", at: "2026-11-18T14:00:00Z", fixedSections: true, op };
}

function rename(title: string): AppOp {
  return { op: "component.update", id: "rev", set: { title } };
}

function resize(w: number): AppOp {
  return { op: "layout.resize", id: "rev", w };
}

/** A small change that applies before and after any of the cases. */
function around(n: number): AppOp {
  return {
    op: "dataset.add",
    name: `around_${String(n)}`,
    dataset: { measures: ["orders.count"] },
  };
}

/** Every change applied in turn from the base file, with nothing kept. */
function fresh(text: string, entries: readonly DraftEntry[]): string {
  return entries
    .reduce(
      (doc, each) =>
        each.kind === "op"
          ? reapplyOp(doc, each.op, "monday", each.fixedSections === true)
          : formatted(each.text),
      formatted(text),
    )
    .toString();
}

function draft(text: string, entries: DraftEntry[]): DraftBody {
  const at = "2026-11-18T14:00:00Z";
  const base = { text, hash: hashOf(text) };
  return { app: "sales", base, entries, createdAt: at, createdBy: "li@acme.com", updatedAt: at };
}

function opened(text: string) {
  const app = appIn(formatted(text), "monday");
  if (app === undefined) {
    throw new Error("Invalid fixture");
  }
  return { text, app, code: {} };
}

function state(text: string, entries: DraftEntry[]) {
  return draftState(draft(text, entries), opened(text), "monday");
}

describe("replaying a draft", () => {
  it.each(CASES)("gives what a fresh replay of %s gives, however much is kept", (_, op) => {
    const entries = [entry(around(1)), entry(op), entry(around(2))];
    for (const count of [1, 2, 3, 2, 3]) {
      const some = entries.slice(0, count);
      const expected = fresh(GRID, some);
      expect(replay(GRID, some, "monday").toString()).toBe(expected);
      expect(state(GRID, some).doc.toString()).toBe(expected);
    }
  });

  it.each(CASES)("keeps what adding %s left as a replay of it would", (_, op) => {
    const before = [entry(around(1))];
    const added = [entry(op)];
    const checked = checkAdded(GRID, before, added, "monday");
    const all = [...before, ...added];
    const review = keptStart({ mode: "skipping", text: GRID, entries: all, weekStart: "monday" });
    expect(review?.rest).toEqual([]);
    expect(review?.from.doc).toBe(checked.doc);
    expect(replay(GRID, all, "monday").toString()).toBe(fresh(GRID, all));
  });

  it("follows an undo, a restored version, and a new base file", () => {
    const entries = [entry(rename("One")), entry(resize(4)), entry(rename("Two"))];
    const titled = (text: string, some: DraftEntry[]): string[] =>
      [replay(text, some, "monday"), state(text, some).doc].map((doc) =>
        String(doc.getIn(["layout", 0, "title"])),
      );
    expect(titled(GRID, entries)).toEqual(["Two", "Two"]);
    expect(titled(GRID, entries.slice(0, 2))).toEqual(["One", "One"]);
    expect(titled(GRID, entries.slice(1, 2))).toEqual(["Revenue", "Revenue"]);
    const earlier = GRID.replace("title: Revenue", "title: Earlier");
    const { by, at } = { by: "li@acme.com", at: "2026-11-18T14:00:00Z" };
    const restore: DraftEntry = {
      ...{ kind: "restore", id: "r1", by, at },
      commit: "a".repeat(40),
      text: earlier,
    };
    expect(titled(GRID, [...entries, restore])).toEqual(["Earlier", "Earlier"]);
    expect(titled(earlier, [])).toEqual(["Earlier", "Earlier"]);
    expect(titled(earlier, entries.slice(1, 2))).toEqual(["Earlier", "Earlier"]);
  });

  it("tells changes with the same id apart by what they do", () => {
    const first = replay(GRID, [entry(rename("One"), "same")], "monday");
    const second = replay(GRID, [entry(rename("Two"), "same")], "monday");
    expect(first.getIn(["layout", 0, "title"])).toBe("One");
    expect(second.getIn(["layout", 0, "title"])).toBe("Two");
  });

  it("keeps a component's code from each change that applies, whatever is kept", () => {
    const write = (text: string) =>
      entry({ op: "component.code", name: "ring", files: { "index.tsx": text } });
    const entries = [write("one"), entry({ op: "dataset.remove", name: "gone" }), write("two")];
    for (const count of [3, 1, 2, 3]) {
      const { files } = state(GRID, entries.slice(0, count));
      expect(Object.values(files)).toEqual([count === 3 ? "two" : "one"]);
    }
  });

  it("keeps newer settings and reports only non-setting changes as drift", () => {
    const changes = draft(GRID, [entry(rename("My revenue"))]);
    const renamed = GRID.replace("Weekly sales", "Last week").replace(
      "inputs:",
      "locked: true\ninputs:",
    );
    const settings = draftState(changes, opened(renamed), "monday");
    expect(settings.drift).toBe(false);
    expect(settings.app).toMatchObject({ title: "Last week", locked: true });
    const edited = draftState(
      changes,
      opened(renamed.replace("title: Revenue", "title: Other")),
      "monday",
    );
    expect(edited.drift).toBe(true);
    expect(edited.doc.getIn(["layout", 0, "title"])).toBe("My revenue");
    expect(edited.app).toMatchObject({ title: "Last week", locked: true });
    expect(state(GRID, changes.entries).app?.title).toBe("Weekly sales");
  });

  it("hands out documents that callers can change", () => {
    const entries = [entry(rename("Mine"))];
    const expected = fresh(GRID, entries);
    for (const read of [
      () => replay(GRID, entries, "monday"),
      () => state(GRID, entries).doc,
      () => replay(GRID, entries, "monday"),
      () => state(GRID, entries).doc,
    ]) {
      const doc = read();
      expect(doc.toString()).toBe(expected);
      doc.setIn(["layout", 0, "title"], "Changed");
      doc.deleteIn(["layout", 1]);
    }
  });

  it("refuses a change that doesn't apply, though a review that skips it was kept", () => {
    const gone = entry({ op: "dataset.remove", name: "gone" });
    const entries = [entry(rename("Kept")), gone];
    const later = [...entries, entry(resize(4))];
    const refused = "The app has no dataset named gone.";
    for (const all of [entries, later, entries]) {
      expect(state(GRID, all).problems).toEqual([expect.stringContaining(refused)]);
      expect(() => replay(GRID, entries, "monday")).toThrow(refused);
      expect(() => replay(GRID, later, "monday")).toThrow(refused);
      expect(() => {
        checkAdded(GRID, entries.slice(0, 1), [gone], "monday");
      }).toThrow(refused);
    }
  });

  it("reuses a clean review for a strict replay, but stops before the first skipped entry", () => {
    const entries = [
      entry(rename("One")),
      entry({ op: "dataset.remove", name: "gone" }),
      entry(rename("Two")),
    ];
    const asked = { mode: "strict", text: GRID, entries, weekStart: "monday" } as const;
    state(GRID, entries.slice(0, 1));
    state(GRID, entries);
    expect(keptStart(asked)?.rest).toEqual(entries.slice(1));
    expect(keptStart({ ...asked, mode: "skipping" })?.rest).toEqual([]);
    expect(() => replay(GRID, entries, "monday")).toThrow("no dataset named gone");
  });

  it("applies only the changes made since, for the drafts read most recently", () => {
    const entries = [entry(rename("One")), entry(rename("Two")), entry(resize(4))];
    const replayed = { mode: "strict", text: GRID, entries, weekStart: "monday" } as const;
    replay(GRID, entries.slice(0, 2), "monday");
    expect(keptStart(replayed)?.rest).toEqual(entries.slice(2));
    expect(keptStart({ ...replayed, mode: "skipping" })?.rest).toEqual(entries.slice(2));
    expect(keptStart({ ...replayed, weekStart: "sunday" })).toBeUndefined();
    for (let n = 0; n < 256; n += 1) {
      replay(`id: other_${String(n)}\n`, [], "monday");
    }
    expect(keptStart(replayed)).toBeUndefined();
  });

  it("keeps few drafts when they are large", () => {
    const large = (n: number): string => `# ${String(n)}${"-".repeat(900_000)}\nid: large\n`;
    const kept = (n: number): boolean =>
      keptStart({ mode: "strict", text: large(n), entries: [], weekStart: "monday" }) !== undefined;
    for (const n of [1, 2, 3]) {
      replay(large(n), [], "monday");
    }
    expect([1, 2, 3].map(kept)).toEqual([false, true, true]);
  });

  it("applies one change for each edit while people edit 20 drafts in turn", () => {
    const drafts = Array.from({ length: 20 }, (_, n) => [entry(rename(`Draft ${String(n)}`))]);
    const edit = (entries: DraftEntry[]): void => {
      const added = entry(rename(`Edit ${String(entries.length)}`));
      checkAdded(GRID, entries, [added], "monday");
      entries.push(added);
      state(GRID, entries);
    };
    const unapplied = (entries: DraftEntry[]) =>
      (["strict", "skipping"] as const).map(
        (mode) => keptStart({ mode, text: GRID, entries, weekStart: "monday" })?.rest,
      );
    for (let round = 0; round < 3; round += 1) {
      drafts.forEach(edit);
    }
    expect(drafts.map(unapplied)).toEqual(drafts.map(() => [[], []]));
  });

  it("still refuses a new change that leaves a card too small, though a replay allows it", () => {
    const small = [entry({ op: "layout.resize", id: "tree", w: 1, h: 1 })];
    replay(GRID, small, "monday");
    expect(() => {
      checkAdded(GRID, [], small, "monday");
    }).toThrow("too small to draw");
  });
});
