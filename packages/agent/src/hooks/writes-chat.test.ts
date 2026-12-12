// The in-app agent asks the person before a write that takes effect straight away, and their
// "Allow" runs that exact call once (concept/commands.md, concept/chat.md#asking-questions).
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { JsonObject, Message } from "@earendil-works/pi-ai";
import { fauxAssistantMessage, type FauxResponseStep } from "@earendil-works/pi-ai/providers/faux";
import { describe, expect, it } from "bun:test";
import { eventually } from "../../../../scripts/test/eventually.ts";
import { answerAfter, calls, toolTexts } from "../test/fixtures.ts";
import { openChat, sharedCube } from "../test/fixture-hooks.ts";
import type { AgentEvent } from "../types.ts";

const cube = sharedCube();

const MAYA = "maya@acme.com";

const rename = (title: string, id: string) =>
  calls("run_command", { command: "app.set", input: { app: "weekly-sales", title } }, id);

async function started(email: string, responses: FauxResponseStep[]) {
  const chat = await openChat(cube, email, responses);
  const appFile = join(chat.repoDir, "apps", "weekly-sales", "app.yaml");
  const title = async () => /title: (.*)/.exec(await readFile(appFile, "utf8"))?.[1];
  const asked = async (questionsId: string) => {
    await eventually(() => {
      expect(chat.events).toContainEqual<unknown>(
        expect.objectContaining({ type: "questions", id: questionsId }),
      );
    });
  };
  return { ...chat, title, asked };
}

const launch = (dates: JsonObject, id: string) =>
  calls(
    "run_command",
    {
      command: "event.publish",
      input: { id: "spring-launch", type: "launch", title: "Launch", dates },
    },
    id,
  );

/** Publishes the draft of weekly sales as the AI model read it at this version. */
const publish = (id: string, version = 0) =>
  calls("run_command", { command: "app.publish", input: { app: "weekly-sales", version } }, id);

const edit = (id: string, title = "Revenue") =>
  calls(
    "run_command",
    {
      command: "app.edit",
      input: {
        app: "weekly-sales",
        ops: [{ op: "component.update", id: "rev", set: { title } }],
      },
    },
    id,
  );

const questionIds = (events: readonly AgentEvent[]) =>
  events.flatMap((each) => (each.type === "questions" ? [each.id] : []));

