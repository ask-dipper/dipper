// Every command the agent can run in the chat reads as plain words in its steps
// (client/chat/steps.ts). This sits outside client/, which can't import the command registry.
import { commandsOn } from "@dipper/core";
import { describe, expect, it } from "bun:test";
import { workingText } from "./client/chat/steps.ts";

/** Commands the steps name as they are. steps.test.ts shows one so that nothing is hidden. */
const BY_NAME = new Set(["theme.get"]);

describe("the chat's words for the agent's steps", () => {
  it("has words for every command the chat offers", () => {
    const wordless = commandsOn({ name: "chat" })
      .map(({ name }) => name)
      .filter((name) => !BY_NAME.has(name) && workingText(name) === `Running ${name}…`);
    expect(wordless).toEqual([]);
  });
});
