import { modelUses, renameInStores } from "../model-uses.ts";
import { playDesks } from "../test/store-scenarios.ts";
import { beforeEach, expect, it } from "bun:test";
import type { Context } from "../command.ts";
import { resultOf } from "../calls/command.ts";
import { DEFAULT_HOME_RANGE } from "../model/metric-result.ts";
import { runCommand } from "../registry.ts";
import { memoryStores } from "../stores.ts";
import { clientRepo } from "../test/client-repo.ts";
import { salesCube } from "../test/drafts-repo.ts";

const cube = salesCube();
const sam = "sam@acme.com";
const maya = "maya@acme.com";
const ana = "ana@acme.com";
let as: (person: string) => Context;
beforeEach(async () => {
  const repo = await clientRepo(false);
  cube.cubeMeta.set("orders", { date: "placed" });
  cube.members.get("everyone")?.push({ name: "orders.placed", kind: "dimension", type: "time" });
  const stores = memoryStores((error) => {
    throw error;
  });
  as = (email) => ({ ...cube.as(email, repo), ...stores, homeMetrics: ["orders.count"] });
});

const read = async (person = sam) => resultOf(await runCommand("home.layout.get", {}, as(person)));
const edit = async (changes: unknown[], version = 0, person = sam) =>
  runCommand("home.layout.edit", { version, changes }, as(person));
const icon = (id: string) => ({ op: "add", item: { id, kind: "app", target: "sales" } });

it("uses one desktop version for pins, numbers, dates and layout edits", async () => {
  expect(as(sam)).not.toHaveProperty("pins");
  expect(as(sam)).not.toHaveProperty("homeChoices");
  const at = as(sam).now().toISOString();
  const range = { operator: "in_current", unit: "quarter", compare: "same_period_last_year" };
  expect(await runCommand("pin.add", { app: "sales" }, as(sam))).toMatchObject({ ok: true });
  expect(await runCommand("pin.add", { app: "sales" }, as(sam))).toMatchObject({ ok: true });
  expect(await read()).toMatchObject({ source: "personal", version: 1 });
  expect(await runCommand("home.set", { metrics: ["orders.cogs"], range }, as(sam))).toMatchObject({
    ok: true,
  });
  const before = await read();
  expect(before).toMatchObject({ source: "personal", version: 2 });
  expect(JSON.stringify(before)).toContain("orders.cogs");
  expect(JSON.stringify(before)).toContain('"sales"');
  expect(await edit([icon("copy")], 2)).toMatchObject({ ok: true });
  expect(resultOf(await runCommand("pin.list", {}, as(sam)))).toEqual([
    { id: "sales", pinnedAt: at },
  ]);
  expect(resultOf(await runCommand("home.metric.list", {}, as(sam)))).toMatchObject({
    range,
    metrics: [{ name: "orders.cogs" }],
  });
  await runCommand("pin.remove", { app: "sales" }, as(sam));
  expect(JSON.stringify(await read())).not.toContain('"sales"');
  await runCommand("home.set", { metrics: ["orders.count"], range: null }, as(sam));
  expect(JSON.stringify(await read())).not.toContain("orders.cogs");
  expect(JSON.stringify(await read())).toContain("orders.count");
  expect(await read()).toMatchObject({ version: 5 });
  expect(resultOf(await runCommand("pin.list", {}, as(sam)))).toEqual([]);
});

it("pins once for two copies in a folder and unpins when the last icon goes", async () => {
  const changes = [
    icon("first"),
    icon("second"),
    { op: "file", id: "second", into: "first" },
    { op: "rename", id: "first", name: "My report" },
  ];
  expect(await edit(changes)).toMatchObject({ ok: true, result: { version: 1 } });
  expect(JSON.stringify(await read())).toContain("My report");
  expect(await edit([{ op: "remove", id: "first" }], 1)).toMatchObject({ ok: true });
  expect(resultOf(await runCommand("pin.list", {}, as(sam)))).toMatchObject([{ id: "sales" }]);
  expect(await edit([{ op: "remove", id: "second" }], 2)).toMatchObject({ ok: true });
  expect(resultOf(await runCommand("pin.list", {}, as(sam)))).toEqual([]);
});

it("applies edits together, refuses stale tabs, unsafe links and inaccessible apps", async () => {
  expect(await edit([icon("one"), { op: "remove", id: "missing" }])).toMatchObject({ ok: false });
  expect(await edit([icon("one")], 0, ana)).toMatchObject({ ok: false });
  const bad = { id: "bad", kind: "link", target: "javascript:alert(1)" };
  expect(await edit([{ op: "add", item: bad }])).toMatchObject({ ok: false });
  expect(await edit([icon("one")])).toMatchObject({ ok: true });
  expect(await edit([icon("lost")])).toMatchObject({ ok: false, error: { code: "conflict" } });
  expect(JSON.stringify(await read())).not.toContain("lost");
});

