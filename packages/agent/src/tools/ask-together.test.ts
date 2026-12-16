// One request that means several like changes asks the person once (concept/commands.md, "The
// in-app agent asks before a write"): ask_together lists them on one card, and Dipper runs each
// after one Allow. What deletes warehouse data or changes who gets in keeps its own card.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Context } from "@dipper/core";
import type { JsonObject } from "@earendil-works/pi-ai";
import type { Message } from "@earendil-works/pi-ai";
import { expect, it, vi } from "bun:test";
import { eventually } from "../../../../scripts/test/eventually.ts";
import { answerAfter, calls, questionsIn, runs, toolTexts } from "../test/fixtures.ts";
import { connectedChat, openChat, sharedRepoAndCube } from "../test/fixture-hooks.ts";

const testStack = sharedRepoAndCube();

const DEV = "dev@acme.com";
const ALLOW = [{ question: 0, picked: ["Allow"] }];
const REFUSE = [{ question: 0, picked: ["Don't allow"] }];

/** Acme's sources that load once a day. */
const DAILY = ["shopify_costs", "shopify_landing_pages", "shopify_customers", "shopify_discounts"];

type Loads = NonNullable<Context["loads"]>;
type Listed = Awaited<ReturnType<Loads["list"]>>;

/** The time each daily source's schedule has in client.yaml, if it has one. */
async function timesIn(repoDir: string): Promise<(string | undefined)[]> {
  const text = await readFile(join(repoDir, "client.yaml"), "utf8");
  return DAILY.map((source) => {
    const [, after = ""] = text.split(`\n  ${source}:`);
    const [block = ""] = after.split(/\n {2}\w+:/);
    return /\bat: "?(\d\d:\d\d)/.exec(block)?.[1];
  });
}

/** Loads in place of Dagster's: each daily source's schedule, at the time client.yaml gives it. */
function dailyLoads(repo: () => string): Loads {
  const list = async (): Promise<Listed> => {
    const times = await timesIn(repo());
    return DAILY.map((source, index) => {
      const [hour = "6", minute = "0"] = (times[index] ?? "06:00")
        .split(":")
        .map(Number)
        .map(String);
      return {
        name: `${source}_dlt_load`,
        title: source,
        location: "ingestion",
        settings: [],
        schedules: [
          {
            name: `${source}_refresh_schedule`,
            title: "Keep up to date",
            when: "Daily",
            cron: `${minute} ${hour} * * *`,
            on: true,
            cadence: {
              setting: `sources.${source}.schedule.refresh`,
              allowed: ["hourly", "daily", "weekly"],
              timeSetting: `sources.${source}.schedule.at`,
            },
          },
        ],
      };
    });
  };
  return {
    list,
    locations: vi.fn<Loads["locations"]>().mockResolvedValue(["ingestion"]),
    start: vi.fn<Loads["start"]>(),
    switchSchedule: vi.fn<Loads["switchSchedule"]>(),
    reload: vi.fn<Loads["reload"]>().mockResolvedValue({ ok: true }),
  };
}

const atMidnight = (source: string) => ({
  command: "load.time.set",
  input: { load: `${source}_dlt_load`, schedule: `${source}_refresh_schedule`, at: "00:00" },
});

const describing = (name: string, id: string) => runs("command.describe", { name }, id);

/** A developer's chat in which the agent asks once to move the four daily loads to midnight. */
async function fourSchedules() {
  const seen: Message[][] = [];
  const at: { repoDir?: string } = {};
  const loads = dailyLoads(() => at.repoDir ?? "");
  const chat = await openChat(
    testStack.cube,
    DEV,
    [
      describing("load.time.set", "rules"),
      calls("ask_together", { calls: DAILY.map(atMidnight) }, "four"),
      answerAfter(seen, "Asked."),
      answerAfter(seen),
    ],
    { loads },
  );
  at.repoDir = chat.repoDir;
  await chat.agent.send(DEV, chat.id, { text: "Set the daily loads to midnight." });
  await chat.agent.idle(DEV, chat.id);
  await eventually(() => {
    expect(questionsIn(chat.events)).toHaveLength(1);
  });
  return { ...chat, seen };
}

