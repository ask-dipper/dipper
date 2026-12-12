// web.read asks the person before the first read from each new host in a conversation
// (concept/agent-runtime.md#untrusted-content).
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { describe, expect, it, vi } from "bun:test";
import { eventually } from "../../../../scripts/test/eventually.ts";
import { sharedRepoAndCube } from "../test/fixture-hooks.ts";
import { testAgent } from "../test/fixtures.ts";
import type { AgentEvent } from "../types.ts";

const shared = sharedRepoAndCube();

const SAM = "sam@acme.com";

const reads = (url: string, id: string) =>
  fauxAssistantMessage(
    fauxToolCall("run_command", { command: "web.read", input: { url } }, { id }),
    { stopReason: "toolUse" },
  );

describe("web.read", () => {
  it("reads from a host only once the person allows it in this conversation", async () => {
    const read = vi.fn(async (url: string) => Promise.resolve({ url, text: "Spring sale news" }));
    const { agent } = await testAgent({
      repoDir: shared.repoDir,
      apiUrl: shared.cube.apiUrl,
      web: { read },
      responses: [
        reads("https://news.example/spring", "call-1"),
        reads("https://news.example/spring", "call-2"),
        reads("https://other.example/x", "call-3"),
        fauxAssistantMessage("Read one page."),
      ],
    });
    const { id } = await agent.create(SAM);
    const events: AgentEvent[] = [];
    const stop = await agent.watch(SAM, id, (event) => events.push(event));
    await agent.send(SAM, id, { text: "What does the news say?" });
    await agent.idle(SAM, id);
    expect(read).not.toHaveBeenCalled();
    await eventually(() => {
      expect(events).toContainEqual<unknown>(
        expect.objectContaining({
          type: "questions",
          id: "host-call-1",
          questions: [
            expect.objectContaining({
              question: "Let Dipper read pages from news.example in this conversation?",
            }),
          ],
        }),
      );
    });
    expect(
      await agent.answer(SAM, id, "host-call-1", [{ question: 0, picked: ["Allow"] }]),
    ).toEqual({ ok: true });
    await agent.idle(SAM, id);
    expect(read).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledWith("https://news.example/spring", expect.any(AbortSignal));
    await eventually(() => {
      expect(events).toContainEqual<unknown>(
        expect.objectContaining({ type: "questions", id: "host-call-3" }),
      );
    });
    await stop();
    await agent.close();
  });

  it("asks nothing where no reader is set up, and says so", async () => {
    const seen: string[] = [];
    const { agent } = await testAgent({
      repoDir: shared.repoDir,
      apiUrl: shared.cube.apiUrl,
      responses: [
        reads("https://news.example/spring", "call-1"),
        (context) => {
          seen.push(JSON.stringify(context.messages.at(-1)));
          return fauxAssistantMessage("I can't read the web here.");
        },
      ],
    });
    const { id } = await agent.create(SAM);
    const events: AgentEvent[] = [];
    const stop = await agent.watch(SAM, id, (event) => events.push(event));
    await agent.send(SAM, id, { text: "What does the news say?" });
    await agent.idle(SAM, id);
    await eventually(() => {
      expect(events.at(-1)).toMatchObject({ type: "run_end" });
    });
    await stop();
    expect(events.some((event) => event.type === "questions")).toBe(false);
    expect(seen.join("")).toContain("upstream: Reading web pages isn't set up here.");
    await agent.close();
  });
});
