// The in-app agent asks the person before a write that takes effect straight away, and their
// "Allow" runs that exact call once (concept/commands.md, concept/chat.md#asking-questions).
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { JsonObject, Message } from "@earendil-works/pi-ai";
import { fauxAssistantMessage, type FauxResponseStep } from "@earendil-works/pi-ai/providers/faux";
import { grantTargetOf, memoryRoutines, type Decided, type Routine } from "@dipper/core";
import { describe, expect, it, vi } from "bun:test";
import { eventually } from "../../../../scripts/test/eventually.ts";
import type { ApprovalMode } from "../browser.ts";
import { answerAfter, calls, questionsIn, toolTexts } from "../test/fixtures.ts";
import { openChat, sharedCube } from "../test/fixture-hooks.ts";
import type { AgentEvent } from "../types.ts";
import { jevJudge, type Judge, type Verdict } from "./judge.ts";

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

const DEV = "dev@acme.com";
const YES: Verdict = {
  allow: true,
  probabilities: { wanted: 0.98, target: 0.98, standing: 0.98 },
};
const ASKED = "Rename weekly sales to Weekly revenue.";

const describes = (id: string) =>
  calls(
    "run_command",
    { command: "app.set", input: { app: "products", description: "Revenue by week" } },
    id,
  );

/** A chat in this approval mode, with a judge that says yes unless a test says otherwise. */
async function inMode(
  approval: ApprovalMode,
  email: string,
  responses: FauxResponseStep[],
  options: Omit<NonNullable<Parameters<typeof openChat>[3]>, "approval" | "judge"> & {
    readonly judge?: Judge;
  } = {},
) {
  const judge = vi.fn<Judge>(options.judge ?? (async () => Promise.resolve(YES)));
  const chat = await openChat(cube, email, responses, { ...options, judge, approval });
  const appFile = join(chat.repoDir, "apps", "weekly-sales", "app.yaml");
  const title = async () => /title: (.*)/.exec(await readFile(appFile, "utf8"))?.[1];
  const say = async (text: string) => {
    await chat.agent.send(email, chat.id, { text });
    await chat.agent.idle(email, chat.id);
  };
  /** Waits for exactly these questions to have been asked, and no others. */
  const asked = async (ids: readonly string[]) => {
    await eventually(() => {
      expect(questionIds(chat.events)).toEqual([...ids]);
    });
  };
  const unasked = () => chat.events.filter(({ type }) => type === "unasked");
  return { ...chat, judge, title, say, asked, unasked };
}

/** A recurring routine of Maya's in the conversation, allowed to change weekly sales' settings. */
function weeklyRoutine(conversation: string): Omit<Routine, "lastRun" | "spendUsd"> {
  const granted = grantTargetOf("app.set", { app: "weekly-sales", title: "Weekly revenue" });
  if (granted === undefined) {
    throw new Error("app.set can be granted to a routine.");
  }
  return {
    id: "r-rec",
    owner: MAYA,
    name: "Weekly rename",
    kind: "recurring",
    schedule: "0 9 * * *",
    runAt: null,
    prompt: "Rename weekly sales.",
    skill: null,
    skillInputs: {},
    delivery: "always",
    conversation,
    grants: [{ id: "g-1", command: "app.set", ...granted, grantedAt: "2026-11-18T13:00:00.000Z" }],
    state: "active",
    pausedReason: null,
    createdAt: "2026-11-18T13:00:00.000Z",
    updatedAt: "2026-11-18T13:00:00.000Z",
  };
}

