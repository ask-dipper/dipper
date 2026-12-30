// Functions that change another tool, in this test stack's sandbox image, over a stand-in tool: one
// pauses the ads that lose money, and one makes an order and then its lines, which need the order's
// ID. Only function.apply sends anything (concept/connections.md#making-changes).
import { expect, it } from "bun:test";
import { readTestStack } from "../config.ts";
import { FunctionResult } from "../functions/schema.ts";
import { dockerSandbox } from "../sandbox/docker.ts";
import { containing, ADS, CHAT, outsideApis, SCHEDULE } from "../test/outside-apis.ts";
import { answer } from "../test/result.ts";

const PAUSE = `"""Pauses each ad that earned less than it should for what it cost."""
import dipper

def run(roas: float):
    ads = dipper.http("ads")
    rows, path = [], "/ads"
    while path:
        page = ads.get(path).json()
        rows += page["data"]
        path = page["next"]
    weak = [ad for ad in rows if ad["live"] and ad["sales"] < roas * ad["spend"]]
    told = [ads.patch(f"/ads/{ad['id']}", json={"live": False}) for ad in weak]
    return {"summary": f"{len(weak)} of {len(rows)} ads earn too little.", "told": told}
`;

const ALL = `"""Reads every order and keeps them all."""
import dipper

def run():
    shop = dipper.http("ads")
    rows = []
    for page in range(10):
        rows += shop.get("/orders", params={"page": page}).json()
    return {"summary": f"{len(rows)} orders"}
`;

const ORDER = `"""Orders each SKU from the supplier."""
import dipper

def run(skus: list[str]):
    shop = dipper.http("ads")
    order = shop.post("/orders", json={"customer": 7})
    if not order.ok:
        return {"summary": "The supplier said no: " + order.text}
    order_id = order.json()["order"]["id"]
    for sku in skus:
        shop.post(f"/orders/{order_id}/lines", json={"sku": sku}).check()
    return {"summary": f"Order {order_id} has {len(skus)} lines."}
`;

it("pauses only the ads that lose money, once, after a person saw which", async () => {
  const live = new Map([1, 2, 3, 4].map((id) => [id, true]));
  const sales = new Map([
    [1, 500],
    [2, 90],
    [3, 199],
    [4, 200],
  ]);
  const adsOf = (ids: readonly number[]) =>
    ids.map((id) => ({ id, spend: 100, sales: sales.get(id), live: live.get(id) }));
  const { publish, run, world } = await outsideApis();
  world.reply = ({ method, url }) => {
    const { origin, pathname, search } = new URL(url);
    if (method === "PATCH") {
      live.set(Number(pathname.split("/").at(-1)), false);
      return Response.json({ ok: true });
    }
    return search === ""
      ? Response.json({ data: adsOf([1, 2]), next: `${origin}/v1/ads?page=2` })
      : Response.json({ data: adsOf([3, 4]), next: null });
  };
  const inChat = { surface: CHAT, sandbox: dockerSandbox(readTestStack().sandbox) };
  await publish("pause", PAUSE);
  await run("omar", "connection.save", ADS);

  const input = { name: "workspace.pause", params: { roas: 2 } };
  const shown = answer(FunctionResult, await run("omar", "function.run", input, inChat));
  expect(shown.summary).toBe("2 of 4 ads earn too little.");
  expect(shown.values).toEqual({ told: ["Not sent", "Not sent"] });
  expect(shown.changes?.requests).toEqual([
    'ads PATCH /ads/2 {"live":false}',
    'ads PATCH /ads/3 {"live":false}',
  ]);
  expect([...live.values()]).toEqual([true, true, true, true]);

  const allowed = { ...input, code: shown.changes?.code };
  expect(await run("omar", "function.apply", allowed, inChat)).toMatchObject({
    result: { changes: [{ state: "done" }, { state: "done" }] },
  });
  expect([...live.values()]).toEqual([true, false, false, true]);

  // The same yes again finds nothing left to pause, so it sends nothing.
  const before = world.asked.length;
  expect(await run("omar", "function.apply", allowed, inChat)).toMatchObject({
    result: { changes: [] },
  });
  expect(world.asked.slice(before).map(({ method }) => method)).toEqual(["GET", "GET"]);
}, 60_000);

it("holds all a routine's function may read in the container's memory", async () => {
  const { publish, run, world } = await outsideApis();
  const order = {
    id: 9,
    email: "ana@example.com",
    total: "12.50",
    items: [{ sku: "mug", qty: 2 }],
  };
  // Ten pages of a little under 10 MB each, as the pipe carries them.
  const page = JSON.stringify(Array.from({ length: 95_000 }, () => order));
  world.reply = () => new Response(page);
  await publish("all", ALL);
  await run("omar", "connection.save", ADS);
  const inRoutine = {
    ...{ surface: SCHEDULE, sandbox: dockerSandbox(readTestStack().sandbox) },
    functionRun: { signal: new AbortController().signal, changing: false },
  };
  const ran = await run("omar", "function.run", { name: "workspace.all" }, inRoutine);
  expect(ran).toMatchObject({ ok: true, result: { summary: "950000 orders" } });
}, 60_000);

it("makes an order, then its lines with the order's own ID", async () => {
  const { publish, run, world } = await outsideApis();
  const lines: string[] = [];
  let refuses = "none";
  world.reply = ({ url }) => {
    const { pathname } = new URL(url);
    if (pathname.endsWith("/orders")) {
      return refuses === "orders"
        ? new Response("no such customer", { status: 422 })
        : new Response('{"order":{"id":9007199254740993}}', { status: 201 });
    }
    lines.push(pathname);
    return new Response("{}", { status: refuses === "lines" && lines.length === 2 ? 404 : 201 });
  };
  const inChat = { surface: CHAT, sandbox: dockerSandbox(readTestStack().sandbox) };
  await publish("order", ORDER);
  await run("omar", "connection.save", ADS);
  const input = { name: "workspace.order", params: { skus: ["mug", "cap"] } };
  const { changes } = answer(FunctionResult, await run("omar", "function.run", input, inChat));
  expect(changes).toMatchObject({ requests: ['ads POST /orders {"customer":7}'], waits: true });
  expect(world.asked).toEqual([]);

  const allowed = { ...input, code: changes?.code };
  const line = "/v1/orders/9007199254740993/lines";
  expect(await run("omar", "function.apply", allowed, inChat)).toMatchObject({
    result: { summary: "Order 9007199254740993 has 2 lines." },
  });
  expect(lines).toEqual([line, line]);

  // The function handles this refusal itself, and stops at the next.
  refuses = "orders";
  expect(await run("omar", "function.apply", allowed, inChat)).toMatchObject({
    error: { code: "upstream", message: containing("no such customer") },
  });
  refuses = "lines";
  lines.length = 0;
  expect(await run("omar", "function.apply", allowed, inChat)).toMatchObject({
    error: { code: "partway", message: containing("2 changes already went through") },
  });
}, 60_000);
