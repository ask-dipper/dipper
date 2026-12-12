// Reporting a question the Cube model can't answer (concept/chat.md#feedback), on the faux AI
// model: the gap goes to the review list in the agent's words, with none of the person's.
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import { memoryFeedback } from "@dipper/core";
import { expect, it } from "bun:test";
import { eventually } from "../../../../scripts/test/eventually.ts";
import { sharedRepoAndCube } from "../test/fixture-hooks.ts";
import { calls, testAgent } from "../test/fixtures.ts";
import type { AgentEvent } from "../types.ts";

const shared = sharedRepoAndCube();

const QUESTION = "Why did Dana Whitfield return her order?";

async function run(feedback?: ReturnType<typeof memoryFeedback>, person = "Sam@acme.com") {
  const { agent } = await testAgent({
    repoDir: shared.repoDir,
    apiUrl: shared.cube.apiUrl,
    ...(feedback === undefined ? {} : { feedback }),
    responses: [
      calls("report_gap", { missing: " No measure for returns by reason. " }, "call-1"),
      fauxAssistantMessage("I can't break returns down by reason yet."),
    ],
  });
  const { id } = await agent.create(person);
  const events: AgentEvent[] = [];
  const stop = await agent.watch(person, id, (event) => events.push(event));
  await agent.send(person, id, { text: QUESTION });
  await agent.idle(person, id);
  await eventually(() => {
    expect(events.at(-1)).toMatchObject({ type: "run_end" });
  });
  await stop();
  await agent.close();
  return { id, events };
}

it("keeps the gap the agent reports, with the conversation's ID and none of its words", async () => {
  const feedback = memoryFeedback();
  const { id, events } = await run(feedback);
  expect(events).toContainEqual<unknown>(
    expect.objectContaining({ type: "tool_end", tool: "report_gap", ok: true }),
  );
  const { gaps } = await feedback.review("2026-01-01T00:00:00.000Z");
  expect(gaps).toEqual([
    {
      at: "2026-11-18T14:00:00.000Z",
      person: "sam@acme.com",
      conversation: id,
      call: "call-1",
      missing: "No measure for returns by reason.",
    },
  ]);
  expect(JSON.stringify(gaps)).not.toContain("Dana");
});

it("keeps nothing for a developer, who can add what is missing themselves", async () => {
  const feedback = memoryFeedback();
  const { events } = await run(feedback, "dev@acme.com");
  expect(events).toContainEqual<unknown>(
    expect.objectContaining({ type: "tool_end", tool: "report_gap", ok: true }),
  );
  const { gaps } = await feedback.review("2026-01-01T00:00:00.000Z");
  expect(gaps).toEqual([]);
});
