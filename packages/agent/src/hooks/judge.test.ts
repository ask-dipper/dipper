// The judge: what it sends the decision model, and that only a clear yes to every question lets a
// write run without asking.
import { typesafeDecider, type Decided, type Decider } from "@dipper/core";
import { afterEach, describe, expect, it, vi } from "bun:test";
import { stubGlobal, restoreStubs } from "../../../../scripts/test/stubs.ts";
import { CLEAR_YES, jevJudge, MOST_CHARACTERS, QUESTIONS, type Judged } from "./judge.ts";

const JUDGED: Judged = {
  person: "Delete these cubes.",
  agentBefore: "Three cubes are unused: coverage, returns, and visits.",
  command: "cube.remove",
  input: { cube: "coverage" },
  question: "Remove the cube coverage?",
};

const YES = { wanted: 0.99, target: 0.97, standing: 0.98 };

function judging(decided: Decided) {
  const decide = vi.fn<Decider>(async () => Promise.resolve(decided));
  const report = vi.fn<(error: unknown) => void>();
  return { decide, report, judge: jevJudge(decide, report) };
}

describe("the judge of a write", () => {
  it("sends the person's message, the agent's before it, and the call, and allows a clear yes", async () => {
    const t = judging({ ok: true, probabilities: YES });
    expect(await t.judge(JUDGED)).toEqual({ allow: true, probabilities: YES });
    expect(t.decide).toHaveBeenCalledWith(
      {
        state: {
          person_messages: [{ said: JUDGED.person, agent_before: JUDGED.agentBefore }],
          proposed_change: {
            command: "cube.remove",
            input: { cube: "coverage" },
            question: "Remove the cube coverage?",
          },
        },
        questions: QUESTIONS,
      },
      undefined,
    );
  });

  it("sends the earlier messages first, oldest first, each with the agent's words before it", async () => {
    const t = judging({ ok: true, probabilities: YES });
    const earlier = [
      { person: "Which cubes are unused?", agentBefore: "" },
      { person: "And who made them?", agentBefore: "Three cubes are unused." },
    ];
    await t.judge({ ...JUDGED, earlier });
    expect(t.decide.mock.calls[0]?.[0].state).toEqual({
      person_messages: [
        { said: "Which cubes are unused?", agent_before: "" },
        { said: "And who made them?", agent_before: "Three cubes are unused." },
        { said: JUDGED.person, agent_before: JUDGED.agentBefore },
      ],
      proposed_change: {
        command: "cube.remove",
        input: { cube: "coverage" },
        question: "Remove the cube coverage?",
      },
    });
  });

  it("reads the newest message and the input at the most characters, and asks at one more", async () => {
    const t = judging({ ok: true, probabilities: YES });
    const most = "x".repeat(MOST_CHARACTERS);
    expect(await t.judge({ ...JUDGED, person: most })).toMatchObject({ allow: true });
    expect(await t.judge({ ...JUDGED, agentBefore: most })).toMatchObject({ allow: true });
    expect(t.decide).toHaveBeenCalledTimes(2);
    expect(await t.judge({ ...JUDGED, person: `${most}x` })).toEqual({ allow: false });
    expect(t.decide).toHaveBeenCalledTimes(2);
  });

  it("reads an input of exactly 4,000 characters once serialized, and asks at 4,001", async () => {
    expect(MOST_CHARACTERS).toBe(4000);
    const t = judging({ ok: true, probabilities: YES });
    // `{"metric":"…"}` is 13 characters around the value.
    const input = (length: number) => ({ metric: "x".repeat(length - 13) });
    expect(JSON.stringify(input(4000))).toHaveLength(4000);
    expect(await t.judge({ ...JUDGED, input: input(4000) })).toMatchObject({ allow: true });
    expect(t.decide).toHaveBeenCalledOnce();
    expect(await t.judge({ ...JUDGED, input: input(4001) })).toEqual({ allow: false });
    expect(t.decide).toHaveBeenCalledOnce();
  });

  it("allows at exactly 0.9 on all three, and asks just below", async () => {
    expect(CLEAR_YES).toBe(0.9);
    const at = { wanted: 0.9, target: 0.9, standing: 0.9 };
    expect(await judging({ ok: true, probabilities: at }).judge(JUDGED)).toMatchObject({
      allow: true,
    });
    const below = { ...at, standing: 0.899 };
    expect(await judging({ ok: true, probabilities: below }).judge(JUDGED)).toMatchObject({
      allow: false,
    });
  });

  it.each(Object.keys(QUESTIONS))("asks when %s falls short of a clear yes", async (key) => {
    const probabilities = { ...YES, [key]: CLEAR_YES - 0.01 };
    const t = judging({ ok: true, probabilities });
    expect(await t.judge(JUDGED)).toEqual({ allow: false, probabilities });
  });

  it("asks, and reports it, when the model gives no decision", async () => {
    const t = judging({ ok: false, reason: "timeout" });
    expect(await t.judge(JUDGED)).toEqual({ allow: false });
    expect(t.report).toHaveBeenCalledOnce();
  });

  it("asks without calling the model when there is too much to read", async () => {
    const t = judging({ ok: true, probabilities: YES });
    const long = "x".repeat(MOST_CHARACTERS + 1);
    expect(await t.judge({ ...JUDGED, person: long })).toEqual({ allow: false });
    expect(await t.judge({ ...JUDGED, agentBefore: long })).toEqual({ allow: false });
    expect(await t.judge({ ...JUDGED, input: { metric: long } })).toEqual({
      allow: false,
    });
    expect(t.decide).not.toHaveBeenCalled();
  });
});

