// A database upgraded from the previous Home has only desktop rows, even before a first visit.
import { expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { clientRepoWith } from "../test/client-repo.ts";
import { STARTER, sqlHomeDesks } from "../home/desk-store.ts";
import { initialLayout } from "../home/starter.ts";
import { numbers, shortcuts } from "../home/references.ts";
import { fail, testDatabases } from "../test/databases.ts";
import { postgresStores, storeMigration } from "../stores.ts";
import { DEFAULT_HOME_RANGE } from "../model/metric-result.ts";
import { CHANGES } from "./changes.ts";
import { filterHomeDates } from "./home-upgrade.ts";
import { updateSchema } from "./update.ts";

const { connect, urlOf } = testDatabases(
  "home_cli",
  "home_startup",
  "home_arranged",
  "home_shortcuts",
  "home_dates",
  "home_bird",
);
const beforeHome = CHANGES.findIndex((change) =>
  change.join(" ").includes("CREATE TABLE IF NOT EXISTS home_desk"),
);
const config = async () =>
  clientRepoWith("dipper.config.yaml", "timezone: UTC\nhome: { metrics: [orders.count] }\n", false);

async function seed(name: string) {
  const sql = connect(name);
  await updateSchema(sql, CHANGES.slice(0, beforeHome));
  await sql.query(`INSERT INTO app_pin (person,app,pinned_at) VALUES
    ('sam','weekly-sales','2026-01-02T00:00:00Z'), ('sam','hub:sales','2026-01-01T00:00:00Z'),
    ('maya','inventory-health','2026-01-01T00:00:00Z')`);
  await sql.query(`INSERT INTO home_metric (person,metrics,chosen_at) VALUES
    ('sam',ARRAY['orders.cogs','orders.count'],now()), ('li',ARRAY['orders.cogs'],now())`);
  await sql.query(`INSERT INTO home_range (person,unit,count,current,chosen_at) VALUES
    ('sam','month',3,true,now()), ('priya','week',4,false,now())`);
  return sql;
}

async function checkOtherHomes(desks: ReturnType<typeof sqlHomeDesks>): Promise<void> {
  expect(numbers((await desks.get("li"))?.data.layout.items ?? [])).toEqual(["orders.cogs"]);
  for (const person of ["maya", "priya"]) {
    const row = await desks.get(person);
    expect(row?.data.chosen).toBe(false);
    expect(numbers(row?.data.layout.items ?? [])).toEqual(["orders.count"]);
  }
  expect((await desks.get("priya"))?.data.range).toEqual({
    operator: "in_last",
    unit: "week",
    count: 4,
    completed: true,
    compare: "previous_period",
  });
}

it("converts pins, chosen numbers, dates and defaults before the first read and removes the old tables", async () => {
  const sql = await seed("home_cli");
  const auth = { secret: "s".repeat(32), databaseUrl: urlOf("home_cli") };
  const migrate = storeMigration({ auth, repoDir: await config() }, fail);
  expect(await migrate?.()).toEqual({ from: beforeHome, to: CHANGES.length });
  const desks = sqlHomeDesks(sql);
  const sam = await desks.get("sam");
  if (sam === undefined) {
    throw new Error("Sam's Home was not imported.");
  }
  expect(sam).toMatchObject({
    version: 1,
    data: {
      chosen: true,
      range: { operator: "in_last", unit: "month", count: 3, compare: "previous_period" },
      pins: [
        { id: "hub:sales", pinnedAt: "2026-01-01T00:00:00.000Z" },
        { id: "weekly-sales", pinnedAt: "2026-01-02T00:00:00.000Z" },
      ],
    },
  });
  expect(shortcuts(sam.data.layout.items)).toMatchObject([
    { kind: "hub", target: "sales" },
    { kind: "app", target: "weekly-sales" },
  ]);
  expect(numbers(sam.data.layout.items)).toEqual(["orders.cogs", "orders.count"]);
  await checkOtherHomes(desks);
  expect(await desks.get("new")).toBeUndefined();
  expect(
    (
      await sql.query(`SELECT table_name FROM information_schema.tables WHERE table_schema='public'
    AND table_name IN ('app_pin', 'home_metric', 'home_range')`)
    ).rows,
  ).toEqual([]);
  expect(await migrate?.()).toEqual({ from: CHANGES.length, to: CHANGES.length });
  expect(await desks.get("sam")).toEqual(sam);
});

it("leaves the original choices and version intact on failure and retries on web startup", async () => {
  const sql = await seed("home_startup");
  const databaseUrl = urlOf("home_startup");
  const repoDir = await config();
  await sql.query(`CREATE VIEW hold_pins AS SELECT app FROM app_pin`);
  const error = await rejectionOf(postgresStores(databaseUrl, fail, { makeTables: true, repoDir }));
  expect(error).toMatchObject({ code: "2BP01" }); // A view still depends on the table.
  expect((await sql.query("SELECT version FROM schema_version")).rows).toEqual([
    { version: beforeHome },
  ]);
  expect((await sql.query("SELECT app FROM app_pin")).rows).toHaveLength(3);
  await sql.query("DROP VIEW hold_pins");
  const stores = await postgresStores(databaseUrl, fail, { makeTables: true, repoDir });
  try {
    expect((await stores.homeDesks.get("sam"))?.data.pins).toHaveLength(2);
    expect(numbers((await stores.homeDesks.get("priya"))?.data.layout.items ?? [])).toEqual([
      "orders.count",
    ]);
  } finally {
    await stores.close();
  }
});

it("preserves arranged desktops and their versions when older choices still exist", async () => {
  const sql = await seed("home_arranged");
  await updateSchema(sql, CHANGES.slice(0, beforeHome + 1));
  const desks = sqlHomeDesks(sql);
  const data = { layout: initialLayout([], ["orders.total"]), pins: [], chosen: true };
  await desks.save(STARTER, 0, { ...data, chosen: false });
  await desks.save("sam", 0, data);
  await desks.save("sam", 1, { ...data, layout: { ...data.layout, scene: "pond" } });
  const sam = await desks.get("sam");
  const team = await desks.get(STARTER);
  expect(sam).toMatchObject({ version: 2, data: { layout: { scene: "pond" } } });
  await updateSchema(sql, CHANGES, {
    homeMetrics: async () => Promise.resolve(["orders.count"]),
  });
  expect(await desks.get("sam")).toEqual(sam);
  expect(await desks.get(STARTER)).toEqual(team);
  expect((await desks.get("maya"))?.data.pins).toHaveLength(1);
  expect(await desks.get("new")).toBeUndefined();
});

it("takes metric shortcuts off saved Homes, with the folders that held nothing else", async () => {
  const sql = connect("home_shortcuts");
  const removal = CHANGES.findIndex((change) => change.join(" ").includes(`@.kind == "metric"`));
  await updateSchema(sql, CHANGES.slice(0, removal));
  const spot = { x: 0, y: 0, w: 1, h: 1 };
  const metric = { id: "count", kind: "metric", target: "orders.count" };
  const app = { id: "sales", kind: "app", target: "weekly-sales" };
  const folder = (id: string, inside: unknown[]) => ({
    ...spot,
    id,
    kind: "folder",
    name: id,
    inside,
  });
  const note = { ...spot, id: "text", kind: "note", text: "metric" };
  const number = { ...spot, id: "number-1", kind: "number", metric: "orders.count" };
  const save = async (person: string, items: unknown[]) =>
    sql.query("INSERT INTO home_desk (person,version,data) VALUES ($1,3,$2)", [
      person,
      { layout: { ...initialLayout([], []), items }, pins: [], chosen: false },
    ]);
  await save("sam", [
    note,
    { ...spot, ...metric },
    folder("mixed", [metric, app]),
    folder("figures", [metric]),
    folder("empty", []),
    number,
  ]);
  await save(STARTER, [{ ...spot, ...metric }]);
  await save("maya", [note, folder("empty", [])]);
  await updateSchema(sql);
  const desks = sqlHomeDesks(sql);
  const sam = await desks.get("sam");
  expect(sam?.version).toBe(4);
  const items: unknown = sam?.data.layout.items;
  expect(items).toEqual([note, folder("mixed", [app]), folder("empty", []), number]);
  expect(await desks.get(STARTER)).toMatchObject({ version: 4, data: { layout: { items: [] } } });
  expect(await desks.get("maya")).toMatchObject({ version: 3 });
});

it("turns saved weeks and months into date filters, and leaves other Homes alone", async () => {
  const sql = connect("home_dates");
  const filters = CHANGES.findIndex((change) => change.includes(filterHomeDates));
  await updateSchema(sql, CHANGES.slice(0, filters));
  const save = async (person: string, dates: object) =>
    sql.query("INSERT INTO home_desk (person,version,data) VALUES ($1,3,$2)", [
      person,
      { layout: initialLayout([], []), pins: [], chosen: false, ...dates },
    ]);
  await save("sam", { range: { unit: "week", count: 4, current: false } });
  await save("maya", { range: { unit: "month", count: 2, current: true } });
  await save("li", {});
  await updateSchema(sql);
  const desks = sqlHomeDesks(sql);
  const compared = { operator: "in_last", compare: "previous_period" };
  expect(await desks.get("sam")).toMatchObject({
    version: 4,
    data: { range: { ...compared, unit: "week", count: 4, completed: true } },
  });
  const maya = await desks.get("maya");
  expect(maya?.data.range).toEqual({
    operator: "in_last",
    unit: "month",
    count: 2,
    compare: "previous_period",
  });
  expect(await desks.get("li")).toMatchObject({ version: 3 });
  expect(await desks.metrics.getRange("li")).toEqual(DEFAULT_HOME_RANGE);
});

it("removes bird widgets from team and personal Homes without moving other tiles", async () => {
  const sql = connect("home_bird");
  const shrink = CHANGES.findIndex((change) => change.join(" ").includes(`@.kind == "bird"`));
  await updateSchema(sql, CHANGES.slice(0, shrink));
  const note = { id: "text", kind: "note", text: "bird", x: 0, y: 0, w: 2, h: 2 };
  const bird = { id: "bird", kind: "bird" };
  const save = async (person: string, items: unknown[]) =>
    sql.query("INSERT INTO home_desk (person,version,data) VALUES ($1,3,$2)", [
      person,
      { layout: { ...initialLayout([], []), items }, pins: [], chosen: false },
    ]);
  await save(STARTER, [{ ...bird, x: 2, y: 4, w: 2, h: 2 }, note]);
  await save("sam", [note, { ...bird, x: 8, y: 0, w: 4, h: 3 }]);
  await save("maya", [note]);
  await save("only", [{ ...bird, id: "custom", x: 0, y: 0, w: 1, h: 1 }]);
  await updateSchema(sql);
  const desks = sqlHomeDesks(sql);
  const itemsOf = async (person: string): Promise<unknown> =>
    (await desks.get(person))?.data.layout.items;
  expect(await itemsOf(STARTER)).toEqual([note]);
  expect(await itemsOf("sam")).toEqual([note]);
  expect(await itemsOf("only")).toEqual([]);
  expect(await desks.get("only")).toMatchObject({ version: 4 });
  expect(await desks.get("sam")).toMatchObject({ version: 5 });
  expect(await desks.get("maya")).toMatchObject({ version: 3 });
});
