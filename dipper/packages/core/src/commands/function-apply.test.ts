// function.apply (concept/connections.md#making-changes): a dry run sends nothing, and a live one
// makes each change once as the function asks for it, within its limit, and by who may.
import { beforeEach, describe, expect, it } from "bun:test";
import type { Context } from "../command.ts";
import { codeName } from "../functions/code.ts";
import { fieldsOf, parsedJson } from "../json.ts";
import { runCommand } from "../registry.ts";
import { changesShown } from "./approvals.ts";
import { containing, ADS, adsApis, CHAT, PAUSE, pauseAd, said } from "../test/outside-apis.ts";

const NAME = "workspace.pause";

let apis: Awaited<ReturnType<typeof adsApis>>;

beforeEach(async () => {
  apis = await adsApis();
});

const apply = async (person: string, input: object, more: Partial<Context> = {}) =>
  apis.run(person, "function.apply", { name: NAME, ...input }, { surface: CHAT, ...more });

/** Runs the code it has now. */
async function applyNow(more: object = {}, context: Partial<Context> = {}) {
  const { code } = await apis.shown();
  return apply("omar", { code, ...more }, context);
}

const paths = () => apis.sent().map((each) => each.replace("https://api.ads.example/v1", ""));

/** An order whose lines need its ID, over the ad tool, which will do for any. */
function playOrder(): void {
  const lines = ["blue-mug", "red-mug"];
  apis.world.play = async (ask) => {
    const post = async (path: string, json: object) =>
      ask({ connection: "ads", method: "POST", path, json });
    const order = await post("/orders", { customer: 7 });
    if (order.status !== 201) {
      await post("/problems", { what: order.text });
      return;
    }
    const id = String(fieldsOf(parsedJson(order.text)).get("id"));
    for (const sku of lines) {
      await post(`/orders/${id}/lines`, { sku });
    }
  };
  apis.world.reply = ({ url }) =>
    url.endsWith("/orders")
      ? new Response('{"id":"9007199254740993"}', { status: 201 })
      : Response.json({}, { status: 201 });
}

describe("a function that makes changes", () => {
  it("never sends what Dipper blanked out, nor anything after it", async () => {
    apis.world.play = async (ask) => {
      await ask(pauseAd(1));
      await ask({ ...pauseAd(2), json: { to: "[email]" } }).catch(() => undefined);
      await ask(pauseAd(3)).catch(() => undefined);
    };
    const words = said(await applyNow());
    expect(words).toStartWith("partway: workspace.pause stopped partway");
    expect(words).toContain("customers' contact details");
    expect(paths()).toEqual(["PATCH /ads/1"]);
  });

  it("isn't for a function that changes nothing anywhere", async () => {
    const source = PAUSE.replace('dipper.http("ads")', 'dipper.http("none")');
    await apis.publish("quiet", source);
    const code = codeName({ "workspace.quiet": source });
    expect(said(await apply("omar", { name: "workspace.quiet", code }))).toContain(
      "run it with function.run",
    );
  });
});

describe("a yes that lasts", () => {
  const list = async (person: string) =>
    apis.run(person, "function.approval.list", {}, { surface: CHAT });

  it("is kept for the person, code and limit they saw, until they take it back", async () => {
    const { code } = await apis.shown();
    expect(said(await apply("omar", { code, limit: 5 }, { lastingYes: true }))).toBe("It ran.");
    expect(await list("omar")).toMatchObject({
      result: { approvals: [{ function: NAME, code, limit: 5, dataWithinHours: 48 }] },
    });
    expect(await list("maya")).toMatchObject({ result: { approvals: [] } });
    const revoke = async (person: string) =>
      said(await apis.run(person, "function.approval.revoke", { name: NAME }, { surface: CHAT }));
    expect(await revoke("maya")).toStartWith("not_found");
    expect(await revoke("omar")).toBe("It ran.");
    expect(await list("omar")).toMatchObject({ result: { approvals: [] } });
  });
});