describe("the judge on TypeSafe", () => {
  const KEY = "ts-made-up-key";

  afterEach(() => {
    restoreStubs();
  });

  const text = (body: unknown) => (typeof body === "string" ? body : "");

  const noul = (probabilities: Record<string, number>) =>
    JSON.stringify({
      model: "jev-1.14.0",
      answers: Object.fromEntries(
        Object.entries(probabilities).map(([key, value]) => [key, { type: "noul", noul: value }]),
      ),
    });

  /** A judge whose requests to TypeSafe get this reply. */
  function onTypesafe(reply: () => Promise<Response>, timeoutMs = 3000) {
    const fetched = vi.fn<typeof globalThis.fetch>(async (_url, init) => {
      const aborted = new Promise<never>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          const reason: unknown = init.signal?.reason;
          reject(reason instanceof Error ? reason : new Error("stopped"));
        });
      });
      return Promise.race([reply(), aborted]);
    });
    stubGlobal("fetch", fetched);
    const report = vi.fn<(error: unknown) => void>();
    const decide = typesafeDecider({ key: KEY, model: "jev-1.14.0" }, { timeoutMs });
    return { fetched, report, judge: jevJudge(decide, report) };
  }

  const replying =
    (body: string, status = 200) =>
    async () =>
      Promise.resolve(new Response(body, { status }));

  it("allows a clear yes to all three", async () => {
    const t = onTypesafe(replying(noul(YES)));
    expect(await t.judge(JUDGED)).toEqual({ allow: true, probabilities: YES });
  });

  it.each([
    ["a probability below the bar", replying(noul({ ...YES, target: 0.6 }))],
    ["HTTP 500", replying("{}", 500)],
    ["malformed JSON", replying("<html>")],
    ["a missing answer", replying(noul({ wanted: 0.99, target: 0.99 }))],
  ])("asks on %s", async (_name, reply) => {
    const t = onTypesafe(reply);
    expect(await t.judge(JUDGED)).toMatchObject({ allow: false });
  });

  it("asks on a timeout", async () => {
    const never = async () => Promise.race<Response>([]);
    const t = onTypesafe(never, 20);
    expect(await t.judge(JUDGED)).toEqual({ allow: false });
    expect(t.report).toHaveBeenCalledOnce();
  });

  it("sends only what the person saw", async () => {
    const t = onTypesafe(replying(noul(YES)));
    await t.judge(JUDGED);
    const [url, init] = t.fetched.mock.calls[0] ?? [];
    expect(url).toBe("https://api.typesafe.ai/v1/systemone");
    const body: unknown = JSON.parse(text(init?.body));
    expect(body).toMatchObject({
      model: "jev-1.14.0",
      state: {
        person_messages: [{ said: JUDGED.person, agent_before: JUDGED.agentBefore }],
        proposed_change: {
          command: JUDGED.command,
          input: JUDGED.input,
          question: JUDGED.question,
        },
      },
    });
    expect(body).toHaveProperty("questions");
  });

  it("puts the key in the Authorization header and nowhere else", async () => {
    const t = onTypesafe(replying(noul(YES)));
    await t.judge(JUDGED);
    const [url, init] = t.fetched.mock.calls[0] ?? [];
    expect(new Headers(init?.headers).get("authorization")).toBe(`Bearer ${KEY}`);
    expect(url).not.toContain(KEY);
    expect(text(init?.body)).not.toContain(KEY);
  });
});
