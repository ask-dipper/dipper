// The in-app agent asks the person before a command that sends something outside this Dipper, as
// it does before a write, and their "Allow" runs that exact call once (concept/commands.md).
import type { IssueFiler } from "@dipper/core";
import type { Message } from "@earendil-works/pi-ai";
import { fauxAssistantMessage, type FauxResponseStep } from "@earendil-works/pi-ai/providers/faux";
import { describe, expect, it, vi } from "bun:test";
import { eventually } from "../../../../scripts/test/eventually.ts";
import { sharedRepoAndCube } from "../test/fixture-hooks.ts";
import { calls, testAgent, toolTexts } from "../test/fixtures.ts";
import type { AgentEvent } from "../types.ts";

const shared = sharedRepoAndCube();

const SUPPORT = "support@dipper.dev";

const TITLE = "The chart's legend overlaps its bars";
const BODY = "Open Weekly sales with chat docked.\nThe legend covers the first bar.";

const files = (id: string, title = TITLE) =>
  calls("run_command", { command: "feedback.file", input: { title, body: BODY } }, id);

async function started(email: string, responses: FauxResponseStep[]) {
  const file = vi.fn<IssueFiler["file"]>(async () =>
    Promise.resolve({ url: "https://github.com/dipper/dipper/issues/7", number: 7 }),
  );
  const { agent } = await testAgent({
    repoDir: shared.repoDir,
    apiUrl: shared.cube.apiUrl,
    issues: { file },
    responses,
  });
  const { id } = await agent.create(email);
  const events: AgentEvent[] = [];
  const stop = await agent.watch(email, id, (event) => events.push(event));
  const asked = async (questionsId: string) => {
    await eventually(() => {
      expect(events).toContainEqual<unknown>(
        expect.objectContaining({ type: "questions", id: questionsId }),
      );
    });
  };
  const allow = async (questionsId: string) => {
    await asked(questionsId);
    await agent.answer(email, id, questionsId, [{ question: 0, picked: ["Allow"] }]);
    await agent.idle(email, id);
  };
  const close = async () => {
    await stop();
    await agent.close();
  };
  return { agent, id, events, file, asked, allow, close };
}

describe("a command that sends something out", () => {
  it("asks first, showing the issue's own text, and sends nothing until the person answers", async () => {
    const t = await started(SUPPORT, [files("call-1")]);
    await t.agent.send(SUPPORT, t.id, { text: "File feedback: the legend overlaps the bars." });
    await t.agent.idle(SUPPORT, t.id);
    await t.asked("write-call-1");
    expect(t.events).toContainEqual<unknown>(
      expect.objectContaining({
        type: "questions",
        id: "write-call-1",
        kind: "write",
        questions: [
          {
            header: "Permission",
            question: "File this issue with the Dipper team?",
            options: [
              { label: "Allow", description: `${TITLE}\n\n${BODY}\n\nGoes to Dipper's GitHub.` },
              { label: "Don't allow", description: "Don't run it." },
            ],
          },
        ],
      }),
    );
    expect(t.file).not.toHaveBeenCalled();
    await t.close();
  });

  it("runs the allowed call itself, once, from this conversation, and asks again for the same call", async () => {
    const seen: Message[][] = [];
    const t = await started(SUPPORT, [
      files("call-1"),
      (context) => {
        seen.push(context.messages);
        return files("call-2");
      },
    ]);
    await t.agent.send(SUPPORT, t.id, { text: "File feedback: the legend overlaps the bars." });
    await t.agent.idle(SUPPORT, t.id);
    await t.allow("write-call-1");
    expect(t.file).toHaveBeenCalledTimes(1);
    const [issue] = t.file.mock.calls[0] ?? [];
    expect(issue?.title).toBe(TITLE);
    expect(issue?.body).toContain(BODY);
    expect(issue?.body.split("\n")).toContain(`Conversation: ${t.id}`);
    // The AI model's one call was refused with the question, and the result came with the answer.
    expect(toolTexts(seen.at(-1) ?? [])).toHaveLength(1);
    const answer = JSON.stringify((seen.at(-1) ?? []).findLast(({ role }) => role === "user"));
    expect(answer).toContain("Allowed: File this issue with the Dipper team\\n");
    expect(answer).toContain('\\"number\\":7');
    // The same call again: the Allow covered one run, so Dipper asks again and sends nothing.
    await t.asked("write-call-2");
    expect(t.file).toHaveBeenCalledTimes(1);
    await t.close();
  });

  it("sends nothing twice when Allow arrives again, as after a retry", async () => {
    const t = await started(SUPPORT, [files("call-1"), fauxAssistantMessage("Filed.")]);
    await t.agent.send(SUPPORT, t.id, { text: "File feedback: the legend overlaps the bars." });
    await t.agent.idle(SUPPORT, t.id);
    await t.asked("write-call-1");
    const allow = async () =>
      t.agent.answer(SUPPORT, t.id, "write-call-1", [{ question: 0, picked: ["Allow"] }]);
    const outcomes = await Promise.all([allow(), allow(), allow()]);
    await t.agent.idle(SUPPORT, t.id);
    expect(outcomes.filter(({ ok }) => ok)).toHaveLength(1);
    expect(t.file).toHaveBeenCalledTimes(1);
    await t.close();
  });

  it("sends nothing when the person doesn't allow it", async () => {
    const t = await started(SUPPORT, [files("call-1"), fauxAssistantMessage("I won't file it.")]);
    await t.agent.send(SUPPORT, t.id, { text: "File feedback: the legend overlaps the bars." });
    await t.agent.idle(SUPPORT, t.id);
    await t.asked("write-call-1");
    await t.agent.answer(SUPPORT, t.id, "write-call-1", [{ question: 0, picked: ["Don't allow"] }]);
    await t.agent.idle(SUPPORT, t.id);
    expect(t.file).not.toHaveBeenCalled();
    await t.close();
  });
});
