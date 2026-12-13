// Conversations over time: private to their owner, kept across a restart, stopped by the runaway
// guard, and deleted.
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { describe, expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { eventually } from "../../../../scripts/test/eventually.ts";
import { sharedRepoAndCube } from "../test/fixture-hooks.ts";
import { testAgent, testCube } from "../test/fixtures.ts";
import { ConversationNotFound } from "../conversations/conversations.ts";
import type { AgentEvent } from "../types.ts";

const shared = sharedRepoAndCube();

const SAM = "sam@acme.com";
const MAYA = "maya@acme.com";

describe("conversations", () => {
  it("titles a conversation with tags in its first question as the tags' words", async () => {
    const { agent } = await testAgent({
      repoDir: shared.repoDir,
      apiUrl: shared.cube.apiUrl,
      responses: [],
    });
    const { id } = await agent.create(SAM);
    const text = "How was [revenue](metric:sales.net_revenue) in [By week](component:by_week)?";
    await agent.send(SAM, id, { text });
    await agent.idle(SAM, id);
    expect(await agent.list(SAM)).toMatchObject([{ title: "How was revenue in By week?" }]);
    await agent.close();
  });

  it("are listed for their owner alone, named after the first message", async () => {
    const { agent } = await testAgent({
      repoDir: shared.repoDir,
      apiUrl: shared.cube.apiUrl,
      responses: [fauxAssistantMessage("Hello.")],
    });
    const { id } = await agent.create(SAM);
    await agent.send("Sam@Acme.com", id, { text: "What sold best last week?\nAnd why?" });
    await agent.idle(SAM, id);
    expect(await agent.list(SAM)).toMatchObject([
      {
        id,
        title: "What sold best last week?",
        createdAt: "2026-11-18T14:00:00.000Z",
        updatedAt: "2026-11-18T14:00:00.000Z",
      },
    ]);
    expect(await agent.list(SAM)).toHaveLength(1);
    expect(await agent.list(MAYA)).toEqual([]);
    expect(await agent.get(MAYA, id)).toBeUndefined();
    expect(await rejectionOf(agent.send(MAYA, id, { text: "Hi" }))).toBeInstanceOf(
      ConversationNotFound,
    );
    expect(await agent.get(SAM, id)).toMatchObject({
      history: [
        { type: "person", text: "What sold best last week?\nAnd why?" },
        { type: "agent", text: "Hello." },
      ],
    });
    await agent.close();
  });

  it("are kept in the SQLite file across a restart", async () => {
    const file = join(await mkdtemp(join(tmpdir(), "dipper-agent-store-")), "pi.sqlite");
    const first = await testAgent({
      repoDir: shared.repoDir,
      apiUrl: shared.cube.apiUrl,
      file,
      responses: [fauxAssistantMessage("Net revenue was flat.")],
    });
    const { id } = await first.agent.create(SAM);
    await first.agent.send(SAM, id, { text: "How was revenue?" });
    await first.agent.idle(SAM, id);
    await first.agent.close();

    const second = await testAgent({ repoDir: shared.repoDir, apiUrl: shared.cube.apiUrl, file });
    expect(await second.agent.list(SAM)).toEqual<unknown>([
      expect.objectContaining({ id, title: "How was revenue?" }),
    ]);
    expect(await second.agent.get(SAM, id)).toMatchObject({
      history: [
        { type: "person", text: "How was revenue?" },
        { type: "agent", text: "Net revenue was flat." },
      ],
    });
    await second.agent.close();
  });

  it("are deleted: gone from the list and every lookup, as far as Pi Durable allows", async () => {
    const { agent } = await testAgent({
      repoDir: shared.repoDir,
      apiUrl: shared.cube.apiUrl,
      responses: [fauxAssistantMessage("Hi.")],
    });
    const { id } = await agent.create(SAM);
    await agent.send(SAM, id, { text: "Hello" });
    await agent.idle(SAM, id);
    expect(await agent.remove(MAYA, id)).toBe(false);
    expect(await agent.remove(SAM, id)).toBe(true);
    expect(await agent.list(SAM)).toEqual([]);
    expect(await agent.get(SAM, id)).toBeUndefined();
    expect(await agent.remove(SAM, id)).toBe(false);
    await agent.close();
  });
});

describe("abort", () => {
  it("cancels the command a tool is running", async () => {
    const held = await testCube({ hold: true });
    const { agent } = await testAgent({
      repoDir: shared.repoDir,
      apiUrl: held.apiUrl,
      responses: [
        fauxAssistantMessage(fauxToolCall("query_run", { measures: ["sales.net_revenue"] }), {
          stopReason: "toolUse",
        }),
      ],
    });
    const { id } = await agent.create(SAM);
    await agent.send(SAM, id, { text: "Revenue?" });
    await eventually(() => {
      expect(held.queries).toHaveLength(1);
    });
    await agent.abort(SAM, id);
    await eventually(() => {
      expect(held.cancelled.count).toBe(1);
    });
    await agent.close();
    held.close();
  });
});

describe("the runaway guard", () => {
  it("reports a normal finish when the last allowed turn answers the person", async () => {
    const { agent } = await testAgent({
      repoDir: shared.repoDir,
      apiUrl: shared.cube.apiUrl,
      maxTurns: 1,
      responses: [fauxAssistantMessage("Here is the answer.")],
    });
    const { id } = await agent.create(SAM);
    const events: AgentEvent[] = [];
    const stop = await agent.watch(SAM, id, (event) => events.push(event));
    await agent.send(SAM, id, { text: "Can you answer?" });
    await agent.idle(SAM, id);
    await eventually(() => {
      expect(events.at(-1)).toEqual({ type: "run_end" });
    });
    await stop();
    await agent.close();
  });

  it("stops a run after the set number of turns and says so", async () => {
    const loop = (n: number) =>
      fauxAssistantMessage(
        fauxToolCall("run_command", { command: "app.list" }, { id: `call-${String(n)}` }),
        {
          stopReason: "toolUse",
        },
      );
    const { agent } = await testAgent({
      repoDir: shared.repoDir,
      apiUrl: shared.cube.apiUrl,
      maxTurns: 3,
      responses: [loop(1), loop(2), loop(3), loop(4), loop(5)],
    });
    const { id } = await agent.create(SAM);
    const events: AgentEvent[] = [];
    const stop = await agent.watch(SAM, id, (event) => events.push(event));
    await agent.send(SAM, id, { text: "Keep going" });
    await agent.idle(SAM, id);
    await eventually(() => {
      expect(events.at(-1)).toMatchObject({ type: "run_end", stopped: "turn_limit" });
    });
    await stop();
    expect(events.filter((event) => event.type === "tool_start")).toHaveLength(3);
    await agent.close();
  });

  it("stops a run that only makes calls no tool runs", async () => {
    const bad = (n: number) =>
      fauxAssistantMessage(
        n % 2 === 0
          ? fauxToolCall("no_such_tool", {}, { id: `call-${String(n)}` })
          : fauxToolCall("query_run", { measures: 7 }, { id: `call-${String(n)}` }),
        { stopReason: "toolUse" },
      );
    const { agent, faux } = await testAgent({
      repoDir: shared.repoDir,
      apiUrl: shared.cube.apiUrl,
      maxTurns: 3,
      responses: Array.from({ length: 10 }, (_, n) => bad(n)),
    });
    const { id } = await agent.create(SAM);
    const events: AgentEvent[] = [];
    const stop = await agent.watch(SAM, id, (event) => events.push(event));
    await agent.send(SAM, id, { text: "Keep going" });
    await agent.idle(SAM, id);
    await eventually(() => {
      expect(events.at(-1)).toMatchObject({ type: "run_end", stopped: "turn_limit" });
    });
    await stop();
    expect(faux.state.callCount).toBe(3);
    await agent.close();
  });
});
