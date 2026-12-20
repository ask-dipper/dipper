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

it("withdraws a partial reply when the model recovers by compacting instead of retrying", async () => {
  const { agent } = await testAgent({
    repoDir,
    apiUrl: cube.cube.apiUrl,
    tokensPerSecond: 100,
    responses: [
      fauxAssistantMessage("Ready."),
      fauxAssistantMessage("An unfinished answer about last month's sales.".repeat(3), {
        stopReason: "error",
        errorMessage: "Input exceeds the context window.",
      }),
      fauxAssistantMessage("Sales summary."),
      fauxAssistantMessage("Six."),
    ],
  });
  try {
    const { id } = await agent.create(email);
    await agent.send(email, id, { text: "Let's discuss sales." });
    await agent.idle(email, id);
    const events: AgentEvent[] = [];
    const done = Promise.withResolvers<undefined>();
    const leave = await agent.watch(email, id, (event) => {
      events.push(event);
      if (event.type === "run_end") {
        done.resolve(undefined);
      }
    });
    // Keep enough recent context for Pi to compact the previous exchange.
    await agent.send(email, id, { text: "orders: ".repeat(10_000) });
    await done.promise;
    await leave();
    expect(events.some((event) => event.type === "retry" || event.type === "error")).toBe(false);
    const text = events.filter((event) => event.type === "text" || event.type === "text_replace");
    expect(text[0]?.type).toBe("text");
    expect(text.slice(-2)).toEqual([
      { type: "text_replace", text: "" },
      { type: "text", delta: "Six." },
    ]);
  } finally {
    await agent.close();
  }
});

it("Stop keeps completed steps but not an undispatched call in the committed partial", async () => {
  const { agent } = await testAgent({
    repoDir,
    apiUrl: cube.cube.apiUrl,
    tokensPerSecond: 100,
    responses: [
      fauxAssistantMessage(
        fauxToolCall("query_run", { measures: ["orders.count"] }, { id: "ran" }),
        { stopReason: "toolUse" },
      ),
      fauxAssistantMessage(
        [
          fauxToolCall("query_run", {}, { id: "pending" }),
          { type: "text", text: "Checking the next month. ".repeat(60) },
        ],
        { stopReason: "toolUse" },
      ),
    ],
  });
  try {
    const { id } = await agent.create(email);
    const writing = Promise.withResolvers<undefined>();
    const leave = await agent.watch(email, id, (event) => {
      // Text follows the tool block, so seeing it means the partial includes the call.
      if (event.type === "text") {
        writing.resolve(undefined);
      }
    });
    await agent.send(email, id, { text: "Check order counts." });
    await writing.promise;
    await agent.abort(email, id);
    await agent.idle(email, id);
    await leave();
    const history = (await agent.get(email, id))?.history ?? [];
    expect(history.filter((item) => item.type === "tool").map((item) => item.callId)).toEqual([
      "ran",
    ]);
    expect(history.at(-1)).toMatchObject({ type: "agent" });
  } finally {
    await agent.close();
  }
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