it("keeps an open metric picker from overwriting a later layout edit", async () => {
  const expected = { version: 0, starterVersion: 0 };
  expect(await edit([icon("report")])).toMatchObject({ ok: true });
  expect(
    await runCommand("home.set", { metrics: ["orders.cogs"], expected }, as(sam)),
  ).toMatchObject({ ok: false, error: { code: "conflict" } });
  expect(
    await runCommand("home.set", { expected: { ...expected, version: 1 } }, as(sam)),
  ).toMatchObject({ ok: false, error: { code: "invalid_input" } });
  expect(
    await runCommand(
      "home.set",
      { metrics: ["orders.cogs"], expected: { ...expected, version: 1 } },
      as(sam),
    ),
  ).toMatchObject({ ok: true, result: { metrics: [{ name: "orders.cogs" }] } });
  expect(await read()).toMatchObject({ version: 2 });
});

it.each(["mountains", "forest", "dunes", "seaside", "snow", "city"])(
  "keeps the %s wallpaper",
  async (scene) => {
    expect(await edit([{ op: "wallpaper", scene, sky: "now" }])).toMatchObject({ ok: true });
    expect(await read()).toMatchObject({ layout: { scene } });
  },
);

it("uses only an admin's visible starting layout for new and reset people", async () => {
  await edit([{ op: "wallpaper", scene: "sky", sky: "noon" }]);
  expect(
    await runCommand("home.starter.set", { version: 1, starterVersion: 0 }, as(sam)),
  ).toMatchObject({ ok: false, error: { code: "forbidden" } });
  const change = [icon("report"), { op: "wallpaper", scene: "pond", sky: "now" }];
  expect(await edit(change, 0, maya)).toMatchObject({ ok: true });
  expect(
    await runCommand("home.starter.set", { version: 1, starterVersion: 0 }, as(maya)),
  ).toMatchObject({ ok: true });
  expect(await read()).toMatchObject({ layout: { scene: "sky" } });
  expect(await read(ana)).toMatchObject({ source: "team", layout: { scene: "pond" } });
  expect(JSON.stringify(await read(ana))).not.toContain("sales");
  expect(await edit([{ op: "reset" }], 1)).toMatchObject({ ok: true });
  expect(await read()).toMatchObject({ layout: { scene: "pond" } });
  expect(resultOf(await runCommand("pin.list", {}, as(sam)))).toMatchObject([{ id: "sales" }]);
});

it("leaves a restricted starter icon’s space and id free on a new desk and on reset", async () => {
  await edit(
    [
      icon("report"),
      { op: "add", item: { kind: "note", id: "private", text: "Only mine" } },
      { op: "add", item: { kind: "link", target: "https://example.com/private", id: "link" } },
      { op: "window", box: { kind: "app", target: "sales", x: 20, y: 40, w: 820, h: 600 } },
    ],
    0,
    maya,
  );
  expect(
    await runCommand("home.starter.set", { version: 1, starterVersion: 0 }, as(maya)),
  ).toMatchObject({ ok: true });
  expect(JSON.stringify(await read())).not.toContain("private");
  expect(await read()).toMatchObject({ layout: { windows: [] } });
  const item = { id: "report", kind: "note", text: "My own note" };
  expect(await edit([{ op: "add", item, x: 0, y: 0 }], 0, ana)).toMatchObject({ ok: true });
  const first = await as(ana).homeDesks?.get(ana);
  expect(first?.data.pins).toEqual([]);
  expect(first?.data.layout.items.find(({ id }) => id === "report")).toMatchObject({
    ...item,
    x: 0,
    y: 0,
  });
  expect(await edit([{ op: "reset" }], 1, ana)).toMatchObject({ ok: true });
  expect(JSON.stringify(await as(ana).homeDesks?.get(ana))).not.toContain("sales");
});

it("covers any dates a date filter can, compared as the filter says", async () => {
  const set = async (range: unknown) => runCommand("home.set", { range }, as(ana));
  const period = async () => resultOf(await runCommand("home.metric.list", {}, as(ana)));
  const between = { operator: "between", start: "2026-11-02", end: "2026-11-08" };
  await set({ ...between, compare: "same_weekdays_last_year" });
  expect(await period()).toMatchObject({
    period: {
      current: { periods: [{ first: "2026-11-02", last: "2026-11-08" }] },
      previous: { periods: [{ first: "2025-11-03", last: "2025-11-09" }] },
    },
  });
  // Null is all dates, not the default.
  await set(null);
  expect(await period()).toMatchObject({ range: null, period: { current: null, previous: null } });
  await set({ operator: "before", date: "2026-11-02", compare: "previous_period" });
  expect(await period()).toMatchObject({ period: { previous: null } });
  await set(DEFAULT_HOME_RANGE);
  expect(await period()).toMatchObject({ range: DEFAULT_HOME_RANGE });
  expect(await set({ operator: "is", unit: "month", values: ["2026-11-05"] })).toMatchObject({
    ok: false,
    error: { code: "invalid_input" },
  });
});

