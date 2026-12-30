// A function that changes another tool, in chat (concept/connections.md#making-changes): the person
// is asked once, and it then runs unasked until its code changes. The function makes an order and
// then a line on it, which needs the order's ID.
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  callLine,
  doneLine,
  fakeSandbox,
  fixtureRepo,
  memoryStores,
  runCommand,
  type Context,
} from "@dipper/core";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { beforeEach, expect, it } from "bun:test";
import Type from "typebox";
import { MAYA, open, SAM } from "../test/conversation.ts";

type Connection = NonNullable<Awaited<ReturnType<Connections["get"]>>>;
type Connections = NonNullable<Context["connections"]>;

const NAME = "workspace.order";
const UNTIL = "Allow until its code changes";
const SOURCE = `"""Orders mugs."""
import dipper

def run():
    order = dipper.http("shop").post("/orders", json={"sku": "mug"})
    dipper.http("shop").post(f"/orders/{order.json()['id']}/lines")
`;
const SHOP: Connection = {
  id: "shop",
  title: "Shop",
  url: "https://api.shop.example",
  header: "Authorization: Bearer {key}",
  changes: true,
  reads: [],
  users: { people: [SAM], groups: [] },
  savedBy: MAYA,
  savedAt: "2026-11-01T00:00:00.000Z",
};

/** The paths the shop was asked for, and how it answers a line. */
let sent: string[];
let line: () => number;
/** Whether the function never ends. */
let hangs: boolean;
let repoDir: string;

beforeEach(async () => {
  sent = [];
  line = () => 201;
  hangs = false;
  repoDir = await fixtureRepo();
  await mkdir(join(repoDir, "functions"), { recursive: true });
  await publish(SOURCE);
});

const unused = async (): Promise<never> => Promise.reject(new Error("Not used here."));
const connections: Connections = {
  list: async () => Promise.resolve({ connections: [SHOP], unreadable: [] }),
  get: async () => Promise.resolve(SHOP),
  ...{ save: unused, remove: unused, share: unused },
  read: async () => Promise.resolve(undefined),
  change: async ({ path }) => {
    sent.push(path);
    const status = path === "/orders" ? 201 : line();
    return Promise.resolve({ status, headers: {}, text: '{"id":"A7"}' });
  },
};

const DONE = { summary: "Ordered.", warnings: [], values: {}, tables: {}, cut: [], problem: null };
/** Plays the function: it stops at the order's ID in a dry run, and else uses it. */
const sandbox = fakeSandbox(async (side) => {
  await side.read();
  if (hangs) {
    await new Promise(() => undefined);
  }
  const post = async (path: string): Promise<string> => {
    side.write(callLine("connection.request", { connection: "shop", method: "POST", path }));
    return (await side.read()) ?? "";
  };
  const waits = (await post("/orders")).includes('"held":true');
  const refused = !waits && (await post("/orders/A7/lines")).includes('"ok":false');
  side.write(
    doneLine(refused ? { error: "Failed" } : { answer: JSON.stringify({ ...DONE, waits }) }),
  );
});

const Shown = Type.Object({ changes: Type.Object({ code: Type.String() }) });
const ports = { connections, sandbox };

const publish = async (source: string): Promise<void> =>
  writeFile(join(repoDir, "functions", "order.py"), source);

/** What function.run names the code that is published now. */
async function codeNow(): Promise<string> {
  const { run } = await open({ repoDir, ports });
  return (await run("function.run", { name: NAME }, Shown)).changes.code;
}

/** A change to a setting, which Auto may make unasked when the person asked for it. */
const quietHours = fauxAssistantMessage(
  fauxToolCall("run_command", {
    command: "settings.set",
    input: { settings: { "alerts.quiet.start": "22:00", "alerts.quiet.end": "06:00" } },
  }),
  { stopReason: "toolUse" },
);

/**
 * Chats in which the agent runs function.apply once, with each of these inputs in turn, and then
 * sets the quiet hours where it says so.
 */
