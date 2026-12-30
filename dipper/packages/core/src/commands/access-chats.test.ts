// What access.edit does about shared chats when they can't be reached: a removal always goes ahead
// and says so, and nobody is added (concept/chat.md#shared-chats).
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it, spyOn } from "bun:test";
import { chatFileIn } from "../chat/conversations.ts";
import type { ConversationDetail } from "../chat/conversation-schema.ts";
import type { Context } from "../command.ts";
import { connectionsOver } from "../connections/service.ts";
import { initialLayout } from "../home/starter.ts";
import { sealedRecords } from "../keychain/records.ts";
import { sealWith } from "../keychain/seal.ts";
import { memoryKeychain } from "../keychain/store.ts";
import { runCommand } from "../registry.ts";
import { memoryStores } from "../stores.ts";
import { clientRepo, logOf } from "../test/client-repo.ts";
import { holding } from "../test/conversations.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { memoryStore } from "../test/tokens.ts";

const fake = fakeCube();
const SAM = "sam@acme.com";
const ZOE = "zoe@acme.com";
const REMOVE = { op: "person.remove", email: SAM };
const ADD = { op: "person.add", email: ZOE, role: "viewer" };
const DETAIL: ConversationDetail = {
  id: "1",
  title: "",
  createdAt: "",
  updatedAt: "",
  unread: false,
  history: [],
  questions: [],
};

const chats = (leaveAll: (email: string) => Promise<void>) => holding(DETAIL, { leaveAll });
const reject = async () => Promise.reject(new Error("private cause"));
const LEFT: unknown = expect.stringContaining(
  `couldn't clear everything ${SAM} left, such as their part in shared chats`,
);

async function repo() {
  const dir = await clientRepo(true);
  return {
    dir,
    edit: async (ops: object[], more: Partial<Context>) =>
      runCommand("access.edit", { ops }, { ...fake.as("maya@acme.com", dir), ...more }),
    text: async () => readFile(join(dir, "access.yaml"), "utf8"),
  };
}

/** The data folder's chat file, as the web server leaves it. */
async function chatFile(made: boolean): Promise<string> {
  const file = chatFileIn(await mkdtemp(join(tmpdir(), "dipper-chats-")));
  if (made) {
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, "");
  }
  return file;
}

describe("when ending someone's part in shared chats fails", () => {
  it("the removal goes ahead and says so", async () => {
    const t = await repo();
    const answer = await t.edit([REMOVE], { conversations: chats(reject) });
    expect(answer).toMatchObject({ ok: true, result: { sharedChats: LEFT } });
    expect(JSON.stringify(answer)).not.toContain("private cause");
    expect(await t.text()).not.toContain(SAM);
  });

  it("the removal says so even when ending their sign-ins fails too", async () => {
    const t = await repo();
    const tokens = { ...memoryStore(), revokeAll: reject };
    expect(await t.edit([REMOVE], { conversations: chats(reject), tokens })).toMatchObject({
      ok: false,
      error: { code: "upstream", message: LEFT },
    });
    expect(await t.text()).not.toContain(SAM);
  });

  it("nobody is added, nor anything else in the edit changed", async () => {
    const t = await repo();
    const before = await t.text();
    const other = { op: "person.change", email: SAM, role: "editor" };
    const answer = await t.edit([other, ADD], { conversations: chats(reject) });
    expect(answer).toMatchObject({ ok: false, error: { code: "upstream" } });
    expect(await t.text()).toBe(before);
    expect(await logOf(t.dir)).toEqual(["setup@acme.com: Start"]);
  });

  it("neither waits for it forever", async () => {
    const timeUp = spyOn(AbortSignal, "timeout").mockImplementation(() =>
      AbortSignal.abort(new Error("Time is up")),
    );
    try {
      const t = await repo();
      const conversations = chats(async () => Promise.withResolvers<undefined>().promise);
      expect(await t.edit([ADD], { conversations })).toMatchObject({ ok: false });
      expect(await t.edit([REMOVE], { conversations })).toMatchObject({
        ok: true,
        result: { sharedChats: LEFT },
      });
    } finally {
      timeUp.mockRestore();
    }
  });
});

