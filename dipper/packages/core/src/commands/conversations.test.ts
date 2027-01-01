// Who may run the conversation commands, and what they and the routine commands say away from the
// web server, which holds the conversations. What they do with an agent is tested in
// packages/agent/src/chat/conversation-commands.test.ts.
import { expect, it } from "bun:test";
import { findPerson } from "../access/access.ts";
import type { ConversationDetail } from "../chat/conversation-schema.ts";
import type { Context } from "../command.ts";
import type { Surface } from "../calls/caller.ts";
import { commands, runCommand } from "../registry.ts";
import { offers } from "../surface.ts";
import { withRuns } from "../routines/history.ts";
import { memoryWork } from "../kernel/store.ts";
import { memoryRoutines } from "../routines/store.ts";
import { testContext } from "../test/context.ts";
import { holding } from "../test/conversations.ts";
import { ACCESS } from "../test/client-repo.ts";

function contextOf(parts: Partial<Context> = {}, email = "sam@acme.com"): Context {
  return testContext({
    person: findPerson(ACCESS, email),
    cube: { apiUrl: "http://127.0.0.1:1", secret: "test" },
    repoDir: "fixtures/client",
    routines: withRuns(memoryRoutines(), memoryWork()),
    ...parts,
  });
}

const chatting = commands.filter(({ name }) => name.startsWith("conversation."));
const errorOf = async (name: string, input: unknown, context: Context) => {
  const answer = await runCommand(name, input, context);
  return answer.ok ? undefined : answer.error;
};

it("offers no AI model a command that chats, or answers, on any surface", () => {
  expect(chatting.length).toBe(21);
  const models: Surface[] = [
    { name: "chat" },
    { name: "sandbox" },
    { name: "sandbox", within: { name: "chat" } },
    { name: "mcp", scope: "write", profile: "developer" },
    { name: "mcp", scope: "write", profile: "analyst" },
  ];
  for (const command of chatting) {
    expect(command.agent).toBe(false);
    expect(command.mcp).toBe(false);
    expect(models.filter((surface) => offers(surface, command))).toEqual([]);
  }
});

it("says it needs the running web server where there is none", async () => {
  const error = await errorOf("conversation.list", {}, contextOf());
  expect(error?.code).toBe("not_set_up");
  expect(error?.message).toContain("running web server");
});

it("leaves out the rows no answer quotes only when asked to", async () => {
  const rows = [{ "orders.count": 1 }, { "orders.count": 2 }];
  const columns = [{ name: "orders.count", title: "Orders", type: "number" as const }];
  const detail: ConversationDetail = {
    id: "1",
    title: "Orders",
    createdAt: "2026-11-06T19:00:00.000Z",
    updatedAt: "2026-11-06T19:00:00.000Z",
    unread: false,
    questions: [],
    history: [
      { type: "person", text: "Orders?" },
      {
        type: "tool_result",
        callId: "a",
        ok: true,
        query: { name: "q1", columns, rows, asOf: null },
      },
      { type: "agent", text: "[1](value:q1/0/orders.count)" },
      { type: "person", text: "Thanks" },
    ],
  };
  const context = contextOf({ conversations: holding(detail) });
  const rowsFor = async (input: object) =>
    runCommand("conversation.get", { conversation: "1", ...input }, context);
  expect(await rowsFor({})).toMatchObject({
    result: { history: [{}, { query: { rows } }, {}, {}] },
  });
  expect(await rowsFor({ quoted_rows: true })).toMatchObject({
    result: { history: [{}, { query: { rows: rows.slice(0, 1) } }, {}, {}] },
  });
});

it("refuses a personal API token and a render token", async () => {
  const token = contextOf({ surface: { name: "web", via: "token" } });
  expect((await errorOf("conversation.list", {}, token))?.code).toBe("forbidden");
  const render = contextOf({ surface: { name: "web", via: "render" } });
  expect((await errorOf("conversation.get", { conversation: "1" }, render))?.code).toBe(
    "forbidden",
  );
});

it("lets a CLI sign-in that only reads list and read, and nothing more", async () => {
  const context = contextOf({ surface: { name: "cli", via: "signin", scope: "read" } });
  expect((await errorOf("conversation.list", {}, context))?.code).toBe("not_set_up");
  const send = { conversation: "1", text: "Hi" };
  expect((await errorOf("conversation.send", send, context))?.code).toBe("forbidden");
});

it("won't save a one-off for a conversation it can't check", async () => {
  const context = contextOf();
  const error = await errorOf(
    "routine.create",
    { name: "Later", prompt: "Hi", runAt: "2026-12-01T09:00:00-05:00", conversation: "nope" },
    context,
  );
  expect(error?.code).toBe("not_set_up");
  expect(await context.routines?.list()).toEqual([]);
});