it("asks once about four schedule times and makes each after one Allow", async () => {
  const t = await fourSchedules();
  const [asked] = questionsIn(t.events);
  const [question] = asked?.questions ?? [];
  expect(asked?.id).toBe("write-four");
  expect(question?.question).toBe("Make these 4 changes?");
  for (const source of DAILY) {
    expect(question?.options[0]?.description).toContain(`${source}_dlt_load`);
  }
  expect(await timesIn(t.repoDir)).toEqual([undefined, undefined, undefined, undefined]);
  await t.agent.answer(DEV, t.id, "write-four", ALLOW);
  await t.agent.idle(DEV, t.id);
  expect(await timesIn(t.repoDir)).toEqual(["00:00", "00:00", "00:00", "00:00"]);
  const result = JSON.stringify((t.seen.at(-1) ?? []).findLast(({ role }) => role === "user"));
  expect(result).toContain("4. load.time.set with");
  expect(result).not.toContain("it failed");
  expect(questionsIn(t.events)).toHaveLength(1);
});

it("makes none of them when the person doesn't allow it", async () => {
  const t = await fourSchedules();
  await t.agent.answer(DEV, t.id, "write-four", REFUSE);
  await t.agent.idle(DEV, t.id);
  expect(await timesIn(t.repoDir)).toEqual([undefined, undefined, undefined, undefined]);
});

const discard = (app: string) => ({ command: "app.discard", input: { app, version: 0 } });
const pin = (app: string) => ({ command: "pin.add", input: { app } });

it("asks once about a mix of changes, in the order given", async () => {
  const seen: Message[][] = [];
  const mixed = [discard("weekly-sales"), discard("margins"), pin("products"), pin("margins")];
  const t = await openChat(testStack.cube, DEV, [
    describing("app.discard", "rules"),
    calls("ask_together", { calls: mixed }, "mixed"),
    answerAfter(seen, "Asked."),
    answerAfter(seen),
  ]);
  await t.agent.send(DEV, t.id, { text: "Tidy these up." });
  await t.agent.idle(DEV, t.id);
  await eventually(() => {
    expect(questionsIn(t.events)).toHaveLength(1);
  });
  expect(questionsIn(t.events)[0]?.questions[0]?.question).toBe("Make these 4 changes?");
  await t.agent.answer(DEV, t.id, "write-mixed", ALLOW);
  await t.agent.idle(DEV, t.id);
  const result = JSON.stringify((seen.at(-1) ?? []).findLast(({ role }) => role === "user"));
  const order = ["1. app.discard", "2. app.discard", "3. pin.add", "4. pin.add"];
  expect(order.map((each) => result.indexOf(each))).toEqual(
    order.map((each) => result.indexOf(each)).toSorted((a, b) => a - b),
  );
  expect(order.every((each) => result.includes(each))).toBe(true);
});

/**
 * What the agent is told when it asks about these calls together, having read their sets' rules:
 * the first try brings any rules still owed, and the second reaches the tool.
 */
async function refused(together: JsonObject[]) {
  const seen: Message[][] = [];
  const t = await openChat(
    testStack.cube,
    DEV,
    [
      calls("ask_together", { calls: together }, "rules"),
      calls("ask_together", { calls: together }, "no"),
      answerAfter(seen),
    ],
    { repoDir: testStack.repoDir },
  );
  await t.agent.send(DEV, t.id, { text: "Go ahead." });
  await t.agent.idle(DEV, t.id);
  expect(t.events).toContainEqual<unknown>(
    expect.objectContaining({ type: "tool_end", callId: "no", ok: false }),
  );
  expect(questionsIn(t.events)).toHaveLength(0);
  return toolTexts(seen.at(-1) ?? []).at(-1) ?? "";
}

const pinned = pin("products");

it("refuses a change that deletes warehouse data, naming it", async () => {
  const text = await refused([pinned, { command: "dbt.remove", input: { model: "orders_daily" } }]);
  expect(text).toContain("dbt.remove");
  expect(text).toContain("on its own");
});

it("refuses a change to who gets in, naming it", async () => {
  const edit = {
    command: "access.edit",
    input: { ops: [{ op: "person.add", email: "zoe@acme.com", role: "viewer" }] },
  };
  expect(await refused([pinned, edit])).toMatch(/access\.edit deletes data, changes who gets in/);
});

it("sends a draft's publish to publish_cube_drafts", async () => {
  const publish = {
    command: "draft.publish",
    input: { kind: "metric", name: "orders.big_orders", version: 1 },
  };
  expect(await refused([pinned, publish])).toContain("publish_cube_drafts");
});

