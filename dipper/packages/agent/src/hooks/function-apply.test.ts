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
let repoDir: string;

beforeEach(async () => {
  sent = [];
  line = () => 201;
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

/** Chats in which the agent runs function.apply once, with each of these inputs in turn. */
async function chats(...inputs: { code: string; limit?: number }[]) {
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
    judge: async () => Promise.resolve({ allow: true }),
    responses: inputs.flatMap((input) => [
      command("command.describe", { name: "function.apply" }),
      command("function.apply", { name: NAME, ...input }),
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
    return { question: set?.questions[0], before };
  };
  return { chat, as, told: () => read };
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
