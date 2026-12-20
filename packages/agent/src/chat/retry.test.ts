import { fixtureRepo, startFakeCube } from "@dipper/core";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { afterAll, expect, it } from "bun:test";
import { testAgent, type TestAgentOptions } from "../test/fixtures.ts";
import type { AgentEvent } from "../types.ts";

const email = "maya@acme.com";
const repoDir = await fixtureRepo();
const cube = await startFakeCube();
afterAll(() => {
  cube.close();
});

async function chat(responses: TestAgentOptions["responses"]) {
  const { agent } = await testAgent({ repoDir, apiUrl: cube.cube.apiUrl, responses });
  try {
    const { id } = await agent.create(email);
    const events: AgentEvent[] = [];
    const first = Promise.withResolvers<"retry" | "run_end">();
    const ended = Promise.withResolvers<AgentEvent[]>();
    const stop = await agent.watch(email, id, (event) => {
      events.push(event);
      if (event.type === "retry" || event.type === "run_end") {
        first.resolve(event.type);
      }
      if (event.type === "run_end") {
        ended.resolve(events);
      }
    });
    await agent.send(email, id, { text: "How many orders came in?" });
    const rejoined: AgentEvent[] = [];
    if ((await first.promise) === "retry") {
      const leave = await agent.watch(email, id, (event) => rejoined.push(event));
      await leave();
    }
    const received = await ended.promise;
    await stop();
    return { events: received, rejoined, history: (await agent.get(email, id))?.history };
  } finally {
    await agent.close();
  }
}

it("retries an interrupted tool call without showing an error, a duplicate answer or a phantom step", async () => {
  const { events, rejoined, history } = await chat([
    fauxAssistantMessage([{ type: "text", text: "Incomplete" }, fauxToolCall("query_run", {})], {
      stopReason: "error",
      errorMessage: "terminated",
    }),
    fauxAssistantMessage("Six orders."),
  ]);

  expect(events.filter((event) => event.type === "error")).toEqual([]);
  expect(rejoined).toEqual(events.filter((event) => event.type === "retry"));
  expect(rejoined).toEqual([{ type: "retry", attempt: 1, message: "terminated" }]);
  expect(events.filter((event) => event.type === "text")).toEqual([
    { type: "text", delta: "Six orders." },
  ]);
  expect(events.filter((event) => event.type === "text_saved")).toHaveLength(1);
  expect(history?.map((item) => item.type)).toEqual(["person", "agent"]);
  expect(history?.at(-1)).toMatchObject({ text: "Six orders." });
});

it("shows a final model failure once, before the run ends", async () => {
  const { events } = await chat([
    fauxAssistantMessage("", { stopReason: "error", errorMessage: "Model not available." }),
  ]);
  expect(events.filter((event) => event.type === "retry")).toEqual([]);
  expect(events.slice(-2)).toEqual([
    { type: "error", message: "Model not available." },
    { type: "run_end" },
  ]);
});