describe("a conversation's approval mode", () => {
  it("Manual asks about every write, without the judge", async () => {
    const t = await inMode("manual", MAYA, [rename("Weekly revenue", "call-1")]);
    await t.say(ASKED);
    await t.asked(["write-call-1"]);
    expect(t.judge).not.toHaveBeenCalled();
    expect(await t.title()).toBe("Weekly sales");
    expect(await t.agent.get(MAYA, t.id)).toMatchObject({ approval: "manual" });
  });

  it("Approve all runs a write that may run unasked, without the judge, and says so", async () => {
    const line = "Ran in Approve all: Rename Weekly sales";
    const t = await inMode("all", MAYA, [
      rename("Weekly revenue", "call-1"),
      fauxAssistantMessage("Done."),
    ]);
    await t.say("What is weekly sales called?");
    expect(questionsIn(t.events)).toEqual([]);
    expect(t.judge).not.toHaveBeenCalled();
    expect(await t.title()).toBe("Weekly revenue");
    await eventually(() => {
      expect(t.events).toContainEqual({ type: "unasked", callId: "call-1", text: line });
    });
    const detail = await t.agent.get(MAYA, t.id);
    expect(detail).toMatchObject({ approval: "all" });
    expect(detail?.history).toContainEqual({
      type: "tool",
      callId: "call-1",
      tool: "app.set",
      unasked: line,
    });
  });

  it("Approve all still asks about a write that never runs unasked", async () => {
    const remove = calls(
      "run_command",
      { command: "source.data.remove", input: { source: "bigquery", connection: "vendor" } },
      "call-1",
    );
    const t = await inMode("all", DEV, [remove]);
    await t.say("Delete the data bigquery.vendor loaded.");
    await t.asked(["write-call-1"]);
    expect(t.judge).not.toHaveBeenCalled();
    expect(t.unasked()).toEqual([]);
  });

  it("keeps an open question open when the mode changes, and Approve all runs the next write after a card answer", async () => {
    const t = await inMode("manual", MAYA, [
      rename("Weekly revenue", "call-1"),
      rename("Revenue, weekly", "call-2"),
      fauxAssistantMessage("Done."),
    ]);
    await t.say(ASKED);
    await t.asked(["write-call-1"]);
    await t.agent.setApproval(MAYA, t.id, "all");
    expect(await t.agent.get(MAYA, t.id)).toMatchObject({
      approval: "all",
      questions: [{ id: "write-call-1" }],
    });
    expect(await t.title()).toBe("Weekly sales");
    await t.agent.answer(MAYA, t.id, "write-call-1", [{ question: 0, picked: ["Don't allow"] }]);
    await t.agent.idle(MAYA, t.id);
    // The turn began with an answer on a card, which Auto would not read past. Approve all reads nothing.
    expect(await t.title()).toBe("Revenue, weekly");
    expect(questionIds(t.events)).toEqual(["write-call-1"]);
    expect(t.judge).not.toHaveBeenCalled();
  });

  it("Auto asks, without the judge, about a write that never runs unasked", async () => {
    const group = { op: "group.create", group: "brand", description: "Brand team", people: [MAYA] };
    const t = await inMode("auto", MAYA, [
      calls("run_command", { command: "access.edit", input: { ops: [group] } }, "call-1"),
    ]);
    await t.say("Add a Brand group with me in it.");
    await t.asked(["write-call-1"]);
    expect(t.judge).not.toHaveBeenCalled();
  });

  it("Auto asks, without the judge, in a turn that began with a refusal", async () => {
    const t = await inMode(
      "auto",
      MAYA,
      [rename("Weekly revenue", "call-1"), rename("Revenue, weekly", "call-2")],
      { judge: async () => Promise.resolve({ allow: false }) },
    );
    await t.say(ASKED);
    await t.asked(["write-call-1"]);
    t.judge.mockResolvedValue(YES);
    await t.agent.answer(MAYA, t.id, "write-call-1", [{ question: 0, picked: ["Don't allow"] }]);
    await t.agent.idle(MAYA, t.id);
    await t.asked(["write-call-1", "write-call-2"]);
    expect(t.judge).toHaveBeenCalledOnce();
    expect(await t.title()).toBe("Weekly sales");
  });

  it("Auto asks when the decision model times out", async () => {
    const decide = vi.fn(async (): Promise<Decided> =>
      Promise.resolve({ ok: false, reason: "timeout" }),
    );
    const report = vi.fn<(error: unknown) => void>();
    const t = await inMode("auto", MAYA, [rename("Weekly revenue", "call-1")], {
      judge: jevJudge(decide, report),
    });
    await t.say(ASKED);
    await t.asked(["write-call-1"]);
    expect(decide).toHaveBeenCalledOnce();
    expect(report).toHaveBeenCalledOnce();
    expect(await t.title()).toBe("Weekly sales");
    expect(t.unasked()).toEqual([]);
  });

  it("asks when the person moved to Manual while the judge was deciding", async () => {
    const deciding = Promise.withResolvers<Verdict>();
    const t = await inMode("auto", MAYA, [rename("Weekly revenue", "call-1")], {
      judge: async () => deciding.promise,
    });
    await t.agent.send(MAYA, t.id, { text: ASKED });
    await eventually(() => {
      expect(t.judge).toHaveBeenCalledOnce();
    });
    await t.agent.setApproval(MAYA, t.id, "manual");
    deciding.resolve(YES);
    await t.agent.idle(MAYA, t.id);
    await t.asked(["write-call-1"]);
    expect(await t.title()).toBe("Weekly sales");
    expect(t.unasked()).toEqual([]);
  });

  it.each<ApprovalMode>(["auto", "all"])(
    "in a recurring routine's conversation in %s, a granted write runs and any other asks",
    async (approval) => {
      const routines = memoryRoutines();
      const t = await inMode(
        approval,
        MAYA,
        [rename("Weekly revenue", "call-1"), describes("call-2")],
        {
          routines,
        },
      );
      await routines.create(weeklyRoutine(t.id));
      await t.say("Rename weekly sales to Weekly revenue, and describe Product performance.");
      await t.asked(["write-call-2"]);
      expect(await t.title()).toBe("Weekly revenue");
      expect(t.judge).not.toHaveBeenCalled();
      expect(t.unasked()).toEqual([]);
    },
  );
});