it("asks only for people who join or leave, before one is listed and after one is taken off", async () => {
  const t = await repo();
  const asked: [string, boolean][] = [];
  const conversations = chats(async (email) => {
    asked.push([email, (await t.text()).includes(email)]);
  });
  const group = { op: "group.remove_people", group: "finance", people: ["li@acme.com"] };
  expect(await t.edit([group], { conversations })).toMatchObject({ ok: true });
  expect(asked).toEqual([]);
  expect(await t.edit([ADD, REMOVE], { conversations })).toMatchObject({ ok: true });
  expect(asked).toEqual([
    [ZOE, false],
    [SAM, false],
  ]);
});

describe("without the web server", () => {
  it.each([{}, { chatFile: "" }])("nothing changes where nobody ever chatted", async (parts) => {
    const t = await repo();
    const more = "chatFile" in parts ? { chatFile: await chatFile(false) } : {};
    const answer = await t.edit([ADD, REMOVE], more);
    expect(answer).toMatchObject({ ok: true });
    expect(answer.ok && answer.result).not.toHaveProperty("sharedChats");
  });

  it("nobody is added where there are chats, and a removal says what it left", async () => {
    const t = await repo();
    const more = { chatFile: await chatFile(true) };
    const message: unknown = expect.stringContaining("running web server");
    expect(await t.edit([ADD], more)).toMatchObject({
      ok: false,
      error: { code: "not_set_up", message },
    });
    expect(await t.text()).not.toContain(ZOE);
    expect(await t.edit([REMOVE], more)).toMatchObject({ ok: true, result: { sharedChats: LEFT } });
  });
});

it("ends nothing when one edit would remove a person and add the address again", async () => {
  const t = await repo();
  const before = await t.text();
  const asked: string[] = [];
  const conversations = chats(async (email) => {
    asked.push(email);
    return Promise.resolve();
  });
  const tokens = memoryStore();
  await tokens.create(SAM, "Script", 7);
  const again = { op: "person.add", email: "Sam@ACME.com", role: "viewer" };
  const message: unknown = expect.stringContaining("add the address again in another");
  expect(await t.edit([REMOVE, again], { conversations, tokens })).toMatchObject({
    ok: false,
    error: { code: "invalid_input", message },
  });
  expect(asked).toEqual([]);
  expect(await tokens.list()).toHaveLength(1);
  expect(await t.text()).toBe(before);
});

