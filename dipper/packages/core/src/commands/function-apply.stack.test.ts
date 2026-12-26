// A function that pauses ads which lose money, in this test stack's sandbox image, over a stand-in
// ad tool: it reads what each ad earned, asks for the changes, and only function.apply makes them
// (concept/connections.md#making-changes).
import { expect, it } from "bun:test";
import { readTestStack } from "../config.ts";
import { FunctionResult } from "../functions/schema.ts";
import { dockerSandbox } from "../sandbox/docker.ts";
import { containing, ADS, CHAT, outsideApis } from "../test/outside-apis.ts";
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
  expect(shown.values).toEqual({ told: [null, null] });
  expect(shown.changes?.requests).toEqual([
    'ads PATCH /ads/2 {"live":false}',
    'ads PATCH /ads/3 {"live":false}',
  ]);
  expect([...live.values()]).toEqual([true, true, true, true]);

  const { code, seen } = shown.changes ?? {};
  const allowed = { ...input, code, seen };
  expect(await run("omar", "function.apply", allowed, inChat)).toMatchObject({
    result: { changes: [{ state: "made" }, { state: "made" }], unsent: 0 },
  });
  expect([...live.values()]).toEqual([true, false, false, true]);

  // The same yes again finds nothing left to pause, so it sends nothing.
  const before = world.asked.length;
  expect(await run("omar", "function.apply", allowed, inChat)).toMatchObject({
    error: { code: "conflict", message: containing("change nothing now") },
  });
  expect(world.asked.slice(before).map(({ method }) => method)).toEqual(["GET", "GET"]);
}, 60_000);
