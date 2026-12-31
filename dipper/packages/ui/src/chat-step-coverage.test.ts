// Catch new chat commands and tools that would otherwise show their internal names.
import { registeredChatSteps } from "@dipper/agent/testing";
import { commandsOn } from "@dipper/core";
import { expect, test } from "bun:test";
import { wordingProblems } from "@dipper/wording";
import { hasStepWords, STEPS } from "./client/wording/steps.ts";

test("every chat command and registered tool has a plain-words label", () => {
  const names = new Set([
    ...commandsOn({ name: "chat" }).map(({ name }) => name),
    ...registeredChatSteps(),
  ]);
  expect(
    [...names].filter((name) => !hasStepWords(name)).toSorted(),
    "Chat would show these by their internal names. Give each one plain words in packages/ui/src/client/wording/steps.ts.",
  ).toEqual([]);
});

test("a label that names how Dipper works has plain words too", () => {
  expect(
    wordingProblems(STEPS),
    "These labels name how Dipper works. Give them plain words in packages/ui/src/client/wording/steps.ts.",
  ).toEqual([]);
});
