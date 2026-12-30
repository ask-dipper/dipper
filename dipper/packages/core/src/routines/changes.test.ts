// A routine without AI that changes something in another tool (concept/routines.md
// #a-routine-without-ai): its owner allows a function's code, its inputs and a limit once, and each
// run makes that run's own changes or none.
import { beforeEach, describe, expect, it } from "bun:test";
import type { Context } from "../command.ts";
import { memoryStores } from "../stores.ts";
import { containing, adsApis, CHAT, PAUSE, pauseAd, said, SCHEDULE } from "../test/outside-apis.ts";
import { answer } from "../test/result.ts";
import { dueRoutines } from "../test/routines.ts";
import { RoutineView } from "./schema.ts";

const DAY = 24 * 3_600_000;

let apis: Awaited<ReturnType<typeof adsApis>>;
let stores: ReturnType<typeof memoryStores>;
let at: number;

beforeEach(async () => {
  apis = await adsApis();
  stores = memoryStores((error) => {
    throw error;
  });
  at = new Date("2026-11-18T13:30:00.000Z").getTime();
});

const more = (surface: Context["surface"] = CHAT): Partial<Context> => ({
  ...{ ...stores, now: () => new Date(at), surface },
});

const create = async (input: object, person = "omar") => {
  const { code } = await apis.shown();
  const task = {
    name: "command:function.apply",
    input: { name: "workspace.pause", code, ...input },
  };
  const routine = { name: "Pause ads", schedule: "0 9 * * *", task };
  return apis.run(person, "routine.create", routine, more());
};

/** Runs what is due a day later, and gives the routine and what its owner was told. */
async function nextDay(id: string) {
  at += DAY;
  await dueRoutines(apis.as("omar", more()), undefined, async (who) =>
    Promise.resolve(apis.as(who.replace("@acme.com", ""), more(SCHEDULE))),
  );
  const inbox = await stores.inbox.get("omar@acme.com", `routine-${id}`);
  return {
    state: (await stores.routines.get(id))?.state,
    told: inbox?.messages.at(-1)?.text ?? "",
  };
}

const created = async (input: object = {}) => answer(RoutineView, await create(input)).id;

describe("a routine that makes a function's changes", () => {
  it("makes what each run asks for, and says what it made", async () => {
    const id = await created();
    expect(apis.sent()).toEqual([]);
    expect(await nextDay(id)).toMatchObject({
      state: "active",
      told: containing('Made 3 changes:\n- ads PATCH /ads/1 {"status":"PAUSED"}'),
    });
    apis.world.requests = [pauseAd(7)];
    expect((await nextDay(id)).told).toContain("/ads/7");
    expect(apis.sent()).toHaveLength(4);
  });

  it("stops at its limit, says what it changed, and pauses before it would do so again", async () => {
    const id = await created({ limit: 2 });
    const { state, told } = await nextDay(id);
    expect(told).toContain("2 changes already went through");
    expect(told).toContain("reached its limit of 2 changes");
    expect(state).toBe("paused");
    await nextDay(id);
    expect(apis.sent()).toHaveLength(2);
  });

  it("uses one change's reply in the next", async () => {
    apis.world.play = async (ask) => {
      const { text } = await ask(pauseAd(1));
      await ask({ ...pauseAd(2), json: { after: text } });
    };
    const id = await created();
    expect((await nextDay(id)).told).toContain("Made 2 changes");
    expect(await apis.world.asked[1]?.json()).toEqual({ after: '{"data":[]}' });
  });

  it("pauses once the function changes, until its owner lets the new code run", async () => {
    const id = await created();
    await apis.publish("pause", `${PAUSE}    # And more.\n`);
    const { state, told } = await nextDay(id);
    expect(state).toBe("paused");
    expect(told).toContain("was changed since someone allowed this");
    expect(apis.sent()).toEqual([]);
    const { code } = await apis.shown();
    await stores.functionApprovals.set("omar@acme.com", {
      ...{ function: "workspace.pause", code, limit: 25, dataWithinHours: 48 },
      at: new Date(at).toISOString(),
    });
    await apis.run("omar", "routine.resume", { id }, more());
    expect((await nextDay(id)).told).toContain("Made 3 changes");
  });

  it("pauses after a change the tool never answered, and never sends it again", async () => {
    const id = await created();
    apis.world.reply = () => {
      throw new Error("socket hang up");
    };
    const { state, told } = await nextDay(id);
    expect(state).toBe("paused");
    expect(told).toContain(
      "can't tell whether it happened, so it sent nothing more: ads PATCH /ads/1",
    );
    await nextDay(id);
    expect(apis.sent()).toHaveLength(1);
  });

  it("pauses when its owner may no longer use the connection", async () => {
    const share = async (people: string[]) =>
      apis.run("maya", "connection.share", { connection: "ads", people, groups: [] });
    await share(["ana@acme.com"]);
    const { id } = answer(RoutineView, await create({}, "ana"));
    await share([]);
    expect((await nextDay(id)).state).toBe("paused");
    expect(apis.sent()).toEqual([]);
  });

  it("is set up only by who may use the connection, for the code they saw", async () => {
    expect(said(await create({}, "ana"))).toStartWith("forbidden");
    expect(said(await create({ code: "another" }))).toContain("was changed since");
  });
});
