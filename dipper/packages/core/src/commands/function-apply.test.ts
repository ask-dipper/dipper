// function.apply (concept/connections.md#making-changes): a dry run sends nothing, and a live one
// makes each change once as the function asks for it, within its limit, and by who may.
import { beforeEach, describe, expect, it } from "bun:test";
import type { Context } from "../command.ts";
import { codeName } from "../functions/code.ts";
import { fieldsOf, parsedJson } from "../json.ts";
import { runCommand } from "../registry.ts";
import { changesShown } from "./approvals.ts";
import {
  containing,
  ADS,
  adsApis,
  CHAT,
  PAUSE,
  pauseAd,
  said,
  SCHEDULE,
} from "../test/outside-apis.ts";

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

const recorded = async () => {
  const kept = await apis.audit.changes({ limit: 50 });
  return kept.toReversed().map(({ request, state, status }) => [request, state, status]);
};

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

describe("a dry run", () => {
  it("lists every change and sends none", async () => {
    expect(await apis.shown()).toMatchObject({
      tools: ["Ads"],
      requests: [
        'ads PATCH /ads/1 {"status":"PAUSED"}',
        'ads PATCH /ads/2 {"status":"PAUSED"}',
        'ads PATCH /ads/3 {"status":"PAUSED"}',
      ],
    });
    expect((await apis.shown()).waits).toBeUndefined();
    expect(apis.world.told).toContain('"held":true');
    expect(apis.sent()).toEqual([]);
    expect(await recorded()).toEqual([]);
  });

  it("stops without an error where the function needs a reply, and says so", async () => {
    playOrder();
    expect(await apis.shown()).toMatchObject({
      requests: ['ads POST /orders {"customer":7}'],
      waits: true,
    });
    expect(apis.sent()).toEqual([]);
  });
});