it("refuses a discard that doesn't name the draft's version", async () => {
  const unread = { command: "app.discard", input: { app: "margins" } };
  const said = await refused([discard("weekly-sales"), unread]);
  expect(said).toContain("needs the draft's version");
  expect(said).toContain("app.draft.get");
});

it("refuses a read, which needs no question", async () => {
  expect(await refused([pinned, { command: "app.list", input: {} }])).toContain("app.list");
});

it("refuses an input the command doesn't take", async () => {
  expect(await refused([pinned, { command: "pin.add", input: { nope: 1 } }])).toContain("pin.add");
});

it("refuses the same call listed twice", async () => {
  expect(await refused([pinned, pinned])).toContain("only once");
});

it("refuses fewer than 2 calls and more than 50", async () => {
  expect(await refused([pinned])).not.toContain("Dipper asked");
  const many = Array.from({ length: 51 }, (_each, index) => pin(`app-${String(index)}`));
  expect(await refused(many)).not.toContain("Dipper asked");
});

it("refuses a publish that can change who sees an event", async () => {
  const event = {
    command: "event.publish",
    input: {
      id: "spring-sale",
      type: "launch",
      title: "Spring sale",
      dates: { start: "2026-03-05", end: "2026-03-07" },
    },
  };
  expect(await refused([pinned, event])).toContain("event.publish can change who sees it");
});

it("refuses a skill's publish and an app's visibility, which can change who sees them", async () => {
  const skill = {
    command: "skill.publish",
    input: { skill: "pricing", text: "---\nname: pricing\ndescription: Price a quote.\n---\n" },
  };
  expect(await refused([pinned, skill])).toContain("skill.publish can change who sees it");
  const shared = { command: "app.set", input: { app: "weekly-sales", visibility: "workspace" } };
  expect(await refused([pinned, shared])).toContain("app.set can change who sees it");
});

const history = (command: string, load: string, more: JsonObject = {}) => ({
  command: `load.history.${command}`,
  input: { load, from: "2024-01-01", ...more },
});

it("refuses to move a load's history start back and load those days under one yes", async () => {
  const text = await refused([
    history("extend", "shopify_costs_dlt_load"),
    history("start", "shopify_costs_dlt_load"),
  ]);
  expect(text).toContain("need separate answers");
});

it("says on each line what its own question would, and once what every line shares", async () => {
  const t = await openChat(
    testStack.cube,
    DEV,
    [
      describing("load.history.start", "rules"),
      calls(
        "ask_together",
        {
          calls: [
            history("start", "shopify_costs_dlt_load", { reload: true }),
            history("start", "shopify_customers_dlt_load"),
          ],
        },
        "loads",
      ),
    ],
    connectedChat(testStack),
  );
  await t.agent.send(DEV, t.id, { text: "Load both." });
  await t.agent.idle(DEV, t.id);
  await eventually(() => {
    expect(questionsIn(t.events)).toHaveLength(1);
  });
  const allowing = questionsIn(t.events)[0]?.questions[0]?.options[0]?.description ?? "";
  expect(allowing).toContain(
    "- Load the history of shopify_costs_dlt_load from 2024-01-01 on. Days already loaded are loaded again.\n",
  );
  expect(allowing).toContain(
    "- Load the history of shopify_customers_dlt_load from 2024-01-01 on. Days already loaded are left out.\n",
  );
  expect(allowing.match(/Stopping it keeps the days loaded so far\./g)).toHaveLength(1);
});

it("refuses a set whose rules the agent hasn't read, as Dipper's own words, then asks", async () => {
  const seen: Message[][] = [];
  const both = { calls: [discard("weekly-sales"), discard("margins")] };
  const t = await openChat(testStack.cube, DEV, [
    calls("ask_together", both, "first"),
    answerAfter(seen, "Reading the rules."),
    calls("ask_together", both, "again"),
  ]);
  await t.agent.send(DEV, t.id, { text: "Discard both." });
  await t.agent.idle(DEV, t.id);
  await t.agent.send(DEV, t.id, { text: "Go on." });
  await t.agent.idle(DEV, t.id);
  const [first = ""] = toolTexts(seen.at(-1) ?? []);
  expect(first).toContain('<set-rules set="apps">');
  // A block inside a tool result is data, which the agent's rules tell it not to follow.
  expect(first).not.toContain("<tool-result");
  await eventually(() => {
    expect(questionsIn(t.events)).toHaveLength(1);
  });
  expect(questionsIn(t.events)[0]?.id).toBe("write-again");
});
