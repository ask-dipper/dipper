// Who may run the conversation commands, and what they and the routine commands say away from the
// web server, which holds the conversations. What they do with an agent is tested in
// packages/agent/src/chat/conversation-commands.test.ts.
import { expect, it } from "bun:test";
import { findPerson } from "../access/access.ts";
import type { ConversationDetail } from "../chat/conversation-schema.ts";
import type { Conversations } from "../chat/conversations.ts";
import type { Context } from "../command.ts";
import type { Surface } from "../calls/caller.ts";
import { commands, runCommand } from "../registry.ts";
import { offers } from "../surface.ts";
import { withRuns } from "../routines/history.ts";
import { memoryWork } from "../kernel/store.ts";
import { memoryRoutines } from "../routines/store.ts";
import type { Routine } from "../routines/schema.ts";
import { testContext } from "../test/context.ts";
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

const unexpected = (): never => {
  throw new Error("The test didn't expect this call.");
};

/** A server's conversations, which only reads this one. */
const holding = (detail: ConversationDetail): Conversations => ({
  offReason: () => undefined,
  get: async () => Promise.resolve(detail),
  list: unexpected,
  create: unexpected,
  send: unexpected,
  settled: unexpected,
  answer: unexpected,
  withdraw: unexpected,
  abort: unexpected,
  read: unexpected,
  remove: unexpected,
  invite: unexpected,
  removeMember: unexpected,
  sharing: unexpected,
  sharingChanged: unexpected,
  setApproval: unexpected,
  image: unexpected,
  approvals: unexpected,
  seesImages: unexpected,
});

const chatting = commands.filter(
  ({ name }) => name.startsWith("conversation.") || name === "routine.grant.add",
);
const errorOf = async (name: string, input: unknown, context: Context) => {
  const answer = await runCommand(name, input, context);
  return answer.ok ? undefined : answer.error;
};

it("offers no AI model a command that chats, answers, or grants, on any surface", () => {
  expect(chatting.length).toBe(22);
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

async function recurring(context: Context): Promise<string> {
  const made = await runCommand(
    "routine.create",
    { name: "Weekly", prompt: "Publish it", schedule: "0 9 * * 1" },
    context,
  );
  expect(made).toMatchObject({ ok: true });
  const [routine] = (await context.routines?.list()) ?? [];
  return routine?.id ?? "";
}
const grantsOf = async (context: Context, id: string): Promise<Routine["grants"]> =>
  (await context.routines?.get(id))?.grants ?? [];

it("adds one standing permission, for its owner alone", async () => {
  const routines = withRuns(memoryRoutines(), memoryWork());
  const context = contextOf({ routines });
  const id = await recurring(context);
  const grant = { id, command: "app.publish", input: { app: "sales" } };
  const other = contextOf({ routines }, "li@acme.com");
  expect((await errorOf("routine.grant.add", grant, other))?.code).toBe("not_found");
  // An admin can read it, but standing permission is the owner's to give.
  const admin = contextOf({ routines }, "maya@acme.com");
  expect((await errorOf("routine.grant.add", grant, admin))?.code).toBe("forbidden");
  expect(await grantsOf(context, id)).toEqual([]);

  expect(await runCommand("routine.grant.add", grant, context)).toMatchObject({ ok: true });
  expect(await runCommand("routine.grant.add", grant, context)).toMatchObject({ ok: true });
  const grants = await grantsOf(context, id);
  expect(grants.map(({ command, target }) => ({ command, target }))).toEqual([
    { command: "app.publish", target: "app:sales" },
  ]);
});

it("won't give standing permission for access, removals, or itself", async () => {
  const context = contextOf();
  const id = await recurring(context);
  const calls = ["access.edit", "app.remove", "routine.grant.add", "conversation.answer", "nope"];
  for (const command of calls) {
    const error = await errorOf(
      "routine.grant.add",
      { id, command, input: { app: "sales" } },
      context,
    );
    expect(error?.code).toBe("invalid_input");
  }
  expect(await grantsOf(context, id)).toEqual([]);
});