describe("a function that makes changes", () => {
  it("uses one change's reply in the next: an order, then its lines", async () => {
    playOrder();
    expect(await applyNow()).toMatchObject({
      result: { changes: [{ state: "done" }, { state: "done" }, { state: "done" }] },
    });
    expect(paths()).toEqual([
      "POST /orders",
      "POST /orders/9007199254740993/lines",
      "POST /orders/9007199254740993/lines",
    ]);
    expect(await apis.world.asked[2]?.json()).toEqual({ sku: "red-mug" });
  });

  it("goes another way when a reply says no", async () => {
    playOrder();
    apis.world.reply = ({ url }) =>
      url.endsWith("/orders")
        ? new Response("no such customer", { status: 422 })
        : Response.json({});
    expect(await applyNow()).toMatchObject({
      result: {
        changes: [{ state: "failed", status: 422, answer: "no such customer" }, { state: "done" }],
      },
    });
    expect(paths()).toEqual(["POST /orders", "POST /problems"]);
  });

  it("makes each one once, in order, and records what the tool said", async () => {
    apis.world.reply = ({ url }) =>
      url.endsWith("/2") ? new Response("no such ad", { status: 404 }) : Response.json({});
    expect(await applyNow()).toMatchObject({
      result: {
        function: NAME,
        changes: [{ state: "done" }, { state: "failed", answer: "no such ad" }, { state: "done" }],
      },
    });
    expect(paths()).toEqual(["PATCH /ads/1", "PATCH /ads/2", "PATCH /ads/3"]);
    expect(await apis.world.asked[0]?.json()).toEqual({ status: "PAUSED" });
    expect(await apis.run("omar", "connection.changes", { connection: "ads" })).toMatchObject({
      result: {
        changes: [
          { state: "done", person: "omar@acme.com", function: NAME },
          { state: "failed", status: 404, answer: "no such ad" },
          { state: "done", request: 'ads PATCH /ads/1 {"status":"PAUSED"}' },
        ],
      },
    });
  });

  it("writes each one down before it sends it", async () => {
    const states: unknown[] = [];
    apis.world.play = async (ask) => {
      await ask(pauseAd(1));
      states.push(await recorded());
      await ask(pauseAd(2));
    };
    const { change } = apis.connections();
    const connections = {
      ...apis.connections(),
      change: async (...sent: Parameters<typeof change>) => {
        states.push(await recorded());
        return change(...sent);
      },
    };
    const { code } = await apis.shown();
    states.length = 0;
    expect(said(await apply("omar", { code }, { connections }))).toBe("It ran.");
    const [one, two] = [1, 2].map((id) => `ads PATCH /ads/${String(id)} {"status":"PAUSED"}`);
    expect(states).toEqual([
      [[one, "unknown", null]],
      [[one, "done", 200]],
      [
        [one, "done", 200],
        [two, "unknown", null],
      ],
    ]);
  });

  it("stops at its limit, and says what it had changed", async () => {
    const words = said(await applyNow({ limit: 2 }));
    expect(words).toStartWith(
      "partway: workspace.pause stopped partway.\n\n2 changes already went",
    );
    expect(words).toContain('- ads PATCH /ads/2 {"status":"PAUSED"} (200) {"data":[]}');
    expect(words).toContain("reached its limit of 2 changes, so Dipper sent nothing more");
    expect(words).toContain("look in the other tool first");
    expect(apis.sent()).toHaveLength(2);
  });

  it("says what it had changed when the function fails partway", async () => {
    const { code } = await apis.shown();
    apis.world.play = async (ask) => {
      await ask(pauseAd(1));
      throw new Error("KeyError: 'id'");
    };
    const words = said(await apply("omar", { code }));
    expect(words).toContain("1 change already went through, and Dipper doesn't undo it:\n- ads");
    expect(words).toContain("KeyError: 'id'");
    expect(apis.sent()).toHaveLength(1);
  });

  it("sends nothing once the code isn't what was seen", async () => {
    const { code } = await apis.shown();
    await apis.publish("pause", `${PAUSE}    # And more.\n`);
    expect(said(await apply("omar", { code }))).toStartWith("forbidden");
    expect(said(await apply("omar", { code }, { surface: SCHEDULE }))).toStartWith("forbidden");
    expect(apis.sent()).toEqual([]);
  });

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

  it("isn't kept for one run, nor for code that has changed", async () => {
    expect(said(await applyNow())).toBe("It ran.");
    expect(said(await apply("omar", { code: "0ther" }, { lastingYes: true }))).toStartWith(
      "forbidden",
    );
    expect(await list("omar")).toMatchObject({ result: { approvals: [] } });
  });

  it("for new code lets a routine set up for the old code go on, within its limit", async () => {
    const { code } = await apis.shown();
    await apis.publish("pause", `${PAUSE}    # And more.\n`);
    const routine = async (person: string, limit?: number) =>
      said(
        await apply(
          person,
          { code, ...(limit === undefined ? {} : { limit }) },
          { surface: SCHEDULE },
        ),
      );
    expect(await routine("omar")).toStartWith("forbidden");
    expect(said(await applyNow({}, { lastingYes: true }))).toBe("It ran.");
    expect(await routine("omar")).toBe("It ran.");
    expect(await routine("omar", 30)).toStartWith("forbidden");
    expect(await routine("maya")).toStartWith("forbidden");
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

  it.each([
    ["never answered", null, null],
    ["answered with a server's error", 502, 502],
  ])("is one %s", async (_what, answered, status) => {
    apis.world.reply = ({ url }) => {
      const now = url.endsWith("/2") ? answered : 200;
      if (now === null) {
        throw new Error("socket hang up");
      }
      return new Response("", { status: now });
    };
    stubborn();
    const words = said(await applyNow());
    expect(words).toStartWith("unsure: Dipper sent this and can't tell whether it happened");
    expect(words).toContain("1 change already went through, and Dipper doesn't undo it:\n- ads");
    expect(apis.sent()).toHaveLength(2);
    expect((await recorded()).map(([, state, code]) => [state, code])).toEqual([
      ["done", 200],
      ["unknown", status],
    ]);
  });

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
  it("is developers and admins, then whom an admin names, checked at each run", async () => {
    const { code } = await apis.shown();
    const refused = said(await apis.run("ana", "function.run", { name: NAME }, { surface: CHAT }));
    expect(refused).toStartWith("forbidden");
    expect(refused).toContain("only developers, admins and the people an admin named");
    const share = async (person: string, people: string[], groups: string[] = []) =>
      said(await apis.run(person, "connection.share", { connection: "ads", people, groups }));
    expect(await share("omar", ["ana@acme.com"])).toStartWith("forbidden");
    expect(await share("maya", ["nobody@acme.com"])).toStartWith("invalid_input");
    expect(await share("maya", ["ana@acme.com"])).toBe("It ran.");
    expect(said(await apply("ana", { code }))).toBe("It ran.");
    expect(await share("maya", [], ["finance"])).toBe("It ran.");
    expect(said(await apply("ana", { code }))).toStartWith("forbidden");
    expect(apis.sent()).toHaveLength(3);
  });

  it("never switches between reading and changes, and keeps whom it was shared with", async () => {
    await apis.run("maya", "connection.share", {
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
