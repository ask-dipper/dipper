// A message the person sends while the agent works joins the run: the agent reads it after the
// step it is on, and until then the person can take it back (concept/chat.md#a-run-in-progress).
import type { AssistantMessage, Message } from "@earendil-works/pi-ai";
import { fauxAssistantMessage, type FauxResponseStep } from "@earendil-works/pi-ai/providers/faux";
import { describe, expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { eventually } from "../../../../scripts/test/eventually.ts";
import { sharedRepoAndCube } from "../test/fixture-hooks.ts";
import { answerAfter, calls, testAgent } from "../test/fixtures.ts";
import { ConversationNotFound } from "../conversations/conversations.ts";
import type { AgentEvent } from "../types.ts";

const shared = sharedRepoAndCube();

const SAM = "sam@acme.com";
const MAYA = "maya@acme.com";

/** Resolves once the signal aborts, as when the person stops the run. */
async function abortOf(signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve) => {
    signal?.addEventListener("abort", () => {
      resolve();
    });
  });
}

/**
 * A first turn that waits until `go` is called or the run stops, so the test can write while the
 * agent works.
 */
function heldAnswer(reply: AssistantMessage = fauxAssistantMessage("First.")) {
  const started = Promise.withResolvers<undefined>();
  const gate = Promise.withResolvers<undefined>();
  const step: FauxResponseStep = async (_context, options) => {
    started.resolve(undefined);
    await Promise.race([gate.promise, abortOf(options?.signal)]);
    return reply;
  };
  return {
    step,
    started: started.promise,
    go: () => {
      gate.resolve(undefined);
    },
  };
}

/** The agent with the person's first message sent and its answer held. */
async function working(responses: FauxResponseStep[], held: ReturnType<typeof heldAnswer>) {
  const { agent } = await testAgent({
    repoDir: shared.repoDir,
    apiUrl: shared.cube.apiUrl,
    responses: [held.step, ...responses],
  });
  const { id } = await agent.create(SAM);
  const events: AgentEvent[] = [];
  const stop = await agent.watch(SAM, id, (event) => events.push(event));
  await agent.send(SAM, id, { text: "Revenue by week?", requestId: "r1" });
  await held.started;
  const ended = async () => {
    await agent.idle(SAM, id);
    await eventually(() => {
      expect(events.at(-1)).toMatchObject({ type: "run_end" });
    });
    await stop();
  };
  return { agent, id, events, ended };
}

describe("a message sent while the agent works", () => {
  it("joins the run after the step the agent is on, before its next move", async () => {
    const held = heldAnswer(calls("app_list", {}, "call-1"));
    const seen: Message[][] = [];
    const { agent, id, events, ended } = await working([answerAfter(seen, "Monthly.")], held);
    const followUp = { text: "By month, not week.", requestId: "r2" };
    await agent.send(SAM, id, followUp);
    // Retrying a send whose response was lost must not add a second transcript entry.
    await agent.send(SAM, id, followUp);
    held.go();
    await ended();
    expect(events.filter((event) => event.type === "run_start")).toHaveLength(1);
    const placed = events.findIndex((event) => event.type === "placed" && event.requestId === "r2");
    expect(placed).toBeGreaterThan(events.findIndex((event) => event.type === "tool_end"));
    expect(placed).toBeLessThan(events.findIndex((event) => event.type === "run_end"));
    const modelInput = JSON.stringify(seen.at(-1));
    expect(modelInput).toContain("By month, not week.");
    expect(modelInput).not.toContain('"requestId"');
    expect(await agent.get(SAM, id)).toMatchObject({
      history: [
        { type: "person", text: "Revenue by week?", requestId: "r1" },
        { type: "tool", callId: "call-1" },
        { type: "tool_result", callId: "call-1" },
        { type: "person", text: "By month, not week.", requestId: "r2" },
        { type: "agent", text: "Monthly." },
      ],
    });
    await agent.close();
  });

  it("is taken back while the agent hasn't read it, and says when it already has", async () => {
    const held = heldAnswer();
    const { agent, id, events, ended } = await working([], held);
    await agent.send(SAM, id, { text: "By month, not week.", requestId: "r2" });
    expect(await rejectionOf(agent.withdraw(MAYA, id, "r2"))).toBeInstanceOf(ConversationNotFound);
    expect(await agent.withdraw(SAM, id, "r2")).toBe("withdrawn");
    expect(await agent.withdraw(SAM, id, "r1")).toBe("read");
    expect(await agent.withdraw(SAM, id, "nothing")).toBe("missing");
    held.go();
    await ended();
    expect(events).toContainEqual({ type: "withdrawn", requestId: "r2" });
    expect(await agent.get(SAM, id)).toMatchObject({
      history: [
        { type: "person", text: "Revenue by week?" },
        { type: "agent", text: "First." },
      ],
    });
    await agent.close();
  });

  it("is taken back when the person stops the run", async () => {
    const held = heldAnswer();
    const { agent, id, events, ended } = await working([], held);
    await agent.send(SAM, id, { text: "By month, not week.", requestId: "r2" });
    await agent.abort(SAM, id);
    await ended();
    expect(events).toContainEqual({ type: "withdrawn", requestId: "r2" });
    expect(events).not.toContainEqual({ type: "placed", requestId: "r2" });
    await agent.close();
  });
});