describe("the question before it", () => {
  const ask = async (name: string, input: object, alone = true) =>
    changesShown(runCommand, apis.as("omar", { surface: CHAT }), { name, input, alone });

  it("shows the changes a run would make now, and the tools", async () => {
    const { code } = await apis.shown();
    const input = { name: NAME, code };
    expect(await ask("function.apply", input)).toMatchObject({
      summary: [1, 2, 3].map((id) => `ads PATCH /ads/${String(id)} {"status":"PAUSED"}`).join("\n"),
      changes: { tools: ["Ads"] },
    });
    expect(await ask("function.apply", input, false)).toMatchObject({
      refusal: containing("by itself"),
    });
    expect(await ask("function.apply", { ...input, limit: 2 })).toMatchObject({
      refusal: containing("ask for 3 changes now, and its limit is 2"),
    });
    expect(await ask("function.apply", { ...input, code: "old" })).toMatchObject({
      refusal: containing("was changed since"),
    });
    playOrder();
    expect(await ask("function.apply", input)).toMatchObject({
      summary: 'ads POST /orders {"customer":7}',
      changes: { waits: true },
    });
    apis.world.play = undefined;
    apis.world.requests = [];
    expect(await ask("function.apply", input)).toMatchObject({
      refusal: containing("would change nothing now"),
    });
    expect(await ask("pin.add", { app: "sales" })).toBeUndefined();
    expect(apis.sent()).toEqual([]);
  });

  it("says what a routine would change if it ran now", async () => {
    const { code } = await apis.shown();
    const task = (more: object = {}) => ({
      name: "Pause",
      task: { name: "command:function.apply", input: { name: NAME, code, ...more } },
    });
    expect(await ask("routine.create", task())).toMatchObject({
      summary: containing("If it ran now, it would make these 3 changes:\n- ads"),
    });
    expect(await ask("routine.create", task({ limit: 1 }))).toMatchObject({
      summary: containing("its limit is 1, so it would stop partway"),
    });
  });
});

describe("a change that ends the run, whatever the function does about it", () => {
  /** Tries all three ads and swallows every error. */
  const stubborn = () => {
    apis.world.play = async (ask) => {
      for (const id of [1, 2, 3]) {
        await ask(pauseAd(id)).catch(() => undefined);
      }
    };
  };

  it("is one the tool answered by asking to slow down", async () => {
    apis.world.reply = ({ url }) => new Response("", { status: url.endsWith("/2") ? 429 : 200 });
    stubborn();
    const words = said(await applyNow());
    expect(words).toStartWith("partway: workspace.pause stopped partway");
    expect(words).toContain("ads asked Dipper to slow down (429)");
    expect(words).toContain("The other tool refused 1 change:\n- ads PATCH /ads/2");
    expect(apis.sent()).toHaveLength(2);
  });

  it("isn't a last one the tool asked to slow down after, nor a plain refusal", async () => {
    apis.world.reply = ({ url }) => new Response("", { status: url.endsWith("/3") ? 429 : 200 });
    expect(await applyNow()).toMatchObject({
      result: { changes: [{ state: "done" }, { state: "done" }, { state: "failed", status: 429 }] },
    });
    apis.world.reply = () => new Response("bad key", { status: 401 });
    expect(said(await applyNow())).toStartWith("upstream: The other tool refused every change");
    expect(apis.sent()).toHaveLength(6);
  });
});

describe("who may use a connection that makes changes", () => {
  it("never switches between reading and changes, and keeps whom it was shared with", async () => {
    await apis.run("maya", "connection.share", {
      kind: "api",
      connection: "ads",
      people: [],
      groups: ["marketing"],
    });
    const again = { ...ADS, replace: true };
    expect(said(await apis.run("omar", "connection.save", { ...again, changes: false }))).toContain(
      "never switches",
    );
    expect(said(await apis.run("omar", "connection.save", again))).toBe("It ran.");
    expect((await apis.connections().get("ads"))?.users).toEqual({
      people: [],
      groups: ["marketing"],
    });
    const mail = { ...ADS, connection: "mail", changes: undefined };
    await apis.run("omar", "connection.save", mail);
    expect(
      said(await apis.run("omar", "connection.save", { ...mail, changes: true, replace: true })),
    ).toContain("never switches");
  });

  it("doesn't take a change made by hand", async () => {
    expect(said(await apis.run("omar", "connection.request", pauseAd(1)))).toContain(
      "only a function does",
    );
    expect(apis.sent()).toEqual([]);
  });
});
