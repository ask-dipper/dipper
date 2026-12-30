// What Jev is sent about a call, and when Dipper asks without sending it (concept/commands.md).
import type { Decider } from "@dipper/core";
import { expect, it, vi } from "bun:test";
import { jevJudge, MOST_CHARACTERS } from "./judge.ts";

const PUBLISH = {
  person: "Publish my orders change.",
  agentBefore: "",
  command: "draft.publish",
  input: { kind: "cube.edit", name: "orders", version: 2 },
  question: "Publish the cube edit orders?",
};
const YES = { wanted: 0.95, target: 0.95, standing: 0.95 };

function judging() {
  const decide = vi.fn<Decider>(async () => Promise.resolve({ ok: true, probabilities: YES }));
  const judge = jevJudge(decide, () => undefined);
  return { decide, judge };
}

it("sends Dipper's description of a publish under a name of its own, whole", async () => {
  const { decide, judge } = judging();
  const description = "x".repeat(MOST_CHARACTERS);
  expect((await judge({ ...PUBLISH, description })).allow).toBe(true);
  const { command, input, question } = PUBLISH;
  expect(decide.mock.calls[0]?.[0].state).toEqual({
    earlier_messages: [],
    newest_message: { said: PUBLISH.person, agent_before: "" },
    proposed_change: { command, input, dipper_question: question, dipper_description: description },
  });
});

it("asks, sending nothing, when the description is over the limit", async () => {
  const { decide, judge } = judging();
  const description = "x".repeat(MOST_CHARACTERS + 1);
  expect(await judge({ ...PUBLISH, description })).toEqual({ allow: false });
  expect(decide).not.toHaveBeenCalled();
});

it("sends no description for a call without one", async () => {
  const { decide, judge } = judging();
  await judge(PUBLISH);
  expect(JSON.stringify(decide.mock.calls[0]?.[0].state)).not.toContain("dipper_description");
});

it("marks an answer the person picked, so its question is read with it", async () => {
  const decide = vi.fn<Decider>(async () => Promise.resolve({ ok: true, probabilities: {} }));
  const answered = {
    person: "Both",
    agentBefore: "Which should I publish?",
    picked: true,
  } as const;
  await jevJudge(decide, () => undefined)({ ...PUBLISH, ...answered, earlier: [answered] });
  const message = { agent_before: "Which should I publish?", said: "Both", picked: true };
  expect(decide.mock.calls[0]?.[0].state).toMatchObject({
    earlier_messages: [message],
    newest_message: message,
  });
});
