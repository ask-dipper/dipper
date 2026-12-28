// The chat of a routine the workspace owns (concept/routines.md#a-routine-the-workspace-owns): whoever
// looks after the routine reads it, answers what it asks as the routine, and writes as themselves.
import { fixtureRepo, memoryWork, runCommand } from "@dipper/core";
import { expect, it } from "bun:test";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import type { FauxResponseStep } from "@earendil-works/pi-ai/providers/faux";
import Type from "typebox";
import { Value } from "typebox/value";
import type { CommandRun } from "../types.ts";
import { MAYA, open, SAM } from "../test/conversation.ts";

const DEV = "dev@acme.com";
const Who = Type.Object({ role: Type.String(), admin: Type.Boolean() });
const Made = Type.Object({ id: Type.String(), conversation: Type.String() });
const RETITLE = { app: "weekly-sales", title: "Sales by week" };

const calls = (command: string, input: Record<string, string> = {}) =>
  fauxAssistantMessage(fauxToolCall("run_command", { command, input }), { stopReason: "toolUse" });

/** Dev's routine, which the workspace owns now, over an agent that answers with these. */
async function routineChat(responses: FauxResponseStep[]) {
  const ran: CommandRun[] = [];
  const session = await open({
    responses,
    repoDir: await fixtureRepo(),
    ports: { work: memoryWork() },
    onCommand: (run) => {
      ran.push(run);
    },
  });
  const as = async (email: string, name: string, input: object) =>
    runCommand(name, input, await session.as(email));
  const view = async (name: string, input: object) => {
    const reply = await as(DEV, name, input);
    return Value.Parse(Made, reply.ok ? reply.result : reply);
  };
  const { id } = await view("routine.create", {
    ...{ name: "Weekly check", schedule: "0 9 * * 1", prompt: "Check last week's sales." },
  });
  const moved = await view("routine.transfer", { id, role: "editor", groups: ["finance"] });
  const chat = moved.conversation;
  const start = async () => {
    expect(await as(MAYA, "routine.run", { id })).toMatchObject({ ok: true });
    await session.agent.idle(MAYA, chat);
  };
  return {
    ...session,
    ran,
    as,
    id,
    chat,
    start,
    detail: async (email: string) => session.agent.get(email, chat),
  };
}

it("is in the list of whoever looks after the routine, and nobody else's", async () => {
  const { agent, chat, detail, as } = await routineChat([]);
  const listed = async (email: string) => (await agent.list(email)).some(({ id }) => id === chat);
  expect(await Promise.all([DEV, MAYA, SAM].map(listed))).toEqual([true, true, false]);
  expect(await detail(SAM)).toBeUndefined();
  // They run it as its owner would, inviting people included.
  expect((await detail(MAYA))?.sharing).toMatchObject({ you: MAYA, runs: true });
  expect(
    await as(MAYA, "conversation.invite", { conversation: chat, people: [SAM] }),
  ).toMatchObject({ ok: true });
  expect((await detail(SAM))?.sharing?.runs).toBeUndefined();
});

it("runs its own turns as the routine, and a reply as whoever wrote it", async () => {
  const t = await routineChat([
    calls("whoami"),
    fauxAssistantMessage("Checked."),
    calls("whoami"),
    fauxAssistantMessage("Hi."),
  ]);
  await t.start();
  await t.agent.send(MAYA, t.chat, { text: "Who am I?" });
  await t.agent.idle(MAYA, t.chat);
  const who = t.ran.flatMap(({ command, envelope }) =>
    command === "whoami" && envelope.ok ? [Value.Parse(Who, envelope.result).admin] : [],
  );
  expect(who).toEqual([false, true]);
});

const asked = async ({ detail }: Awaited<ReturnType<typeof routineChat>>, email: string) =>
  (await detail(email))?.questions ?? [];

it("lets anyone who looks after it answer, once, and goes on as the routine", async () => {
  const t = await routineChat([
    calls("command.describe", { name: "app.set" }),
    calls("app.set", RETITLE),
    calls("whoami"),
    fauxAssistantMessage("Done."),
  ]);
  await t.start();
  const questions = await asked(t, MAYA);
  // The card is theirs to answer, whichever of them looks.
  expect(questions).toMatchObject([{ kind: "write", by: MAYA }]);
  expect(await asked(t, DEV)).toMatchObject([{ by: DEV }]);
  const answer = { conversation: t.chat, questionsId: String(questions[0]?.id) };
  const allow = { ...answer, answers: [{ question: 0, picked: ["Allow once"] }] };
  expect(await t.as(SAM, "conversation.answer", allow)).toMatchObject({ ok: false });
  const allowed = await t.as(MAYA, "conversation.answer", allow);
  expect(allowed).toMatchObject({ ok: true });
  await t.agent.idle(MAYA, t.chat);
  expect(t.ran.filter(({ command }) => command === "app.set")).toMatchObject([
    { envelope: { ok: true } },
  ]);
  expect(t.ran.at(-1)).toMatchObject({
    command: "whoami",
    envelope: { ok: true, result: { admin: false } },
  });
  const history = (await t.detail(DEV))?.history ?? [];
  expect(history.filter(({ type }) => type === "answers")).toMatchObject([{ by: MAYA }]);
  expect(await t.as(DEV, "conversation.answer", allow)).toMatchObject({ ok: false });
});
