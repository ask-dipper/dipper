// Catch new chat commands and tools that would otherwise show their internal names.
import { registeredChatSteps } from "@dipper/agent/testing";
import { commandsOn } from "@dipper/core";
import { expect, test } from "bun:test";
import { hasStepWords } from "./client/chat/steps.ts";

test("every chat command and registered tool has a plain-words label", () => {
  const names = new Set([
    ...commandsOn({ name: "chat" }).map(({ name }) => name),
    ...registeredChatSteps(),
  ]);
  expect([...names].filter((name) => !hasStepWords(name)).toSorted()).toEqual([]);
});