it("offers Use default when the team changes numbers after a person arranged Home", async () => {
  await edit([{ op: "wallpaper", scene: "sky", sky: "dusk" }]);
  expect(await runCommand("home.set", { metrics: ["orders.cogs"] }, as(maya))).toMatchObject({
    ok: true,
  });
  expect(
    await runCommand("home.starter.set", { version: 1, starterVersion: 0 }, as(maya)),
  ).toMatchObject({ ok: true });
  expect(await runCommand("home.metric.list", {}, as(sam))).toMatchObject({
    ok: true,
    result: { chosen: true, metrics: [{ name: "orders.count" }] },
  });
  expect(await runCommand("home.set", { metrics: null }, as(sam))).toMatchObject({
    ok: true,
    result: { chosen: false, metrics: [{ name: "orders.cogs" }] },
  });
  expect(await read()).toMatchObject({ layout: { scene: "sky", sky: "dusk" } });
});

it("keeps only the new choices and lets just one of two simultaneous writers through", async () => {
  const { homeDesks } = memoryStores((error) => {
    throw error;
  });
  const outcome = await playDesks(homeDesks);
  expect(outcome).toMatchObject({
    first: true,
    duplicate: false,
    winners: 1,
    renamed: { people: 1, team: true },
    rows: 2,
    other: undefined,
  });
  const mine = await homeDesks.get(sam);
  expect(mine?.version).toBe(3);
  expect(JSON.stringify(mine)).toContain("orders.placed");
});

it("refuses a shortcut to a metric, alone or in a folder", async () => {
  const item = { id: "count", kind: "metric", target: "orders.count" };
  const folder = { id: "figures", kind: "folder", name: "Figures", inside: [item] };
  for (const each of [item, folder]) {
    expect(await edit([{ op: "add", item: each }])).toMatchObject({
      ok: false,
      error: { code: "invalid_input" },
    });
  }
});

it("counts the numbers on Home as uses of a metric and leaves notes alone", async () => {
  await edit([{ op: "add", item: { id: "text", kind: "note", text: "orders.count" } }]);
  expect(await modelUses(as(sam), []).member("orders.count")).toContain("one person's Home");
  await as(sam).homeDesks?.rename(new Map([["orders.count", "orders.placed"]]));
  expect(await modelUses(as(sam), []).member("orders.count")).not.toContain("one person's Home");
  expect(JSON.stringify(await as(sam).homeDesks?.get(sam))).toContain('"text":"orders.count"');
});

it("renames a cube's numbers together and reports the team layout separately", async () => {
  await runCommand("home.set", { metrics: ["orders.count", "orders.cogs"] }, as(maya));
  expect(
    await runCommand("home.starter.set", { version: 1, starterVersion: 0 }, as(maya)),
  ).toMatchObject({ ok: true });
  const renamed = await renameInStores(as(maya), {
    swap: (value) => value,
    swapSql: (value) => value,
    files: [],
    metrics: [
      ["orders.count", "purchases.count"],
      ["orders.cogs", "purchases.cogs"],
    ],
  });
  expect(renamed).toEqual(["the starting Home layout", "one person's Home"]);
  const desks = as(maya).homeDesks;
  for (const person of [maya, ""]) {
    expect((await desks?.get(person))?.version).toBe(2);
    expect((await desks?.metrics.get(person))?.metrics).toEqual([
      "purchases.count",
      "purchases.cogs",
    ]);
  }
});

it("arranges a whole desktop in one call and never names an item the person can't see", async () => {
  const add = { op: "add", item: { kind: "note", id: "memo", text: "Mine" } };
  const items = [
    { id: "memo", x: 0, y: 0, w: 4, h: 2 },
    { id: "ask", x: 0, y: 5 },
  ];
  expect(await edit([add, { op: "place", items }])).toMatchObject({ ok: true });
  const after = (await as(sam).homeDesks?.get(sam))?.data.layout.items ?? [];
  for (const item of items) {
    expect(after.find(({ id }) => id === item.id)).toMatchObject(item);
  }
  expect(await edit([{ op: "place", items: [{ id: "gone", x: 0, y: 0 }] }], 1)).toMatchObject({
    ok: false,
    error: { code: "not_found" },
  });
});

it("tells an agent that finds its commands what it can do to Home", async () => {
  const chat = { ...as(sam), surface: { name: "chat" } } as const;
  const run = async (name: string, input: object) => resultOf(await runCommand(name, input, chat));
  const groups = JSON.stringify(await run("command.list", {}));
  expect(groups).toMatch(/"group":"home","about":"[^"]*add, move, resize/);
  expect(JSON.stringify(await run("command.list", { group: "home" }))).toMatch(
    /"home.layout.edit","about":"[^"]*move/,
  );
  const listed = await run("command.describe", { name: "home.layout.edit" });
  expect(JSON.stringify(listed)).toContain("removes first, then adds, then one place op");
  expect(JSON.stringify(listed)).toContain("number 2×1 to 4×3");
  expect(JSON.stringify(listed)).toContain("Puts several items exactly where you say");
  expect(await run("command.describe", { name: "home.layout.edit", op: "place" })).toMatchObject({
    input: { properties: { changes: { items: { required: ["op", "items"] } } } },
  });
  expect(JSON.stringify(await run("docs.search", { query: "customize homepage" }))).toContain(
    '"name":"home"',
  );
});