it("clears Home, Pulse, MCP tool choices, and personal routines on remove and before re-add", async () => {
  const t = await repo();
  const stores = memoryStores((error) => {
    throw error;
  });
  const now = "2026-11-18T14:00:00.000Z";
  await stores.homeDesks.save(SAM, 0, {
    layout: initialLayout([], []),
    pins: [{ id: "weekly-sales", pinnedAt: now }],
    chosen: true,
  });
  await stores.pulse.set(SAM, { mode: "custom", period: "7d", metrics: ["orders.count"] }, now);
  await stores.functionApprovals.set(SAM, {
    ...{ function: "workspace.pause", code: "c0de", limit: 25, dataWithinHours: 48 },
    at: now,
  });
  await stores.mcpChoices.set(SAM, {
    server: "slack",
    uses: { reads: "ask", changes: "ask", tools: {} },
    at: now,
  });
  await stores.routines.create({
    id: "r-sam",
    owner: SAM,
    name: "Sam's alert",
    kind: "recurring",
    schedule: "0 9 * * 1",
    runAt: null,
    prompt: "Check sales",
    skill: null,
    skillInputs: {},
    delivery: "always",
    conversation: null,
    grants: [],
    state: "active",
    pausedReason: null,
    createdAt: now,
    updatedAt: now,
  });
  await stores.routines.create({
    id: "r-ws",
    owner: "routine:r-ws",
    workspace: { by: SAM, lent: {} },
    name: "Workspace brief",
    kind: "recurring",
    schedule: "0 9 * * 1",
    runAt: null,
    prompt: "Team brief",
    skill: null,
    skillInputs: {},
    delivery: "always",
    conversation: null,
    grants: [],
    state: "active",
    pausedReason: null,
    createdAt: now,
    updatedAt: now,
  });

  const extra: Partial<Context> = {
    homeDesks: stores.homeDesks,
    pulse: stores.pulse,
    mcpChoices: stores.mcpChoices,
    functionApprovals: stores.functionApprovals,
    routines: stores.routines,
    work: stores.work,
    inbox: stores.inbox,
  };
  expect(await t.edit([REMOVE], extra)).toMatchObject({ ok: true });
  expect(
    await t.edit([{ op: "person.add", email: "Sam@Acme.com", role: "viewer" }], extra),
  ).toMatchObject({ ok: true });

  expect(await stores.homeDesks.get(SAM)).toBeUndefined();
  expect(await stores.pulse.get(SAM)).toBeUndefined();
  expect((await stores.mcpChoices.list(SAM)).size).toBe(0);
  expect(await stores.functionApprovals.list(SAM)).toEqual([]);
  expect(await stores.routines.list({ owner: SAM })).toEqual([]);
  // Workspace-owned routines stay intact.
  expect((await stores.routines.get("r-ws"))?.name).toBe("Workspace brief");
});

const appYaml = (id: string, owner: string) =>
  `id: ${id}\ntitle: ${id}\nowner: ${owner}\naccess:\n  workspace: false\n`;

async function writeApp(dir: string, id: string, owner: string): Promise<string> {
  const file = join(dir, "apps", id, "app.yaml");
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, appYaml(id, owner));
  return file;
}

async function sharedConnection(person = SAM) {
  const connections = connectionsOver(
    sealedRecords(memoryKeychain(), sealWith("a secret that is 32 characters!!")),
    undefined,
  );
  await connections.save(
    {
      id: "mail",
      title: "Mail",
      url: "https://api.mail.example/v1",
      header: "Authorization: Bearer {key}",
      reads: [],
      changes: true,
      users: { people: [person, "li@acme.com"], groups: ["finance"] },
      savedBy: "maya@acme.com",
      savedAt: "2026-11-18T14:00:00.000Z",
    },
    "secret-key",
  );
  return connections;
}

it("clears app ownership and connection-change permissions on remove", async () => {
  const t = await repo();
  const samApp = await writeApp(t.dir, "sam-app", SAM);
  const mayaApp = await writeApp(t.dir, "maya-app", "maya@acme.com");
  const connections = await sharedConnection();

  expect(await t.edit([REMOVE], { connections })).toMatchObject({ ok: true });
  expect(await readFile(samApp, "utf8")).not.toContain("owner:");
  expect(await readFile(mayaApp, "utf8")).toContain("owner: maya@acme.com");
  expect((await connections.get("mail"))?.users).toEqual({
    people: ["li@acme.com"],
    groups: ["finance"],
  });
});

it("clears app ownership and connection permissions before re-adding an address removed in Git", async () => {
  const t = await repo();
  const zoeApp = await writeApp(t.dir, "zoe-app", ZOE);
  const connections = await sharedConnection(ZOE);

  expect(
    await t.edit([{ op: "person.add", email: "Zoe@Acme.com", role: "viewer" }], { connections }),
  ).toMatchObject({ ok: true });
  expect(await readFile(zoeApp, "utf8")).not.toContain("owner:");
  expect((await connections.get("mail"))?.users).toEqual({
    people: ["li@acme.com"],
    groups: ["finance"],
  });
});
