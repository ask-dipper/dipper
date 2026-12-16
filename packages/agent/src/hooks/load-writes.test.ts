// The in-app agent asks before it starts a load, in Dipper's own words, in a chat
// (concept/data-stack.md#loading, concept/commands.md). hooks/load-wording.test.ts checks the words
// of the other load and source changes alone.
import type { JsonObject } from "@earendil-works/pi-ai";
import type { FauxResponseStep } from "@earendil-works/pi-ai/providers/faux";
import { expect, it } from "bun:test";
import { eventually } from "../../../../scripts/test/eventually.ts";
import { calls } from "../test/fixtures.ts";
import { connectedChat, openChat, sharedRepoAndCube } from "../test/fixture-hooks.ts";

const shared = sharedRepoAndCube();

const DEV = "dev@acme.com"; // a developer, who runs loads

/** What the agent asks the developer when the AI model makes this one call. */
async function askedFor(
  command: string,
  input: JsonObject,
): Promise<[string, string | undefined][]> {
  const responses: FauxResponseStep[] = [calls("run_command", { command, input }, "call-1")];
  const { agent, id, events, close } = await openChat(
    shared.cube,
    DEV,
    responses,
    connectedChat(shared),
  );
  try {
    await agent.send(DEV, id, { text: "Go ahead." });
    await agent.idle(DEV, id);
    await eventually(() => {
      expect(events).toContainEqual<unknown>(
        expect.objectContaining({ type: "questions", id: "write-call-1" }),
      );
    });
  } finally {
    await close();
  }
  const asked = events.flatMap((each) => (each.type === "questions" ? each.questions : []));
  return asked.map(({ question, options }) => [question, options[0]?.description]);
}

it("asks before it starts a load, naming the load and its settings", async () => {
  const input = { load: "shop_orders_load", settings: { workers: 2 } };
  expect(await askedFor("load.start", input)).toEqual([
    [
      "Start the load shop_orders_load?",
      'With settings {"workers":2}. Takes effect straight away.',
    ],
  ]);
});

it("asks separately for preparation even when the developer has already said go ahead", async () => {
  const questions = await askedFor("lake.move.start", {
    direction: "disk",
    confirm: true,
    version: `1795000000000.${"a".repeat(64)}`,
  });
  expect(questions).toHaveLength(1);
  expect(questions[0]?.[0]).toBe("Prepare a lake rollback to disk?");
  expect(questions[0]?.[1]).toContain("holds writes");
});
