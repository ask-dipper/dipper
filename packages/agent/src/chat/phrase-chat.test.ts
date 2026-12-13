// Phrases in a conversation (concept/agent-runtime.md#phrases): a message that is exactly a phrase
// runs its command and gets its fixed reply without the AI model, and anything else reaches the AI
// model as it was sent.
import { fauxAssistantMessage, type FauxResponseStep } from "@earendil-works/pi-ai/providers/faux";
import type { Message } from "@earendil-works/pi-ai";
import { describe, expect, it } from "bun:test";
import { eventually } from "../../../../scripts/test/eventually.ts";
import { answerAfter, testAgent } from "../test/fixtures.ts";
import { closeAfterTest, sharedRepoAndCube } from "../test/fixture-hooks.ts";
import type { AgentEvent, CommandRun } from "../types.ts";

const shared = sharedRepoAndCube();

const SAM = "sam@acme.com";

interface Told {
  readonly events: AgentEvent[];
  readonly ran: CommandRun[];
}

async function chat(responses: FauxResponseStep[] = [fauxAssistantMessage("From the AI model.")]) {
  const told: Told = { events: [], ran: [] };
  const { agent, faux } = await testAgent({
    repoDir: shared.repoDir,
    apiUrl: shared.cube.apiUrl,
    responses,
    onCommand: (run) => told.ran.push(run),
  });
  const { id } = await agent.create(SAM);
  const stop = await agent.watch(SAM, id, (event) => told.events.push(event));
  const ends = (): number => told.events.filter(({ type }) => type === "run_end").length;
  const say = async (text: string, requestId?: string): Promise<void> => {
    const before = ends();
    await agent.send(SAM, id, { text, ...(requestId === undefined ? {} : { requestId }) });
    await agent.idle(SAM, id);
    await eventually(() => {
      expect(ends()).toBeGreaterThan(before);
    });
  };
  closeAfterTest(async () => {
    await stop();
    await agent.close();
  });
  return { agent, faux, id, told, say };
}

describe("a phrase in a conversation", () => {
  it("settles overlapping sends and a later retry of one phrase only once", async () => {
    const { agent, id, told } = await chat();
    const send = async () => agent.send(SAM, id, { text: "Dark mode.", requestId: "r1" });
    await Promise.all([send(), send()]);
    await send();
    await agent.idle(SAM, id);
    expect(told.ran).toHaveLength(1);
    expect((await agent.get(SAM, id))?.history).toHaveLength(4);
  });

  it("runs its command and replies without the AI model", async () => {
    const { agent, faux, id, told, say } = await chat();
    await say("Dark mode.", "dark-mode-send");
    expect(told.ran.map(({ command, input }) => ({ command, input }))).toEqual([
      { command: "view.set", input: { mode: "dark" } },
    ]);
    expect(faux.state.callCount).toBe(0);
    // The chat sees what it sees when the AI model runs the command: the step, and the mode.
    expect(told.events.map(({ type }) => type)).toEqual([
      "run_start",
      "tool_start",
      "tool_end",
      "mode",
      "text",
      "run_end",
    ]);
    expect(told.events).toContainEqual<unknown>(
      expect.objectContaining({ type: "tool_end", tool: "view.set", ok: true }),
    );
    expect(told.events).toContainEqual({ type: "mode", mode: "dark" });
    expect(told.events).toContainEqual({ type: "text", delta: "Switched to dark mode." });
    // Read back, the step shows what it showed as it streamed.
    const streamed = told.events.find((event) => event.type === "tool_end");
    const history = (await agent.get(SAM, id))?.history ?? [];
    const result = history.find((item) => item.type === "tool_result");
    const { type: _end, callId: _call, tool: _tool, ...live } = streamed ?? { type: "missing" };
    const { type: _result, callId: _id, ...read } = result ?? { type: "missing" };
    expect(live).toEqual(read);
    // The history holds the turn as it holds the AI model's: the message, the step, the reply.
    expect(await agent.get(SAM, id)).toMatchObject({
      history: [
        { type: "person", text: "Dark mode.", requestId: "dark-mode-send" },
        { type: "tool", tool: "view.set" },
        { type: "tool_result", ok: true },
        { type: "agent", text: "Switched to dark mode." },
      ],
    });
  });

  it("opens Settings", async () => {
    const { agent, faux, id, told, say } = await chat();
    await say("open settings");
    expect(faux.state.callCount).toBe(0);
    const opened = told.events.find((event) => event.type === "open");
    expect(JSON.stringify(opened)).toContain("settings");
    const detail = await agent.get(SAM, id);
    expect(detail?.history.at(-1)).toEqual({ type: "agent", text: "Opened Settings." });
  });

  it("passes anything else to the AI model exactly as it was sent", async () => {
    const seen: Message[][] = [];
    const { told, say } = await chat([answerAfter(seen, "It is on.")]);
    await say("is dark mode on?");
    expect(told.ran).toEqual([]);
    expect(seen[0]?.at(-1)).toMatchObject({ role: "user" });
    expect(JSON.stringify(seen[0])).not.toContain("dipper-note");
  });

  it("leaves a phrase sent while the agent works to the AI model, after the run", async () => {
    const { agent, faux, id, told } = await chat([
      fauxAssistantMessage("A long answer, streamed slowly."),
      fauxAssistantMessage("Done."),
    ]);
    await agent.send(SAM, id, { text: "What was net revenue last week?" });
    await agent.send(SAM, id, { text: "dark mode" });
    await agent.idle(SAM, id);
    expect(told.ran).toEqual([]);
    expect(faux.state.callCount).toBe(2);
  });

  it("lets the AI model read what a phrase did when a later message reaches it", async () => {
    const seen: Message[][] = [];
    const { faux, say } = await chat([answerAfter(seen)]);
    await say("light mode");
    await say("and what did you just do?");
    expect(faux.state.callCount).toBe(1);
    const sent = JSON.stringify(seen[0]);
    expect(sent).toContain("view.set");
    expect(sent).toContain("Switched to light mode.");
  });
});
