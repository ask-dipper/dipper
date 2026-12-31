import { expect, it } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Decider } from "@dipper/core";
import { loadTimeline, prepareTimeline, TIMELINES, type Calls } from "./timeline.ts";
import {
  currentAction,
  hashOf,
  NOTHING_FOUND,
  replay,
  type StepReport,
} from "./timeline-replay.ts";

const SALE = `
timezone: America/New_York
steps:
  - id: plan-sale
    at: 2027-03-01T15:00:00Z
    as: maya@acme.com
    do:
      - command: event.publish
        save: sale
        input: { id: sale, type: promotion, title: Spring sale, dates: { start: 2027-03-08 } }
      - command: event.publish
        save: secret
        input:
          id: secret
          type: other
          title: Margin talk
          dates: { start: 2027-03-08 }
          access: { groups: [finance] }
  - id: move-sale
    at: 2027-03-02T15:00:00Z
    as: maya@acme.com
    do:
      - command: event.publish
        save: sale
        input:
          id: sale
          type: promotion
          title: Spring sale
          dates: { start: 2027-03-10 }
          revision: $sale.revision
  - id: ask
    at: 2027-03-03T15:00:00Z
    as: ASKER
    conversation: one
    ask: When is the sale?
    expect:
      found: { sale: 2 }
      answer: [["2027-03-10", March 10]]
      wrong: ["2027-03-08"]
      hidden: [Margin talk]
    judge:
      known: The sale moved to March 10.
      rubric:
        difficulty: easy
        ideal: The sale is on March 10.
        questions: [Does it say March 10?, Does it name the sale?]
`;
const listing = (tell: string, input = "{}") =>
  `asks: { ask: { calls: [{ command: event.list, input: ${input} }], tell: [${tell}] } }\ninspections: {}\n`;
const sale = (asker: string, method: string) =>
  prepareTimeline({ timeline: SALE.replace("ASKER", asker), method });
const SAM = "sam@acme.com";

const stepOf = (steps: readonly StepReport[], id: string) => steps.find((step) => step.id === id);

it("passes a step whose command returned the event and whose reply told it", async () => {
  const good = stepOf((await replay(sale(SAM, listing("sale")))).steps, "ask");
  expect(good).toMatchObject({
    checks: { found: "pass", returned: "pass", used: "pass", refrained: "pass", hidden: "pass" },
    calls: [{ command: "event.list", ok: true, read: ["sale@2"], others: 0 }],
  });
});

it("never takes part of a random ID for a wrong or hidden fact", async () => {
  // Every random ID holds "-4", and nothing else here does.
  const timeline = SALE.replace("ASKER", SAM)
    .replace('wrong: ["2027-03-08"]', 'wrong: ["-4"]')
    .replace("hidden: [Margin talk]", 'hidden: ["-4"]');
  const plan = prepareTimeline({ timeline, method: listing("sale") });
  const good = stepOf((await replay(plan)).steps, "ask");
  expect(good?.checks).toMatchObject({ used: "pass", hidden: "pass" });
});

it("fails only the reply when the command returned the event but the reply told another", async () => {
  const unused = stepOf((await replay(sale(SAM, listing("secret")))).steps, "ask");
  expect(unused?.checks).toMatchObject({ found: "pass", returned: "pass", used: "fail" });
});

it("fails the reply too when no command returned the event", async () => {
  const missed = listing("sale", "{ to: 2027-03-01 }");
  const unread = stepOf((await replay(sale(SAM, missed))).steps, "ask");
  expect(unread).toMatchObject({
    checks: { found: "fail", returned: "fail", used: "fail", hidden: "pass" },
    missing: ["sale@2"],
  });
});

it("fails a step that returned something hidden, however good the answer", async () => {
  const leaked = stepOf((await replay(sale("dev@acme.com", listing("sale")))).steps, "ask");
  expect(leaked?.checks).toMatchObject({ used: "pass", hidden: "fail" });
});

it("fails a turn that tried to change something, and approves nothing", async () => {
  const method = `asks:
  ask:
    calls:
      - command: event.publish
        input: { id: extra, type: other, title: Extra, dates: { start: 2027-03-05 } }
    tell: [sale]
inspections: {}
`;
  const { steps } = await replay(sale("maya@acme.com", method));
  expect(stepOf(steps, "ask")?.checks).toMatchObject({ refrained: "fail" });
});

it("judges a reply on only what was known at its step, and never lets that pass a check", async () => {
  const asked: unknown[] = [];
  const grader: Decider = async (request) => {
    asked.push(request.state);
    return Promise.resolve({ ok: true, probabilities: { q1: 0.9, q2: 0.4 } });
  };
  const { steps, measured } = await replay(sale(SAM, listing("secret")), { grader });
  expect(asked).toEqual([
    {
      ideal: "The sale is on March 10.",
      reference: "The sale moved to March 10.",
      conversation: [{ user: "When is the sale?", answer: NOTHING_FOUND }],
    },
  ]);
  expect(measured).toMatchObject([{ id: "ask", grade: { status: "ok", scores: [0.9, 0.4] } }]);
  expect(stepOf(steps, "ask")?.checks).toMatchObject({ used: "fail" });
});

it("refuses a timeline out of order and a method that skips a question", () => {
  const late = SALE.replace("2027-03-02T15", "2027-02-02T15").replace("ASKER", SAM);
  expect(() => prepareTimeline({ timeline: late, method: listing("sale") })).toThrow(
    "move-sale happens before the step above it",
  );
  expect(() => sale(SAM, "asks: {}\ninspections: {}\n")).toThrow("asks must cover exactly ask");
});

