import type { Message } from "@earendil-works/pi-ai";
import { expect, it } from "bun:test";
import { stoppedAtLimit } from "./run-limits.ts";

const user: Pick<Message, "role"> = { role: "user" };
const assistant: Pick<Message, "role"> = { role: "assistant" };
const result: Pick<Message, "role"> = { role: "toolResult" };

it("counts just the model's turns since the last message from the person", () => {
  const messages = [assistant, user, assistant, result, result, assistant, result];
  expect(stoppedAtLimit(messages, 2)).toBe(true);
  expect(stoppedAtLimit(messages, 3)).toBe(false);
  expect(stoppedAtLimit([...messages, user], 2)).toBe(false);
});

it("distinguishes a last-turn answer from a tool round that needs another turn", () => {
  expect(stoppedAtLimit([user, assistant], 1)).toBe(false);
  expect(stoppedAtLimit([user, assistant, result], 1)).toBe(true);
});