describe("writes the person must allow", () => {
  it("asks before a write, in Dipper's words, and writes nothing until the person answers", async () => {
    const t = await started(MAYA, [rename("Weekly revenue", "call-1")]);
    await t.agent.send(MAYA, t.id, { text: "Rename weekly sales to Weekly revenue." });
    await t.agent.idle(MAYA, t.id);
    await t.asked("write-call-1");
    expect(t.events).toContainEqual<unknown>(
      expect.objectContaining({
        type: "questions",
        id: "write-call-1",
        kind: "write",
        questions: [
          {
            header: "Permission",
            question: "Rename Weekly sales?",
            options: [
              {
                label: "Allow",
                description: 'With title "Weekly revenue". Takes effect straight away.',
              },
              { label: "Don't allow", description: "Don't run it." },
            ],
          },
        ],
      }),
    );
    expect(await t.agent.get(MAYA, t.id)).toMatchObject({
      questions: [{ id: "write-call-1", kind: "write" }],
    });
    expect(await t.title()).toBe("Weekly sales");
  });

  it("names the thing by its id when it has no title to show, with the rest of the input", async () => {
    const t = await started(MAYA, [
      launch({ start: "2026-03-05", end: "2026-03-07" }, "call-1"),
      calls(
        "run_command",
        { command: "app.publish", input: { app: "not-an-app", version: 0 } },
        "call-2",
      ),
    ]);
    await t.agent.send(MAYA, t.id, { text: "Add the spring launch." });
    await t.agent.idle(MAYA, t.id);
    await t.asked("write-call-1");
    await t.agent.answer(MAYA, t.id, "write-call-1", [{ question: 0, picked: ["Allow"] }]);
    await t.agent.idle(MAYA, t.id);
    await t.asked("write-call-2");
    const asked = t.events.flatMap((each) => (each.type === "questions" ? each.questions : []));
    expect(asked.map(({ question, options }) => [question, options[0]?.description])).toEqual([
      [
        "Publish: event.publish?",
        'With id "spring-launch", type "launch", title "Launch", dates {"start":"2026-03-05","end":"2026-03-07"}. Takes effect straight away.',
      ],
      ["Publish the app not-an-app?", "Takes effect straight away."],
    ]);
  });

  it("runs the allowed call itself, once, and tells the AI model how it went", async () => {
    const seen: Message[][] = [];
    const t = await started(MAYA, [
      rename("Weekly revenue", "call-1"),
      (context) => {
        seen.push(context.messages);
        return rename("Weekly revenue", "call-2");
      },
    ]);
    await t.agent.send(MAYA, t.id, { text: "Rename weekly sales to Weekly revenue." });
    await t.agent.idle(MAYA, t.id);
    await t.asked("write-call-1");
    expect(
      await t.agent.answer(MAYA, t.id, "write-call-1", [{ question: 0, picked: ["Allow"] }]),
    ).toEqual({ ok: true });
    // Dipper ran it by the time the answer is in, before the AI model's next turn.
    expect(await t.title()).toBe("Weekly revenue");
    await t.agent.idle(MAYA, t.id);
    const messages = seen.at(-1) ?? [];
    const answer = JSON.stringify(messages.findLast((message) => message.role === "user"));
    expect(answer).toContain("The person allowed app.set");
    expect(answer).toContain("Dipper ran that exact call once, and it worked.");
    expect(answer).toContain('<tool-result source=\\"app.set\\">');
    expect(answer).toContain('\\"title\\":\\"Weekly revenue\\"');
    // The AI model ran nothing but the describe: its one write was refused with the question.
    expect(toolTexts(messages)).toHaveLength(2);
    // The person sees their choice, and never Dipper's words to the AI model.
    const history = (await t.agent.get(MAYA, t.id))?.history ?? [];
    expect(history.find((item) => item.type === "answers")).toMatchObject({
      sets: [{ kind: "write", answers: [{ question: 0, picked: ["Allow"] }] }],
    });
    expect(JSON.stringify(history)).not.toContain("Dipper ran");
    // The page hears that something changed, so it reads again what it shows.
    expect(t.events).toContainEqual({
      type: "tool_end",
      callId: "write-call-1",
      tool: "app.set",
      ok: true,
      wrote: true,
    });
    // The same call again: the Allow covered one run, so Dipper asks again.
    await t.asked("write-call-2");
  });

  it("runs the allowed call once when Allow arrives again, as after a retry", async () => {
    const seen: Message[][] = [];
    const t = await started(MAYA, [
      launch({ start: "2026-03-05", end: "2026-03-07" }, "call-1"),
      answerAfter(seen),
    ]);
    await t.agent.send(MAYA, t.id, { text: "Add the spring launch." });
    await t.agent.idle(MAYA, t.id);
    await t.asked("write-call-1");
    const allow = async () =>
      t.agent.answer(MAYA, t.id, "write-call-1", [{ question: 0, picked: ["Allow"] }]);
    const outcomes = await Promise.all([allow(), allow()]);
    expect(await allow()).toMatchObject({ ok: false, closed: true });
    await t.agent.idle(MAYA, t.id);
    expect(outcomes.filter(({ ok }) => ok)).toHaveLength(1);
    // A second run of event.publish would fail, since the event is already there.
    const answers = (seen.at(-1) ?? []).filter((message) => message.role === "user").slice(1);
    expect(answers).toHaveLength(1);
    expect(JSON.stringify(answers)).toContain("and it worked");
    const events = await readFile(join(t.repoDir, "events.yaml"), "utf8");
    expect(events.match(/id: spring-launch/g)).toHaveLength(1);
  });

  it("asks again for a call that differs from the one the person allowed", async () => {
    const t = await started(MAYA, [
      launch({ start: "2026-03-05", end: "2026-03-07" }, "call-1"),
      launch({ start: "2026-03-05", end: "2026-03-08" }, "call-2"),
    ]);
    await t.agent.send(MAYA, t.id, { text: "Add the spring launch." });
    await t.agent.idle(MAYA, t.id);
    await t.asked("write-call-1");
    await t.agent.answer(MAYA, t.id, "write-call-1", [{ question: 0, picked: ["Allow"] }]);
    await t.agent.idle(MAYA, t.id);
    await t.asked("write-call-2");
    // Only the input the person saw ran.
    const events = await readFile(join(t.repoDir, "events.yaml"), "utf8");
    expect(events).toContain("2026-03-07");
    expect(events).not.toContain("2026-03-08");
  });

  it("runs nothing when the person sends a message instead of answering", async () => {
    const t = await started(MAYA, [
      rename("Weekly revenue", "call-1"),
      fauxAssistantMessage("All right."),
    ]);
    await t.agent.send(MAYA, t.id, { text: "Rename weekly sales to Weekly revenue." });
    await t.agent.idle(MAYA, t.id);
    await t.asked("write-call-1");
    await t.agent.send(MAYA, t.id, { text: "Never mind." });
    await t.agent.idle(MAYA, t.id);
    // The question closed with the message, so an Allow that arrives late runs nothing.
    expect(
      await t.agent.answer(MAYA, t.id, "write-call-1", [{ question: 0, picked: ["Allow"] }]),
    ).toMatchObject({ ok: false, closed: true });
    expect(await t.title()).toBe("Weekly sales");
  });

  it("tells the AI model when the allowed call fails, without running it again", async () => {
    const seen: Message[][] = [];
    const input = { app: "weekly-sales", commit: "0123abc", replace: true, version: 0 };
    const t = await started(MAYA, [
      calls("run_command", { command: "app.restore_version", input }, "call-1"),
      answerAfter(seen),
    ]);
    await t.agent.send(MAYA, t.id, { text: "Put the old version back." });
    await t.agent.idle(MAYA, t.id);
    await t.asked("write-call-1");
    expect(
      await t.agent.answer(MAYA, t.id, "write-call-1", [{ question: 0, picked: ["Allow"] }]),
    ).toEqual({ ok: true });
    await t.agent.idle(MAYA, t.id);
    const answer = JSON.stringify((seen.at(-1) ?? []).findLast(({ role }) => role === "user"));
    expect(answer).toContain("Dipper ran that exact call once, and it failed.");
    expect(t.events).toContainEqual<unknown>(
      expect.objectContaining({ type: "tool_end", callId: "write-call-1", ok: false }),
    );
  });

  it("runs a change to an app's draft without asking", async () => {
    const seen: Message[][] = [];
    const t = await started(MAYA, [edit("call-1"), answerAfter(seen)]);
    await t.agent.send(MAYA, t.id, { text: "Call the revenue number Revenue." });
    await t.agent.idle(MAYA, t.id);
    expect(questionIds(t.events)).toEqual([]);
    const result = toolTexts(seen.at(-1) ?? []).at(-1);
    expect(result).toContain('<tool-result source="app.edit">');
    expect(result).toContain("Revenue");
    // The chat hears that the command changed something, so the open app reads its draft again.
    await eventually(() => {
      expect(t.events).toContainEqual<unknown>(
        expect.objectContaining({ type: "tool_end", tool: "app.edit", ok: true, wrote: true }),
      );
    });
  });

  it("asks before a restore that discards the draft's changes", async () => {
    const input = { app: "weekly-sales", commit: "0123abc", replace: true, version: 0 };
    const t = await started(MAYA, [
      calls("run_command", { command: "app.restore_version", input }, "call-1"),
    ]);
    await t.agent.send(MAYA, t.id, { text: "Put the old version back." });
    await t.agent.idle(MAYA, t.id);
    await t.asked("write-call-1");
    expect(t.events).toContainEqual<unknown>(
      expect.objectContaining({
        id: "write-call-1",
        questions: [
          expect.objectContaining({
            question: "Discard the draft's changes and restore an earlier version of Weekly sales?",
            options: [
              expect.objectContaining({
                description: 'With commit "0123abc". Takes effect straight away.',
              }),
              expect.anything(),
            ],
          }),
        ],
      }),
    );
  });

  it("says what the draft changes before a publish, and publishes nothing when the publish is refused", async () => {
    const seen: Message[][] = [];
    const t = await started(MAYA, [edit("call-1"), publish("call-2", 1), answerAfter(seen)]);
    await t.agent.send(MAYA, t.id, { text: "Call the revenue number Revenue, and publish." });
    await t.agent.idle(MAYA, t.id);
    await t.asked("write-call-2");
    // The question says what the draft changed at the version named.
    const asked = t.events.flatMap((each) => (each.type === "questions" ? each.questions : []));
    expect(asked.map(({ question, options }) => [question, options[0]?.description])).toEqual([
      ["Publish Weekly sales?", "Change Revenue. Takes effect straight away."],
    ]);
    const before = await readFile(join(t.repoDir, "apps", "weekly-sales", "app.yaml"), "utf8");
    await t.agent.answer(MAYA, t.id, "write-call-2", [{ question: 0, picked: ["Allow"] }]);
    await t.agent.idle(MAYA, t.id);
    // The test Cube lacks the app's metrics, so the publish Dipper ran was refused.
    const answer = JSON.stringify((seen.at(-1) ?? []).findLast(({ role }) => role === "user"));
    expect(answer).toContain("Dipper ran that exact call once, and it failed.");
    expect(answer).toContain("invalid_input: The draft can't be published");
    expect(await readFile(join(t.repoDir, "apps", "weekly-sales", "app.yaml"), "utf8")).toBe(
      before,
    );
  });

  it("refuses a publish that doesn't name the draft's version, without asking", async () => {
    const seen: Message[][] = [];
    const unread = { command: "app.publish", input: { app: "weekly-sales" } };
    const t = await started(MAYA, [calls("run_command", unread, "call-1"), answerAfter(seen)]);
    await t.agent.send(MAYA, t.id, { text: "Publish weekly sales." });
    await t.agent.idle(MAYA, t.id);
    expect(questionIds(t.events)).toEqual([]);
    expect(toolTexts(seen.at(-1) ?? []).at(-1)).toContain("Publish needs the draft's version.");
  });

  it.each([
    { command: "app.discard", input: { app: "weekly-sales" } },
    {
      command: "app.restore_version",
      input: { app: "weekly-sales", commit: "0123abc", replace: true },
    },
  ])("refuses $command without the draft's version, without asking", async (unread) => {
    const seen: Message[][] = [];
    const t = await started(MAYA, [calls("run_command", unread, "call-1"), answerAfter(seen)]);
    await t.agent.send(MAYA, t.id, { text: "Throw the weekly sales draft away." });
    await t.agent.idle(MAYA, t.id);
    expect(questionIds(t.events)).toEqual([]);
    const refused = toolTexts(seen.at(-1) ?? []).at(-1);
    expect(refused).toContain("needs the draft's version");
    expect(refused).toContain(`run ${unread.command} with that version`);
  });

  it("says what a discard throws away, and keeps a draft that changed after the question", async () => {
    const seen: Message[][] = [];
    const discard = { command: "app.discard", input: { app: "weekly-sales", version: 1 } };
    const t = await started(MAYA, [
      edit("call-1"),
      calls("run_command", discard, "call-2"),
      // The draft changes from another conversation, which reads the apps' rules first, before
      // the person answers.
      calls("run_command", { command: "command.describe", input: { name: "app.edit" } }, "rules"),
      edit("call-3", "Net revenue"),
      fauxAssistantMessage("Changed."),
      answerAfter(seen),
    ]);
    await t.agent.send(MAYA, t.id, { text: "Call the revenue number Revenue. No, discard it." });
    await t.agent.idle(MAYA, t.id);
    await t.asked("write-call-2");
    const asked = t.events.flatMap((each) => (each.type === "questions" ? each.questions : []));
    expect(asked[0]?.options[0]?.description).toContain("Throws away these changes:");
    const other = await t.agent.create(MAYA, { title: "Another chat" });
    await t.agent.send(MAYA, other.id, { text: "Call the revenue number Net revenue." });
    await t.agent.idle(MAYA, other.id);
    await t.agent.answer(MAYA, t.id, "write-call-2", [{ question: 0, picked: ["Allow"] }]);
    await t.agent.idle(MAYA, t.id);
    const answer = JSON.stringify((seen.at(-1) ?? []).findLast(({ role }) => role === "user"));
    expect(answer).toContain("Dipper ran that exact call once, and it failed.");
    expect(answer).toContain("conflict");
    expect(answer).not.toContain('"result":{"app":"weekly-sales"}');
  });

  it("writes nothing when the person doesn't allow it, and tells the AI model not to retry", async () => {
    const seen: Message[][] = [];
    const t = await started(MAYA, [rename("Weekly revenue", "call-1"), answerAfter(seen)]);
    await t.agent.send(MAYA, t.id, { text: "Rename weekly sales to Weekly revenue." });
    await t.agent.idle(MAYA, t.id);
    await t.asked("write-call-1");
    await t.agent.answer(MAYA, t.id, "write-call-1", [{ question: 0, picked: ["Don't allow"] }]);
    await t.agent.idle(MAYA, t.id);
    expect(await t.title()).toBe("Weekly sales");
    const user = (seen.at(-1) ?? []).findLast((message) => message.role === "user");
    expect(JSON.stringify(user)).toContain(
      'The person didn\'t allow app.set with {\\"app\\":\\"weekly-sales\\",\\"title\\":\\"Weekly revenue\\"}. Don\'t run it or try another way.',
    );
    expect(
      (await t.agent.get(MAYA, t.id))?.history.find((item) => item.type === "answers"),
    ).toMatchObject({
      type: "answers",
      sets: [{ kind: "write", answers: [{ question: 0, picked: ["Don't allow"] }] }],
    });
  });
});
