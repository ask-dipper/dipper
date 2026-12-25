// function.apply (concept/connections.md#making-changes): nothing is sent while a function runs,
// then each change goes once, only as it was seen, within the limit, and by who may.
import { beforeEach, describe, expect, it } from "bun:test";
import type { Context } from "../command.ts";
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

/** Runs it and allows exactly what it showed. */
async function applyShown(more: object = {}) {
  const { code, seen } = await apis.shown();
  return apply("omar", { code, seen, ...more });
}

const recorded = async () => {
  const kept = await apis.outsideChanges.list({ limit: 50 });
  return kept.toReversed().map(({ request, state, status }) => [request, state, status]);
};

describe("a function that makes changes", () => {
  it("only lists them when it runs, and has no answer to wait for", async () => {
    expect((await apis.shown()).requests).toEqual([
      'ads PATCH /ads/1 {"status":"PAUSED"}',
      'ads PATCH /ads/2 {"status":"PAUSED"}',
      'ads PATCH /ads/3 {"status":"PAUSED"}',
    ]);
    expect(apis.world.told).toContain('"held":true');
    expect(apis.sent()).toEqual([]);
    expect(await recorded()).toEqual([]);
  });

  it("makes each one once, in order, and records what the tool said", async () => {
    apis.world.reply = ({ url }) =>
      url.endsWith("/2") ? new Response("no such ad", { status: 404 }) : Response.json({});
    expect(await applyShown()).toMatchObject({
      result: {
        function: NAME,
        changes: [{ state: "made" }, { state: "refused", answer: "no such ad" }, { state: "made" }],
        unsent: 0,
      },
    });
    expect(apis.sent()).toEqual(
      [1, 2, 3].map((id) => `PATCH https://api.ads.example/v1/ads/${String(id)}`),
    );
    expect(await apis.world.asked[0]?.json()).toEqual({ status: "PAUSED" });
    expect(await apis.run("omar", "connection.changes", { connection: "ads" })).toMatchObject({
      result: {
        changes: [
          { state: "made", person: "omar@acme.com", function: NAME },
          { state: "refused", status: 404, answer: "no such ad" },
          { state: "made", request: 'ads PATCH /ads/1 {"status":"PAUSED"}' },
        ],
      },
    });
  });

  it("sends nothing over its limit", async () => {
    expect(said(await applyShown({ limit: 2 }))).toContain(
      "Nothing was sent. workspace.pause asked for 3 changes, and its limit is 2",
    );
    expect(apis.sent()).toEqual([]);
  });

  it("sends nothing when the list or the code isn't what was seen", async () => {
    const { code, seen } = await apis.shown();
    apis.world.requests = [pauseAd(9)];
    const other = said(await apply("omar", { code, seen }));
    expect(other).toStartWith("conflict");
    expect(other).toContain("/ads/9");
    await apis.publish("pause", `${PAUSE}    # And more.\n`);
    expect(said(await apply("omar", { code }, { surface: SCHEDULE }))).toStartWith("forbidden");
    expect(apis.sent()).toEqual([]);
  });

  it("needs the list someone saw, except in a routine", async () => {
    const { code } = await apis.shown();
    expect(said(await apply("omar", { code }))).toContain("Run workspace.pause with function.run");
    expect(said(await apply("omar", { code }, { surface: SCHEDULE }))).toBe("It ran.");
    expect(apis.sent()).toHaveLength(3);
  });

  it("never sends what Dipper blanked out", async () => {
    apis.world.requests = [{ ...pauseAd(1), json: { to: "[email]" } }];
    expect(said(await applyShown())).toContain("customers' contact details");
    expect(apis.sent()).toEqual([]);
  });

  it("isn't for a function that changes nothing anywhere", async () => {
    await apis.publish("quiet", PAUSE.replace('dipper.http("ads")', 'dipper.http("none")'));
    apis.world.requests = [];
    expect(said(await apply("omar", { name: "workspace.quiet", code: "x", seen: "y" }))).toContain(
      "run it with function.run",
    );
  });
});

describe("the question before it", () => {
  const ask = async (name: string, input: object, alone = true) =>
    changesShown(runCommand, apis.as("omar", { surface: CHAT }), { name, input, alone });

  it("shows each change, and none for a list that is no longer so", async () => {
    const { code, seen } = await apis.shown();
    const input = { name: NAME, code, seen };
    expect(await ask("function.apply", input)).toEqual({
      summary: [1, 2, 3].map((id) => `ads PATCH /ads/${String(id)} {"status":"PAUSED"}`).join("\n"),
    });
    expect(await ask("function.apply", input, false)).toMatchObject({
      refusal: containing("by itself"),
    });
    apis.world.requests = [];
    expect(await ask("function.apply", input)).toMatchObject({
      refusal: containing("would change nothing now"),
    });
    expect(await ask("pin.add", { app: "sales" })).toBeUndefined();
    expect(apis.sent()).toEqual([]);
  });

  it("says what a routine would change if it ran now", async () => {
    const { code } = await apis.shown();
    const task = { name: "command:function.apply", input: { name: NAME, code } };
    expect(await ask("routine.create", { name: "Pause", task })).toMatchObject({
      summary: containing("If it ran now, it would make these 3 changes:\n- ads"),
    });
  });
});

describe("a change the tool never answers", () => {
  it("is marked unsure, and nothing after it is sent", async () => {
    apis.world.reply = ({ url }) => {
      if (url.endsWith("/2")) {
        throw new Error("socket hang up");
      }
      return Response.json({});
    };
    const words = said(await applyShown());
    expect(words).toStartWith("unsure: Dipper sent this and can't tell whether it happened");
    expect(words).toContain("1 change went through before it, and 1 change after it wasn't sent");
    expect(apis.sent()).toHaveLength(2);
    expect((await recorded()).map(([, state]) => state)).toEqual(["made", "unsure"]);
  });

  it("is told from one the tool asked to slow down, and from a list it refused whole", async () => {
    apis.world.reply = ({ url }) => new Response("", { status: url.endsWith("/2") ? 429 : 200 });
    expect(await applyShown()).toMatchObject({ result: { unsent: 1 } });
    apis.world.reply = () => new Response("bad key", { status: 401 });
    expect(said(await applyShown())).toStartWith("upstream: The other tool refused every change");
  });
});

describe("who may use a connection that makes changes", () => {
  it("is developers and admins, then whom an admin names, checked at each run", async () => {
    const { code, seen } = await apis.shown();
    const refused = said(await apis.run("ana", "function.run", { name: NAME }, { surface: CHAT }));
    expect(refused).toStartWith("forbidden");
    expect(refused).toContain("only developers, admins and the people an admin named");
    const share = async (person: string, people: string[], groups: string[] = []) =>
      said(await apis.run(person, "connection.share", { connection: "ads", people, groups }));
    expect(await share("omar", ["ana@acme.com"])).toStartWith("forbidden");
    expect(await share("maya", ["nobody@acme.com"])).toStartWith("invalid_input");
    expect(await share("maya", ["ana@acme.com"])).toBe("It ran.");
    expect(said(await apply("ana", { code, seen }))).toBe("It ran.");
    expect(await share("maya", [], ["finance"])).toBe("It ran.");
    expect(said(await apply("ana", { code, seen }))).toStartWith("forbidden");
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