async function chats(...inputs: { code: string; limit?: number; thenHours?: boolean }[]) {
  /** What the person had asked for, each time Auto was consulted about a change. */
  const judged: string[] = [];
  /** All that the AI model has read as it says it is done. */
  let read = "";
  const done = (context: unknown) => {
    read = JSON.stringify(context);
    return fauxAssistantMessage("Done.");
  };
  const command = (name: string, input: Readonly<Record<string, string | number>>) =>
    fauxAssistantMessage(fauxToolCall("run_command", { command: name, input }), {
      stopReason: "toolUse",
    });
  const { agent, as } = await open({
    repoDir,
    ports,
    judge: async ({ person }) => {
      judged.push(person);
      return Promise.resolve({ allow: true });
    },
    responses: inputs.flatMap(({ thenHours = false, ...input }) => [
      command("command.describe", { name: "function.apply" }),
      command("function.apply", { name: NAME, ...input }),
      ...(thenHours ? [command("command.describe", { name: "settings.set" }), quietHours] : []),
      done,
    ]),
  });
  /** A new chat of this person's, with the question it asked and what it was told in the end. */
  const chat = async (person = MAYA, picked = "Don't allow") => {
    const { id } = await agent.create(person, { approval: "auto" });
    await agent.send(person, id, { text: "Order mugs." });
    await agent.idle(person, id);
    const [set] = (await agent.get(person, id))?.questions ?? [];
    const before = sent.length;
    if (set !== undefined) {
      await agent.answer(person, id, set.id, [{ question: 0, picked: [picked] }]);
      await agent.idle(person, id);
    }
    return { id, question: set?.questions[0], before };
  };
  /** What the chat asks now, after the person's answer. */
  const asksNow = async (id: string) => {
    const questions = (await agent.get(MAYA, id))?.questions ?? [];
    return questions.at(-1)?.questions[0]?.question;
  };
  return { chat, asksNow, as, judged, told: () => read };
}

const ORDER = ["/orders", "/orders/A7/lines"];

it("asks once, then runs unasked in a new chat, with the reply it needed", async () => {
  const code = await codeNow();
  const { chat } = await chats({ code }, { code });
  const { question, before } = await chat(MAYA, UNTIL);
  expect(question?.question).toBe("Let workspace.order make changes in Shop?");
  expect(question?.sends).toStartWith("shop POST /orders");
  expect(question?.effect).toContain("depends on what the tool answers");
  expect(before).toBe(0);
  expect(sent).toEqual(ORDER);
  expect((await chat()).question).toBeUndefined();
  expect(sent).toEqual([...ORDER, ...ORDER]);
});

it("asks again after a yes for one run", async () => {
  const code = await codeNow();
  const { chat } = await chats({ code }, { code });
  await chat(MAYA, "Allow once");
  expect(sent).toEqual(ORDER);
  expect((await chat()).question).toBeDefined();
  expect(sent).toEqual(ORDER);
});

it("asks again for a higher limit, for someone else, for other code, and once taken back", async () => {
  const other = `${SOURCE}    # And more.\n`;
  await publish(other);
  const changed = await codeNow();
  await publish(SOURCE);
  const code = await codeNow();
  const { chat, as } = await chats(
    { code },
    { code, limit: 26 },
    { code },
    { code: changed },
    { code },
  );
  await chat(MAYA, UNTIL);
  expect((await chat()).question).toBeDefined();
  expect((await chat(SAM)).question).toBeDefined();
  await publish(other);
  expect((await chat()).question).toBeDefined();
  await publish(SOURCE);
  const revoked = await runCommand("function.approval.revoke", { name: NAME }, await as(MAYA));
  expect(revoked.ok).toBe(true);
  expect((await chat()).question).toBeDefined();
  expect(sent).toEqual(ORDER);
});

