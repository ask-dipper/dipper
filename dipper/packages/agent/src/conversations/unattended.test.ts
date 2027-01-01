// A turn Dipper starts for a routine only reads (concept/routines.md#an-ai-routine-only-reads).
import {
  chatSandbox,
  fixtureRepo,
  memoryJobs,
  runCommand,
  type ScriptStep,
  type WebReader,
} from "@dipper/core";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import type { FauxResponseStep } from "@earendil-works/pi-ai/providers/faux";
import { expect, it } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import Type from "typebox";
import { MAYA, open, Sent, Waited } from "../test/conversation.ts";
import type { CommandRun } from "../types.ts";

const Made = Type.Object({ id: Type.String(), conversation: Type.String() });
const RETITLE = { app: "weekly-sales", title: "Sales by week" };
const URL = "https://example.com/prices";

const calls = (command: string, input: Parameters<typeof fauxToolCall>[1][string]) =>
  fauxAssistantMessage(fauxToolCall("run_command", { command, input }), { stopReason: "toolUse" });

const describes = (name: string) => calls("command.describe", { name });

const page: WebReader = {
  read: async (url) => Promise.resolve({ url, text: "Prices went up." }),
};

/** Maya's weekly routine, over an agent that answers with these. */
async function routine(responses: FauxResponseStep[], steps: readonly ScriptStep[] = []) {
  const ran: CommandRun[] = [];
  const session = await open({
    responses,
    web: page,
    repoDir: await fixtureRepo(),
    ports: { work: memoryJobs(), sandbox: chatSandbox(steps) },
    onCommand: (run) => {
      ran.push(run);
    },
  });
  const made = await session.run(
    "routine.create",
    { name: "Weekly check", schedule: "0 9 * * 1", prompt: "Check last week's sales." },
    Made,
  );
  const start = async () => {
    expect(await runCommand("routine.run", { id: made.id }, session.context)).toMatchObject({
      ok: true,
    });
    await session.agent.idle(MAYA, made.conversation);
  };
  const outcomes = (name: string) =>
    ran.flatMap(({ command, envelope }) => (command === name ? [envelope] : []));
  const asked = async () => (await session.agent.get(MAYA, made.conversation))?.questions ?? [];
  return { ...session, ...made, ran, start, outcomes, asked };
}

it.each([
  ["a change", "app.set", RETITLE],
  ["a draft", "app.workbook.edit", { app: "weekly-sales", ops: [] }],
  ["a web page", "web.read", { url: URL }],
] as const)("refuses %s without asking", async (_what, command, input) => {
  const t = await routine([
    describes(command),
    calls(command, input),
    fauxAssistantMessage("I couldn't."),
  ]);
  await t.start();
  expect(await t.asked()).toEqual([]);
  expect(t.outcomes(command).filter(({ ok }) => ok)).toEqual([]);
});

it("refuses the same from a script, which runs no change and asks nothing", async () => {
  const t = await routine(
    [describes("code.run"), calls("code.run", { code: "pass" }), fauxAssistantMessage("No.")],
    [
      { command: "app.set", input: RETITLE },
      { command: "web.read", input: { url: URL } },
    ],
  );
  await t.start();
  expect(await t.asked()).toEqual([]);
  expect(t.outcomes("code.run")).toMatchObject([{ ok: true }]);
  const app = await runCommand("app.get", { app: RETITLE.app }, t.context);
  expect(JSON.stringify(app)).not.toContain(RETITLE.title);
});

it("asks a person who replies in the routine's chat as in any chat", async () => {
  const t = await routine([
    fauxAssistantMessage("Checked."),
    describes("app.set"),
    calls("app.set", RETITLE),
  ]);
  await t.start();
  await t.run("conversation.send", { conversation: t.conversation, text: "Rename it." }, Sent);
  await t.run("conversation.wait", { conversation: t.conversation }, Waited);
  expect(await t.asked()).toMatchObject([{ kind: "write" }]);
});

it("closes a permission question an earlier run left waiting, and runs nothing", async () => {
  const file = join(await mkdtemp(join(tmpdir(), "dipper-unattended-")), "agent.db");
  const options = [
    { label: "A", description: "a" },
    { label: "B", description: "b" },
  ];
  const questions = [{ header: "H", question: "Which?", options }];
  const ask = fauxAssistantMessage(fauxToolCall("ask", { questions }), { stopReason: "toolUse" });
  const repoDir = await fixtureRepo();
  const work = memoryJobs();
  const first = await open({ responses: [ask], file, repoDir, ports: { work } });
  const input = { name: "Weekly", schedule: "0 9 * * 1", prompt: "Check sales." };
  const made = await first.run("routine.create", input, Made);
  await runCommand("routine.run", { id: made.id }, first.context);
  await first.agent.idle(MAYA, made.conversation);
  expect((await first.agent.get(MAYA, made.conversation))?.questions).toHaveLength(1);
  await first.agent.close();

  // Only an earlier Dipper could leave a permission question on a run, so one is made from this.
  const db = new DatabaseSync(file);
  db.exec(
    `update document_revisions set content = replace(content, '"kind":"ask"', '"kind":"write"')`,
  );
  db.close();

  const ran: CommandRun[] = [];
  const onCommand = (run: CommandRun) => ran.push(run);
  const second = await open({ responses: [], file, repoDir, ports: { work }, onCommand });
  expect((await second.agent.get(MAYA, made.conversation))?.questions).toEqual([]);
  expect(ran).toEqual([]);
});