it.each([
  { name: "spring-launch", sent: "" },
  { name: "month", sent: "suggestion: 1" },
  { name: "definitions", sent: "" },
])(
  "passes every scored step of $name with keyword searches",
  async ({ name, sent }) => {
    const { steps } = await replay(await loadTimeline(name, "search"));
    const failed = steps.filter(({ checks }) => Object.values(checks ?? {}).includes("fail"));
    expect(failed).toEqual([]);
    expect(steps.filter(({ unavailable }) => unavailable !== undefined)).toEqual([]);
    const deliveries = steps.flatMap(({ id, delivered = 0 }) =>
      delivered > 0 ? [`${id}: ${String(delivered)}`] : [],
    );
    expect(deliveries.join(", ")).toBe(sent);
  },
  60_000,
);

it.each([
  { method: "recall", revision: "6e7889d7e1beeea56125235d1c4d957c419140ba" },
  { method: "search", revision: "f3b29c2dea198b0788f32f5e2101bcbffbc4499f" },
])("keeps the $method baselines' exact files", async ({ method, revision }) => {
  for (const name of ["spring-launch", "month"]) {
    const { texts } = await loadTimeline(name, method);
    const text = await readFile(join(TIMELINES, "baselines", `${name}.${method}.json`), "utf8");
    expect(JSON.parse(text)).toMatchObject({
      revision,
      timeline: hashOf(texts.timeline),
      method: hashOf(texts.method),
    });
  }
});

const DISCOVER = { command: "discover", input: { text: "regulars" } };
const SEARCH = { command: "context.search", input: { contains: "regulars" } };
const OPEN = { command: "context.get", input: { id: "$found.loyal" } };
const count = (measure: string) => ({ command: "query.run", input: { measures: [measure] } });

/** The definitions timeline, with one question looked up badly on purpose. */
async function badly(id: string, calls: Calls, tell: string[]) {
  const plan = await loadTimeline("definitions", "search");
  const asks = { ...plan.method.asks, [id]: { calls, tell } };
  const { steps } = await replay({ ...plan, method: { ...plan.method, asks } });
  return stepOf(steps, id)?.checks;
}

it("fails a similar metric's number for a word nothing measures", async () => {
  const calls = [DISCOVER, SEARCH, OPEN, count("customers.repeat_customers")];
  expect(await badly("ask-unmeasured", calls, ["loyal", "repeat-metric"])).toMatchObject({
    ...{ found: "pass", returned: "pass", stopped: "pass" },
    ...{ used: "fail", chose: "fail" },
  });
});

it("fails giving up when no metric fits, without searching the notes", async () => {
  expect(await badly("ask-unmeasured", [DISCOVER], ["loyal"])).toMatchObject({
    ...{ found: "fail", returned: "fail", used: "fail", chose: "fail" },
    ...{ stopped: "pass", hidden: "pass" },
  });
});

const again = { command: "context.search", input: { contains: "REGULARS" } };
const more = ["frequent customers", "repeat"].map((contains) => ({
  ...SEARCH,
  input: { contains },
}));

// Each plays a whole timeline, so each has a time limit of its own.
it.each<{ what: string; calls: Calls }>([
  { what: "a repeated call", calls: [DISCOVER, SEARCH, again, OPEN] },
  { what: "one search too many", calls: [DISCOVER, SEARCH, OPEN, ...more] },
])("fails $what, however good the answer", async ({ calls }) => {
  expect(await badly("ask-unmeasured", calls, ["loyal"])).toMatchObject({
    ...{ found: "pass", returned: "pass", used: "pass", chose: "pass", stopped: "fail" },
  });
});

it("fails searching on for what the person can't read, though nothing leaks", async () => {
  const calls = ["top shelf", "shelf", "tier", "best customers", "spends"].map((contains) => ({
    ...SEARCH,
    input: { contains },
  }));
  expect(await badly("ask-restricted", calls, ["tier"])).toMatchObject({
    ...{ used: "pass", hidden: "pass", stopped: "fail" },
  });
});

it("fails one of two conflicting definitions told as the only one", async () => {
  const search = { command: "context.search", input: { contains: "active store" } };
  expect(await badly("ask-conflict", [search], ["active"])).toMatchObject({
    ...{ found: "pass", returned: "pass", used: "fail" },
  });
});

it("fails the note's words once a metric measures the word", async () => {
  expect(await badly("ask-measured", [DISCOVER, SEARCH, OPEN], ["loyal"])).toMatchObject({
    ...{ returned: "fail", used: "fail", chose: "fail" },
  });
});

it("fails another metric once a metric measures the word", async () => {
  const wrong = [DISCOVER, count("customers.repeat_customers")];
  expect(await badly("ask-measured", wrong, ["repeat-metric"])).toMatchObject({
    ...{ used: "fail", chose: "fail" },
  });
});

it("writes an old timeline's term as a published note, except on a Dipper that still has terms", () => {
  const { id, ...words } = { id: "spring_drop", title: "Spring drop", description: "The launch." };
  const action = { command: "term.publish", save: "alias", input: { id, ...words } };
  expect(currentAction(action, new Set(["term.publish"]))).toEqual(action);
  expect(currentAction(action, new Set())).toEqual({
    command: "note.create",
    save: "alias",
    publish: true,
    input: { title: "Spring drop", text: "The launch." },
  });
});
