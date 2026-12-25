// Tests for notebooks (concept/notebooks.md): who may use one, what its steps may be, and that a
// step runs only when asked and then shows the person what it returned.
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "bun:test";
import { memoryCustomState, type CustomAppStateStore } from "../apps/custom/state-store.ts";
import type { Context } from "../command.ts";
import { functionSandbox, returnedFixture, type Start } from "../functions/fixtures.ts";
import { runCommand } from "../registry.ts";
import { draftsRepo, salesCube, type DraftsRepo } from "../test/drafts-repo.ts";
import { matching } from "../test/matching.ts";

const DEV = "omar@acme.com";
const EDITOR = "li@acme.com";
const APP = "refund-check";

const fake = salesCube();
let repo: DraftsRepo;
let customState: CustomAppStateStore;
let cubeDrafts: string;
let clock: number;
let received: Start[];

const RAW = {
  source: "warehouse",
  sql: 'select status, count(*) as n, min(refunded_at) as first_at from "lake"."raw"."refunds" group by 1',
};
const LATE = {
  source: "derived",
  sql: "select sum(n) as total from refunds where status = 'late'",
};
const CLEAN = {
  source: "python",
  tables: { refunds: "refunds" },
  code: "def run(refunds):\n    return refunds",
};

const add = (name: string, dataset: object) => ({ op: "dataset.add", name, dataset });

async function call(name: string, input: object, more: Partial<Context> = {}, email = DEV) {
  clock += 1000;
  const now = clock;
  return runCommand(name, input, {
    ...repo.as(email),
    customState,
    cubeDrafts,
    now: () => new Date(now),
    ...more,
  });
}

const create = async (email = DEV) =>
  call("app.create", { app: APP, title: "Refund check", notebook: true }, {}, email);
const edit = async (...ops: object[]) => call("app.edit", { app: APP, ops });
const run = async (step?: string, more: Partial<Context> = {}) =>
  call("notebook.run", { app: APP, draft: true, ...(step === undefined ? {} : { step }) }, more);
const read = async (dataset: string, more: Partial<Context> = {}, email = DEV) =>
  call("dataset.run", { app: APP, dataset, draft: true }, more, email);

/** The next warehouse query's rows, as Cube returns a draft cube's. */
function warehouseReturns(...rows: object[]) {
  const [n, row] = ["dipper_warehouse_query.dipper_n", "dipper_warehouse_query.dipper_row"];
  fake.replies.push({
    annotation: {
      measures: {},
      dimensions: { [n]: { type: "number", title: "n" }, [row]: { type: "string", title: "row" } },
      timeDimensions: {},
    },
    data: rows.map((each, index) => ({ [n]: index + 1, [row]: JSON.stringify(each) })),
  });
}

const refused = (pattern: RegExp) => ({ ok: false, error: { message: matching(pattern) } });

beforeEach(async () => {
  repo = await draftsRepo(fake.cube);
  customState = memoryCustomState();
  cubeDrafts = await mkdtemp(join(tmpdir(), "dipper-notebook-"));
  clock = Date.parse("2026-11-11T17:00:00Z");
  received = [];
  fake.draftMembers.set("everyone", [
    { name: "dipper_warehouse_query.dipper_n", kind: "dimension", type: "number" },
    { name: "dipper_warehouse_query.dipper_row", kind: "dimension", type: "string" },
  ]);
});