it("tells the agent what was changed when the run stops partway, and what is in doubt", async () => {
  const code = await codeNow();
  const { chat, told } = await chats({ code }, { code });
  line = () => 429;
  await chat(MAYA, "Allow once");
  expect(sent).toEqual(ORDER);
  expect(told()).toContain("It worked.");
  expect(told()).toContain("429");
  line = () => 502;
  await chat(MAYA, "Allow once");
  expect(told()).toContain("can't tell whether it happened, so it sent nothing more: shop POST");
  expect(told()).toContain("1 change already went through");
});

it("goes on in Auto with what the person asked for before their yes", async () => {
  const code = await codeNow();
  const { chat, asksNow, judged } = await chats(
    { code, thenHours: true },
    { code, thenHours: true },
  );
  for (const yes of ["Allow once", UNTIL]) {
    const { id, question } = await chat(MAYA, yes);
    expect(question?.question).toBe("Let workspace.order make changes in Shop?");
    expect(await asksNow(id)).toBeUndefined();
  }
  expect(judged).toEqual(["Order mugs.", "Order mugs."]);
});

it("stops in Auto at a function the person didn't allow, and asks about what follows", async () => {
  const code = await codeNow();
  const { chat, asksNow, judged } = await chats({ code, thenHours: true });
  const { id } = await chat(MAYA, "Don't allow");
  expect(await asksNow(id)).toContain("quiet");
  expect(judged).toEqual([]);
  expect(sent).toEqual([]);
});

/** A chat that sets up a routine for the function, which `never` keeps from ending. */
async function settingUp({ never = false } = {}) {
  const code = await codeNow();
  hangs = never;
  const task = { name: "command:function.apply", input: { name: NAME, code } };
  const input = { name: "Order mugs", schedule: "0 9 * * *", task };
  const command = (name: string, given: Readonly<Record<string, string | typeof task>>) =>
    fauxAssistantMessage(fauxToolCall("run_command", { command: name, input: given }), {
      stopReason: "toolUse",
    });
  const responses = [
    command("command.describe", { name: "routine.create" }),
    command("routine.create", input),
    fauxAssistantMessage("Done."),
  ];
  const { work } = memoryStores((error) => {
    throw error;
  });
  const { agent, stores } = await open({ repoDir, ports: { ...ports, work }, responses });
  const { id } = await agent.create(MAYA);
  await agent.send(MAYA, id, { text: "Order mugs each morning." });
  const trials = async () => work.list({ task: "command:routine.trial" });
  const routines = async () => stores.routines.list({ owner: MAYA });
  return { agent, id, trials, routines };
}

it("tries the function out once for a routine: for the question, and not again for the yes", async () => {
  const { agent, id, trials, routines } = await settingUp();
  await agent.idle(MAYA, id);
  const [set] = (await agent.get(MAYA, id))?.questions ?? [];
  expect(JSON.stringify(set?.questions ?? [])).toContain("shop POST /orders");
  expect(await trials()).toMatchObject([{ state: "done" }]);
  expect(await routines()).toEqual([]);
  await agent.answer(MAYA, id, set?.id ?? "", [{ question: 0, picked: ["Allow"] }]);
  await agent.idle(MAYA, id);
  expect(await routines()).toMatchObject([{ name: "Order mugs" }]);
  expect(await trials()).toHaveLength(1);
  expect(sent).toEqual([]);
});

it("ends the trial when the person stops the chat, and makes no routine", async () => {
  const { agent, id, trials, routines } = await settingUp({ never: true });
  while ((await trials())[0]?.state !== "running") {
    await Bun.sleep(5);
  }
  await agent.abort(MAYA, id);
  await agent.idle(MAYA, id);
  while ((await trials())[0]?.state === "running") {
    await Bun.sleep(5);
  }
  expect(await trials()).toMatchObject([{ state: "stopped" }]);
  expect((await agent.get(MAYA, id))?.questions).toEqual([]);
  expect(await routines()).toEqual([]);
});
