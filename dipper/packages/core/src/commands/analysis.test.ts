// Tests for notebooks (concept/notebooks.md): who may use one, what its steps may be, and that a
// step runs only when asked and then shows the person what it returned.
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "bun:test";
import Type from "typebox";
import { memoryCustomState, type CustomAppStateStore } from "../apps/custom/state-store.ts";
import type { Context } from "../command.ts";
import { functionSandbox, returnedFixture, type Start } from "../functions/fixtures.ts";
import { runCommand } from "../registry.ts";
import { draftsRepo, salesCube, type DraftsRepo } from "../test/drafts-repo.ts";
import { matching } from "../test/matching.ts";
import { answer } from "../test/result.ts";
import { memoryUsage } from "../usage/memory.ts";
import { usageLog } from "../usage/store.ts";

const Resolved = Type.Object({ kind: Type.String(), id: Type.String(), revision: Type.String() });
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
  call("app.create", { app: APP, title: "Refund check", analysis: true }, {}, email);
const edit = async (...ops: object[]) => call("app.edit", { app: APP, ops });
const run = async (step?: string, more: Partial<Context> = {}) =>
  call("analysis.run", { app: APP, draft: true, ...(step === undefined ? {} : { step }) }, more);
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
  cubeDrafts = await mkdtemp(join(tmpdir(), "dipper-analysis-"));
  clock = Date.parse("2026-11-11T17:00:00Z");
  received = [];
  fake.draftMembers.set("everyone", [
    { name: "dipper_warehouse_query.dipper_n", kind: "dimension", type: "number" },
    { name: "dipper_warehouse_query.dipper_row", kind: "dimension", type: "string" },
  ]);
});

