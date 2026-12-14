// A write the person allowed that was still running when Dipper's process stopped. Its outcome is
// unknown, so Dipper never runs it again: the next answer or message settles it, and tells the AI
// model to check what it changed (concept/chat.md#asking-questions).
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { IssueFiler } from "@dipper/core";
import type { Message } from "@earendil-works/pi-ai";
import {
  fauxAssistantMessage,
  fauxToolCall,
  type FauxResponseStep,
} from "@earendil-works/pi-ai/providers/faux";
import { describe, expect, it, vi } from "bun:test";
import { eventually } from "../../../../scripts/test/eventually.ts";
import { sharedRepoAndCube } from "../test/fixture-hooks.ts";
import { answerAfter, testAgent } from "../test/fixtures.ts";
import type { AgentEvent } from "../types.ts";

const shared = sharedRepoAndCube();

const SUPPORT = "support@dipper.dev";
const BODY = "Open Weekly sales with chat docked.";

const issue = (id: string, title: string) =>
  fauxToolCall("run_command", { command: "feedback.file", input: { title, body: BODY } }, { id });

/** One turn that asks about two issues at once, so the run leaves two sets of questions open. */
const twoIssues = fauxAssistantMessage(
  [issue("call-1", "The legend overlaps"), issue("call-2", "The axis is cut off")],
  { stopReason: "toolUse" },
);

const oneIssue = fauxAssistantMessage(issue("call-1", "The legend overlaps"), {
  stopReason: "toolUse",
});

/**
 * An agent over a SQLite file whose first Allow starts a write that never finishes, then stops,
 * as a process that dies mid-write. Returns the file and the conversation to open again.
 */
async function stoppedMidWrite(first: FauxResponseStep[]) {
  const file = join(await mkdtemp(join(tmpdir(), "dipper-agent-store-")), "pi.sqlite");
  const filing = vi.fn<IssueFiler["file"]>(async () => new Promise(() => undefined));
  const { agent } = await testAgent({
    repoDir: shared.repoDir,
    apiUrl: shared.cube.apiUrl,
    file,
    issues: { file: filing },
    responses: first,
  });
  const { id } = await agent.create(SUPPORT);
  const events: AgentEvent[] = [];
  const stop = await agent.watch(SUPPORT, id, (event) => events.push(event));
  await agent.send(SUPPORT, id, { text: "File feedback about the chart." });
  await agent.idle(SUPPORT, id);
  await eventually(() => {
    expect(events).toContainEqual<unknown>(
      expect.objectContaining({ type: "questions", id: "write-call-1" }),
    );
  });
  // Not awaited: the write it starts never ends, as in a process that stopped mid-write.
  void agent.answer(SUPPORT, id, "write-call-1", [{ question: 0, picked: ["Allow"] }]);
  await eventually(() => {
    expect(filing).toHaveBeenCalledOnce();
  });
  await stop();
  await agent.close();
  return { file, id };
}

/** The agent opened again over the same file, as after a restart. */
async function restarted(file: string, responses: FauxResponseStep[]) {
  const filing = vi.fn<IssueFiler["file"]>(async () =>
    Promise.resolve({ url: "https://github.com/dipper/dipper/issues/7", number: 7 }),
  );
  const { agent } = await testAgent({
    repoDir: shared.repoDir,
    apiUrl: shared.cube.apiUrl,
    file,
    issues: { file: filing },
    responses,
  });
  return { agent, filing };
}

const lastPersonMessage = (seen: Message[][]): string =>
  JSON.stringify((seen.at(-1) ?? []).findLast((message) => message.role === "user"));

describe("a write cut off by a stopped process", () => {
  it("lets the other answers of its run reach the AI model, with a note to check, and never runs it again", async () => {
    const { file, id } = await stoppedMidWrite([twoIssues]);
    const seen: Message[][] = [];
    const { agent, filing } = await restarted(file, [answerAfter(seen)]);
    expect(
      await agent.answer(SUPPORT, id, "write-call-2", [{ question: 0, picked: ["Don't allow"] }]),
    ).toEqual({ ok: true });
    await agent.idle(SUPPORT, id);
    const sent = lastPersonMessage(seen);
    expect(sent).toContain("The person didn't allow feedback.file");
    expect(sent).toContain("may or may not have taken effect");
    expect(filing).not.toHaveBeenCalled();
    await agent.close();
  });

  it("tells the AI model with the person's next message, which the chat shows as they typed it", async () => {
    const { file, id } = await stoppedMidWrite([oneIssue]);
    const seen: Message[][] = [];
    const { agent, filing } = await restarted(file, [answerAfter(seen)]);
    await agent.send(SUPPORT, id, { text: "Did it go through?" });
    await agent.idle(SUPPORT, id);
    const sent = lastPersonMessage(seen);
    expect(sent).toContain("Did it go through?");
    expect(sent).toContain("may or may not have taken effect");
    expect(filing).not.toHaveBeenCalled();
    const history = (await agent.get(SUPPORT, id))?.history ?? [];
    expect(history.filter((item) => item.type === "person").at(-1)).toEqual({
      type: "person",
      text: "Did it go through?",
    });
    await agent.close();
  });
});
