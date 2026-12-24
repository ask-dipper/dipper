import type { Decider } from "@dipper/core";
import { expect, it } from "bun:test";
import { jevJudge } from "./judge.ts";

const CALL = {
  person: "Rename weekly sales to Weekly revenue.",
  agentBefore: "",
  command: "app.set",
  input: { app: "weekly-sales", title: "Weekly revenue" },
  question: "Rename Weekly sales?",
};

/** Whether the call runs unasked, and how many failures were reported, for this decision. */
async function judged(decision: Awaited<ReturnType<Decider>>) {
  const reported: unknown[] = [];
  const judge = jevJudge(
    async () => Promise.resolve(decision),
    (error) => reported.push(error),
  );
  return { allow: (await judge(CALL)).allow, reported: reported.length };
}

it("lets a call run unasked only on a clear yes to every question", async () => {
  const sure = { wanted: 0.9, target: 0.9, standing: 0.9 };
  expect(await judged({ ok: true, probabilities: sure })).toEqual({ allow: true, reported: 0 });
  for (const key of Object.keys(sure)) {
    const probabilities = { ...sure, [key]: 0.89 };
    expect(await judged({ ok: true, probabilities })).toEqual({ allow: false, reported: 0 });
  }
  const { wanted, target } = sure;
  expect((await judged({ ok: true, probabilities: { wanted, target } })).allow).toBe(false);
});

it("asks, and reports it, when the decision model gives no decision", async () => {
  expect(await judged({ ok: false, reason: "timeout" })).toEqual({ allow: false, reported: 1 });
});