describe("making a notebook", () => {
  it("is for people who read the warehouse, and nobody else opens its draft", async () => {
    expect(await create(EDITOR)).toMatchObject(
      refused(/takes the developer role, or the warehouse scope/),
    );
    expect(await create()).toMatchObject({ ok: true, result: { app: { analysis: true } } });
    // Maya is an admin, who sees every other app, but not a developer.
    expect(await call("app.draft.get", { app: APP }, {}, "maya@acme.com")).toMatchObject({
      ok: false,
      error: { code: "forbidden" },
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
});

describe("analysis.run", () => {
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
        ungoverned: { warnings: [] },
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

  it("keeps a warehouse step's text whole, so the steps below it work on all of it", async () => {
    const page = `https://example.com/${"a".repeat(600)}`;
    const reply = { note: "It came late. ".repeat(60) };
    warehouseReturns({ page, reply });
    expect(await run("refunds")).toMatchObject({ ok: true });
    expect(await read("refunds")).toMatchObject({
      ok: true,
      result: { current: { rows: [{ page, reply: JSON.stringify(reply) }] } },
    });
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
      result: { current: { rows: [{ change_per_period: 3 }] }, ungoverned: { warnings: [] } },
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
      result: { filename: "refund-check-refunds-custom-calculation.csv", csv: matching(/late,4/) },
    });
    expect(await call("dataset.run", { ...asked, sparkline: true })).toMatchObject(
      refused(/only the rows its last run returned/),
    );
    expect(fake.queries).toHaveLength(1);
  });
});

it("puts a metric in a step's place with one edit, and keeps what shows it", async () => {
  await create();
  const table = (field: string) => ({ type: "table", columns: [field] });
  const shown = { id: "shown", dataset: "refunds", ...table("n") };
  const added = await edit(add("refunds", RAW), add("late", LATE), {
    op: "component.add",
    component: shown,
  });
  expect(added).toMatchObject({ ok: true });
  const orders = { source: null, sql: null, measures: ["orders.count"] };
  const swapped = await edit(
    { op: "component.update", id: "shown", set: table("orders.count") },
    { op: "dataset.update", name: "refunds", set: orders },
  );
  expect(swapped).toMatchObject({ ok: true, result: { problems: [] } });
  expect(JSON.stringify(await call("app.draft.get", { app: APP }))).toMatch(
    /"datasets":\{"refunds":\{"measures":\["orders.count"\]\},"late"/,
  );
});

describe("a published notebook", () => {
  const VIEWER = "sam@acme.com";
  const EMAIL = "ana@example.com";
  const ROWS = { ...RAW, shared: ["status", "contact"] };
  const orders = { measures: ["orders.count"], dimensions: ["orders.buyer"] };

  const publish = async () => call("app.publish", { app: APP });
  const share = async () => call("app.set", { app: APP, visibility: "workspace" });
  const see = async (dataset: string, email = VIEWER, scopes: string[] = []) => {
    const { person } = repo.as(email);
    const more = { person: { ...person, scopes } };
    return call("dataset.run", { app: APP, dataset }, more, email);
  };
  const rowsOf = (...rows: object[]) => ({ ok: true, result: { current: { rows } } });

  beforeEach(async () => {
    await create();
    await edit(add("refunds", ROWS), add("late", LATE));
    warehouseReturns({ status: "late", n: 4, contact: EMAIL, "at.home.street": "Elm" });
    await run();
  });

  it("isn't published until every step ran as it is, but sharing a column needs no run", async () => {
    await edit({ op: "dataset.update", name: "refunds", set: { sql: "select 2 as n" } });
    expect(await publish()).toMatchObject(refused(/Run refunds, late first/));
    await call("app.draft.undo", { app: APP });
    await edit({ op: "dataset.update", name: "late", set: { shared: ["total"] } });
    expect(await publish()).toMatchObject({ ok: true });
  });

  it("attributes a published step and its reads to one revision, keeping the private draft separate", async () => {
    const store = memoryUsage();
    const usage = usageLog(store, (error) => {
      throw error;
    });
    warehouseReturns({ status: "late", n: 4, contact: EMAIL });
    expect(await run("refunds", { usage })).toMatchObject({ ok: true });
    await run("late");
    expect(await publish()).toMatchObject({ ok: true });
    const ref = { kind: "analysis", name: APP };
    expect(await call("subject.resolve", ref, { usage })).toMatchObject({ ok: true });
    warehouseReturns({ status: "ok", n: 7, contact: EMAIL });
    expect(await call("analysis.run", { app: APP, step: "refunds" }, { usage })).toMatchObject({
      ok: true,
    });
    expect(await call("dataset.run", { app: APP, dataset: "refunds" }, { usage })).toMatchObject({
      ok: true,
    });
    await usage.settled();
    const [draft, lookup, step, rows] = store.events().map((event) => event.activity);
    expect(draft).toMatchObject({ variant: "draftStep" });
    expect(draft).not.toHaveProperty("subject");
    if (!lookup?.subject || lookup.revision === undefined) {
      throw new Error("Analysis revision missing");
    }
    expect(lookup.subject.kind).toBe("analysis");
    const identity = { subject: lookup.subject, revision: lookup.revision };
    expect(step).toMatchObject({ ...identity, variant: "step" });
    expect(rows).toMatchObject({ ...identity, variant: "published" });
    expect(JSON.stringify(store.events())).not.toMatch(
      /ana@example|refunds|select |dipper_warehouse/iu,
    );
  });

  it("records Run all on the page as the published notebook, run by the person who pressed it", async () => {
    const store = memoryUsage();
    const usage = usageLog(store, (error) => {
      throw error;
    });
    expect(await publish()).toMatchObject({ ok: true });
    const ref = { kind: "analysis", name: APP };
    const { kind, id, revision } = answer(Resolved, await call("subject.resolve", ref));
    expect(kind).toBe("analysis");
    warehouseReturns({ status: "ok", n: 7, contact: EMAIL });
    const surface = { name: "web", via: "session" } as const;
    expect(await call("analysis.run", { app: APP }, { usage, surface })).toMatchObject({
      ok: true,
      result: { ran: ["refunds", "late"] },
    });
    await usage.settled();
    const [pressed] = store.events();
    expect(pressed).toMatchObject({
      command: "analysis.run",
      person: DEV,
      ok: true,
      activity: {
        ...{ subject: { kind, id }, revision, variant: "published" },
        ...{ trigger: "human", executor: "caller", initiator: DEV },
      },
    });
    expect(pressed?.activity).not.toHaveProperty("parentId");
  });

  it("shows others the shared columns of the author's rows, and runs nothing", async () => {
    await publish();
    expect(await see("refunds")).toMatchObject({ ok: false, error: { code: "not_found" } });
    await share();
    const asked = fake.queries.length;
    expect(await see("refunds")).toMatchObject(
      rowsOf({
        ...{ status: "late", n: "[hidden]", contact: "[email]" },
        "at.home.street": "[hidden]",
      }),
    );
    expect(await see("late")).toMatchObject(rowsOf({ total: "[hidden]" }));
    // The scope shows contact details in a shared column, and no other column.
    expect(await see("refunds", VIEWER, ["pii"])).toMatchObject(
      rowsOf({ status: "late", n: "[hidden]", contact: EMAIL }),
    );
    expect(await see("refunds", DEV, ["pii"])).toMatchObject(
      rowsOf({ status: "late", n: 4, contact: EMAIL }),
    );
    const csv = await call("export.dataset", { app: APP, dataset: "refunds" }, {}, VIEWER);
    expect(csv).toMatchObject({
      ok: true,
      result: { csv: matching(/late,\[hidden\],\[email\],\[hidden\]/) },
    });
    expect(fake.queries).toHaveLength(asked);
  });

  it("keeps the code, the draft and running it to developers", async () => {
    await publish();
    await share();
    const opened = await call("app.get", { app: APP }, {}, VIEWER);
    expect(opened).toMatchObject({ ok: true, result: { can: { edit: false } } });
    expect(JSON.stringify(opened)).not.toMatch(/raw|sum\(n\)/);
    expect(JSON.stringify(await call("app.get", { app: APP }))).toMatch(/sum\(n\)/);
    for (const [name, input] of [
      ["app.edit", { app: APP, ops: [add("more", RAW)] }],
      ["app.copy", { from: APP, app: "mine", title: "Mine" }],
      ["analysis.run", { app: APP }],
      ["dataset.run", { app: APP, dataset: "refunds", draft: true }],
    ] as const) {
      expect(await call(name, input, {}, EDITOR)).toMatchObject({
        ok: false,
        error: { code: "forbidden" },
      });
    }
  });

  it("runs again for everyone, and shows no rows of a step the file changed", async () => {
    await publish();
    await share();
    warehouseReturns({ status: "ok", n: 5, contact: null });
    expect(await call("analysis.run", { app: APP })).toMatchObject({ ok: true });
    expect(await see("refunds")).toMatchObject(
      rowsOf({ status: "ok", n: "[hidden]", contact: null }),
    );
    // A new draft starts from the rows everyone sees, and publishing it doesn't bring back older ones.
    await edit({ op: "dataset.update", name: "late", set: { shared: ["total"] } });
    expect(await read("late")).toMatchObject({ ok: true, result: { ran: { changed: false } } });
    expect(await publish()).toMatchObject({ ok: true });
    expect(await see("late")).toMatchObject(rowsOf({ total: null }));
    const file = join(repo.repoDir, "apps", APP, "app.yaml");
    await writeFile(file, (await readFile(file, "utf8")).replace("count(*)", "max(id)"));
    expect(await see("refunds")).toMatchObject({ ok: true, result: { ran: { at: null } } });
  });

  it("runs the steps above one in a new draft, which so far has only the published rows", async () => {
    await publish();
    warehouseReturns({ status: "late", n: 5 });
    expect(await call("analysis.run", { app: APP })).toMatchObject({ ok: true });
    await edit(add("more", LATE));
    warehouseReturns({ status: "late", n: 6 });
    expect(await run("more")).toMatchObject({ ok: true, result: { ran: ["refunds", "more"] } });
  });

  it("locks a step, and those worked out from it, to people who can't see its metrics", async () => {
    fake.members.set("everyone", [
      { name: "orders.count", kind: "measure" },
      { name: "orders.buyer", kind: "dimension", meta: { pii: true } },
    ]);
    const cogs = { measures: ["orders.cogs"] };
    const over = { source: "derived", sql: "select * from cogs", shared: ["orders.cogs"] };
    await edit(add("orders", orders), add("cogs", cogs), add("margin", over));
    warehouseReturns({ status: "late", n: 4, contact: EMAIL });
    const measure = (name: string) => ({ [name]: { type: "number", title: name } });
    fake.replies.push(
      {
        annotation: {
          measures: measure("orders.count"),
          dimensions: { "orders.buyer": { type: "string", title: "Buyer" } },
          timeDimensions: {},
        },
        data: [{ "orders.count": 2, "orders.buyer": "Ana" }],
      },
      {
        annotation: { measures: measure("orders.cogs"), dimensions: {}, timeDimensions: {} },
        data: [{ "orders.cogs": 7 }],
      },
    );
    const { person } = repo.as(DEV);
    const author = { person: { ...person, scopes: ["pii"] } };
    expect(await run(undefined, author)).toMatchObject({ ok: true });
    expect(await call("app.publish", { app: APP }, author)).toMatchObject({ ok: true });
    await call("app.set", { app: APP, visibility: "restricted", groups: ["finance"] });
    expect(await see("margin")).toMatchObject(rowsOf({ "orders.cogs": 7 }));
    expect(await see("orders")).toMatchObject(
      rowsOf({ "orders.count": 2, "orders.buyer": "[hidden]" }),
    );
    expect(await see("orders", VIEWER, ["pii"])).toMatchObject(rowsOf({ "orders.buyer": "Ana" }));
    // Someone who sees every app but isn't in finance.
    for (const step of ["cogs", "margin"]) {
      expect(await see(step, "nia@acme.com")).toMatchObject({
        ok: false,
        error: { code: "restricted" },
      });
    }
  });

  it("takes its rows with it when deleted, so a later one of its name starts empty", async () => {
    await publish();
    await share();
    const remove = { app: APP, confirm: true };
    expect(await call("app.remove", remove, { customState: undefined })).toMatchObject({
      ok: false,
      error: { code: "not_set_up" },
    });
    expect(await call("app.remove", remove)).toMatchObject({ ok: true });

    await create();
    await edit(add("refunds", ROWS), add("late", LATE));
    expect(await read("refunds")).toMatchObject({
      ok: true,
      result: { current: { rows: [] }, ran: { at: null } },
    });
    expect(await publish()).toMatchObject(refused(/Run refunds, late first/));
  });
});
