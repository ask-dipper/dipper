import { renameInStores, usesOf } from "../model-uses.ts";
import { playDesks } from "../db/scenarios.ts";
import { beforeEach, expect, it } from "bun:test";
import { Value } from "typebox/value";
import { HomeOffers } from "../home/offers.ts";
import { resultOf, type Context } from "../command.ts";
import { runCommand } from "../registry.ts";
import { memoryStores } from "../stores.ts";
import { clientRepo } from "./client-repo.ts";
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
  const range = { unit: "month", count: 3, current: false } as const;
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

it("keeps the team's starting layout when Cube can't say which numbers the admin sees", async () => {
  await runCommand("home.set", { metrics: ["orders.count", "orders.cogs"] }, as(maya));
  await runCommand("home.starter.set", { version: 1, starterVersion: 0 }, as(maya));
  const before = await as(maya).homeDesks?.get("");
  const outage = { ...as(maya), cube: { apiUrl: "http://127.0.0.1:1", secret: "test" } };
  const input = { version: 1, starterVersion: 1 };
  expect(await runCommand("home.starter.set", input, outage)).toMatchObject({
    ok: false,
    error: { code: "upstream" },
  });
  expect(await as(maya).homeDesks?.get("")).toEqual(before);
  expect(await runCommand("home.starter.set", input, as(maya))).toMatchObject({ ok: true });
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

it("leaves a configured number the person can't query out of their first copy and of a reset", async () => {
  const context = { ...as(ana), homeMetrics: ["orders.cogs", "orders.count"] };
  const change = async (version: number, changes: unknown[]) =>
    runCommand("home.layout.edit", { version, changes }, context);
  const saved = async () => (await context.homeDesks?.metrics.get(ana))?.metrics;
  expect(await change(0, [{ op: "tidy" }])).toMatchObject({ ok: true });
  expect(await saved()).toEqual(["orders.count"]);
  expect(await change(1, [{ op: "reset" }])).toMatchObject({ ok: true });
  expect(await saved()).toEqual(["orders.count"]);
  expect(await runCommand("home.set", { metrics: null }, context)).toMatchObject({ ok: true });
  expect(await saved()).toEqual(["orders.count"]);
});

it("counts only a pin the person added as done, not the team layout's", async () => {
  const at = (day: string, person: string) => ({
    ...as(person),
    now: () => new Date(`${day}T14:00:00.000Z`),
  });
  const pinned = async () => {
    const offers = resultOf(await runCommand("home.offer.list", {}, as(sam)));
    return Value.Parse(HomeOffers, offers).things.find(({ id }) => id === "pin")?.done;
  };
  const publish = async (day: string, starterVersion: number) =>
    runCommand("home.starter.set", { version: 1, starterVersion }, at(day, maya));
  await runCommand("pin.add", { app: "sales" }, as(maya));
  expect(await publish("2026-11-19", 0)).toMatchObject({ ok: true });
  expect(resultOf(await runCommand("pin.list", {}, as(sam)))).toMatchObject([{ id: "sales" }]);
  expect(await pinned()).toBe(false);
  expect(await edit([{ op: "tidy" }])).toMatchObject({ ok: true });
  expect(await publish("2026-11-20", 1)).toMatchObject({ ok: true });
  expect(await pinned()).toBe(false);
  await runCommand("pin.remove", { app: "sales" }, as(sam));
  await runCommand("pin.add", { app: "sales" }, at("2026-11-21", sam));
  expect(await pinned()).toBe(true);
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
    greetings: 1,
    next: true,
    older: false,
    other: undefined,
  });
  const mine = await homeDesks.get(sam);
  expect(mine?.version).toBe(3);
  expect(JSON.stringify(mine)).toContain("orders.placed");
});

it("counts real metric references in folders and leaves notes alone", async () => {
  const item = {
    kind: "folder",
    id: "metrics",
    name: "Figures",
    inside: [{ id: "old", kind: "metric", target: "orders.count" }],
  };
  const note = { id: "text", kind: "note", text: "orders.count" };
  await edit([
    { op: "add", item },
    { op: "add", item: note },
    { op: "remove", id: "number-1" },
  ]);
  expect(await usesOf(as(sam), [], "orders.count")).toContain("one person's Home");
  await as(sam).homeDesks?.rename(new Map([["orders.count", "orders.placed"]]));
  expect(await usesOf(as(sam), [], "orders.count")).not.toContain("one person's Home");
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