describe("making a notebook", () => {
  it("is for developers, and nobody else opens one", async () => {
    expect(await create(EDITOR)).toMatchObject(refused(/Only developers/));
    expect(await create()).toMatchObject({ ok: true, result: { app: { notebook: true } } });
    // Maya is an admin, who sees every other app, but not a developer.
    expect(await call("app.draft.get", { app: APP }, {}, "maya@acme.com")).toMatchObject({
      ok: false,
      error: { code: "not_found" },
    });
  });

  it("keeps warehouse and Python steps out of a dashboard", async () => {
    const change = { app: "sales", ops: [add("refunds", RAW)] };
    expect(await call("app.edit", change)).toMatchObject(refused(/only a notebook can have/));
  });

  it("takes no inputs, and no card that asks Cube for more", async () => {
    await create();
    const input = { type: "number", label: "Weeks" };
    expect(await edit({ op: "input.add", name: "weeks", input })).toMatchObject(
      refused(/A notebook has no inputs/),
    );
    const totals = add("totals", { measures: ["orders.count"] });
    const card = { id: "orders", type: "kpi", dataset: "totals", field: "orders.count" };
    expect(
      await edit(totals, { op: "component.add", component: { ...card, sparkline: true } }),
    ).toMatchObject(refused(/takes no sparkline/));
    expect(await edit(totals, { op: "component.add", component: card })).toMatchObject({
      ok: true,
    });
  });

  it("declares a new step above one there, so that one can read it", async () => {
    await create();
    await edit(add("refunds", RAW), add("clean", CLEAN));
    expect(await edit({ ...add("late", LATE), before: "clean" })).toMatchObject({ ok: true });
    expect(
      await edit({ op: "dataset.update", name: "clean", set: { tables: { refunds: "late" } } }),
    ).toMatchObject({ ok: true });
    expect(await edit({ ...add("more", RAW), before: "nothing" })).toMatchObject(
      refused(/no dataset named nothing/),
    );
  });

  it("can't be published yet", async () => {
    await create();
    await edit(add("refunds", RAW));
    expect(await call("app.publish", { app: APP, version: 2 })).toMatchObject(
      refused(/can't be published yet/),
    );
  });
});

describe("notebook.run", () => {
  beforeEach(async () => {
    await create();
    await edit(add("refunds", RAW), add("late", LATE), add("clean", CLEAN));
  });

  it("runs nothing until asked, then keeps what each step returned for that person", async () => {
    expect(await read("refunds")).toMatchObject({
      ok: true,
      result: { columns: [], ran: { at: null, changed: true } },
    });
    expect(fake.queries).toHaveLength(0);
    warehouseReturns(
      { status: "late", n: 4, first_at: "2026-11-02 00:00:00" },
      { status: "ok", n: 9, first_at: "2026-11-03 10:30:00" },
    );
    expect(await run("late")).toEqual({ ok: true, result: { ran: ["refunds", "late"] } });
    expect(await read("late")).toMatchObject({
      ok: true,
      asOf: null,
      result: {
        current: { rows: [{ total: 4 }], truncated: false },
        analysis: { label: "Analysis" },
        ran: { at: "2026-11-11T17:00:04.000Z", changed: false },
      },
    });
    expect(await read("refunds")).toMatchObject({
      ok: true,
      result: {
        columns: [
          { name: "status", type: "string" },
          { name: "n", type: "number" },
          { name: "first_at", type: "time" },
        ],
        current: { rows: [{ first_at: "2026-11-02T00:00:00.000" }, { status: "ok" }] },
      },
    });
    // The step it reads hasn't changed, so only the step itself runs again.
    expect(await run("late")).toEqual({ ok: true, result: { ran: ["late"] } });
    expect(fake.queries).toHaveLength(1);
  });

  it("gives a Python step the rows above it, by the names it takes", async () => {
    warehouseReturns({ status: "late", n: 4, first_at: null });
    const sandbox = functionSandbox(() => returnedFixture(), received);
    expect(await run("clean", { sandbox })).toMatchObject({ ok: true });
    expect(received).toMatchObject([
      {
        functions: { "apps.refund-check.clean": CLEAN.code },
        given: {
          name: "apps.refund-check.clean",
          tables: { refunds: { values: [["late"], [4], [null]] } },
        },
      },
    ]);
    expect(await read("clean")).toMatchObject({
      ok: true,
      result: { current: { rows: [{ change_per_period: 3 }] }, analysis: { label: "Analysis" } },
    });
  });

  it("marks a step changed when it, or a step it reads, was edited or ran again", async () => {
    const changed = async () => {
      const outcome = await read("late");
      return outcome.ok ? outcome.result : outcome;
    };
    warehouseReturns({ status: "late", n: 4, first_at: null });
    await run("late");
    expect(await changed()).toMatchObject({ ran: { changed: false } });
    warehouseReturns({ status: "late", n: 5, first_at: null });
    await run("refunds");
    // Its rows stay as they were until it runs.
    expect(await changed()).toMatchObject({
      current: { rows: [{ total: 4 }] },
      ran: { changed: true },
    });
    await run("late");
    expect(await changed()).toMatchObject({
      current: { rows: [{ total: 5 }] },
      ran: { changed: false },
    });
    expect(
      await edit({ op: "dataset.update", name: "refunds", set: { sql: "select 1 as n" } }),
    ).toMatchObject({ ok: true });
    expect(await changed()).toMatchObject({ ran: { changed: true } });
  });

  it("stops at the first step that fails, names it, and keeps the rows before it", async () => {
    warehouseReturns({ status: "late", n: 4, first_at: null });
    await edit(add("wrong", { source: "derived", sql: "select nothing_here from refunds" }));
    expect(await run("wrong")).toMatchObject(refused(/^Step wrong: .*nothing_here/s));
    expect(await read("refunds")).toMatchObject({ ok: true, result: { ran: { changed: false } } });
  });

  it("forgets a person's rows when their access changes, or the draft is discarded", async () => {
    warehouseReturns({ status: "late", n: 4, first_at: null });
    await run("refunds");
    const { person } = repo.as(DEV);
    expect(
      await read("refunds", { person: { ...person, groups: ["everyone", "marketing"] } }),
    ).toMatchObject({ ok: true, result: { current: { rows: [] }, ran: { at: null } } });
    await call("app.discard", { app: APP, version: 2 });
    await create();
    await edit(add("refunds", RAW));
    expect(await read("refunds")).toMatchObject({ ok: true, result: { ran: { at: null } } });
  });

  it("downloads the kept rows, and splits nothing", async () => {
    warehouseReturns({ status: "late", n: 4, first_at: null });
    await run("refunds");
    const asked = { app: APP, dataset: "refunds", draft: true };
    expect(await call("export.dataset", asked)).toMatchObject({
      ok: true,
      result: { filename: "refund-check-refunds-analysis.csv", csv: matching(/late,4/) },
    });
    expect(await call("dataset.run", { ...asked, sparkline: true })).toMatchObject(
      refused(/only the rows its last run returned/),
    );
    expect(fake.queries).toHaveLength(1);
  });
});
