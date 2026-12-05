// The judge: what it sends the decision model, and that only a clear yes to every question lets a
// write run without asking.
import { typesafeDecider, type Decided, type Decider } from "@dipper/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CLEAR_YES, jevJudge, MOST_CHARACTERS, QUESTIONS, type Judged } from "./judge.ts";

const JUDGED: Judged = {
  person: "Delete these metrics.",
  agentBefore: "Three metrics are unused: orders.big_orders, orders.cogs, and orders.returns.",
  command: "metric.remove",
  input: { metric: "orders.big_orders" },
  question: "Remove the metric orders.big_orders?",
};

const YES = { asked: 0.99, target: 0.97, instruction: 0.98 };

function judging(decided: Decided) {
  const decide = vi.fn<Decider>(async () => Promise.resolve(decided));
  const report = vi.fn<(error: unknown) => void>();
  return { decide, report, judge: jevJudge(decide, report) };
}

describe("the judge of a write", () => {
  it("sends the person's message, the agent's before it, and the call, and allows a clear yes", async () => {
    const t = judging({ ok: true, probabilities: YES });
    await expect(t.judge(JUDGED)).resolves.toEqual({ allow: true, probabilities: YES });
    expect(t.decide).toHaveBeenCalledWith(
      {
        state: {
          person_message: JUDGED.person,
          agent_message_before: JUDGED.agentBefore,
          proposed_change: {
            command: "metric.remove",
            input: { metric: "orders.big_orders" },
            question: "Remove the metric orders.big_orders?",
          },
        },
        questions: QUESTIONS,
      },
      undefined,
    );
  });

  it.each(Object.keys(QUESTIONS))("asks when %s falls short of a clear yes", async (key) => {
    const probabilities = { ...YES, [key]: CLEAR_YES - 0.01 };
    const t = judging({ ok: true, probabilities });
    await expect(t.judge(JUDGED)).resolves.toEqual({ allow: false, probabilities });
  });

  it("asks, and reports it, when the model gives no decision", async () => {
    const t = judging({ ok: false, reason: "timeout" });
    await expect(t.judge(JUDGED)).resolves.toEqual({ allow: false });
    expect(t.report).toHaveBeenCalledOnce();
  });

  it("asks without calling the model when there is too much to read", async () => {
    const t = judging({ ok: true, probabilities: YES });
    const long = "x".repeat(MOST_CHARACTERS + 1);
    await expect(t.judge({ ...JUDGED, person: long })).resolves.toEqual({ allow: false });
    await expect(t.judge({ ...JUDGED, agentBefore: long })).resolves.toEqual({ allow: false });
    await expect(t.judge({ ...JUDGED, input: { metric: long } })).resolves.toEqual({
      allow: false,
    });
    expect(t.decide).not.toHaveBeenCalled();
  });
});

describe("the judge on TypeSafe", () => {
  const KEY = "ts-made-up-key";

  afterEach(() => {
    vi.unstubAllGlobals();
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
    vi.stubGlobal("fetch", fetched);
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
    await expect(t.judge(JUDGED)).resolves.toEqual({ allow: true, probabilities: YES });
  });

  it.each([
    ["a probability below the bar", replying(noul({ ...YES, target: 0.6 }))],
    ["HTTP 500", replying("{}", 500)],
    ["malformed JSON", replying("<html>")],
    ["a missing answer", replying(noul({ asked: 0.99, target: 0.99 }))],
  ])("asks on %s", async (_name, reply) => {
    const t = onTypesafe(reply);
    await expect(t.judge(JUDGED)).resolves.toMatchObject({ allow: false });
  });

  it("asks on a timeout", async () => {
    const never = async () => Promise.race<Response>([]);
    const t = onTypesafe(never, 20);
    await expect(t.judge(JUDGED)).resolves.toEqual({ allow: false });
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
        person_message: JUDGED.person,
        agent_message_before: JUDGED.agentBefore,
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
