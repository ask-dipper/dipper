// The chat's routes over the conversation.* commands: that the page's paths, statuses, events, and
// bytes hold, and that the same commands work over the command route, as a terminal calls them.
import { mkdtemp, rm } from "node:fs/promises";
import { get } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Agent } from "@dipper/agent";
import { scriptedAgent, type ScriptedReply } from "@dipper/agent/testing";
import {
  askDipper,
  memoryStores,
  type UsageEvent,
  RENDER_COOKIE,
  signOperatorToken,
  type CallCommand,
  type Capture,
  type ChatReply,
  type Envelope,
} from "@dipper/core";
import { ConversationDetail, type HistoryItem } from "@dipper/agent/browser";
import { afterEach, expect, it, onTestFinished, spyOn } from "bun:test";
import Type from "typebox";
import { Value } from "typebox/value";
import { call, type CallOptions } from "../test/http-harness.ts";
import { closeServers, repoDir, startTestServer, testConfig } from "../test/server-harness.ts";

afterEach(closeServers);

const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const ASK: ScriptedReply = {
  tool: "ask",
  args: {
    questions: [
      {
        question: "Which year?",
        header: "Year",
        options: [
          { label: "Fiscal", description: "From February" },
          { label: "Calendar", description: "From January" },
        ],
      },
    ],
  },
};

async function chat(replies: readonly ScriptedReply[], config = testConfig()) {
  const captured: Capture[] = [];
  const dataDir = await mkdtemp(join(tmpdir(), "dipper-chat-"));
  onTestFinished(async () => rm(dataDir, { recursive: true, force: true }));
  const apiUrl = "http://127.0.0.1:1";
  const agent: Agent = await scriptedAgent({ repoDir, apiUrl, replies, dataDir });
  const events: UsageEvent[] = [];
  const stores = memoryStores(() => undefined, { testAudit: true });
  const { port } = await startTestServer(
    {
      stores: {
        ...stores,
        usage: {
          ...stores.usage,
          record: (event) => {
            events.push(event);
            stores.usage.record(event);
          },
        },
      },
      agent,
      capture: async (capture) => {
        captured.push(capture);
        return Promise.resolve(Buffer.from("a picture"));
      },
    },
    config,
  );
  const as =
    (email: string) =>
    async (path: string, options: CallOptions = {}) => {
      const reply = await call(port, `${path}?as=${email}`, options);
      const isJson = String(reply.headers["content-type"]).includes("json");
      return { ...reply, json: isJson ? Value.Parse(Reply, JSON.parse(reply.body)) : undefined };
    };
  return { agent, port, captured, events, maya: as("maya@acme.com"), sam: as("sam@acme.com") };
}

it("defers note checks on chat open and requests only the named preview", async () => {
  const { agent, port, maya } = await chat([]);
  const email = "maya@acme.com";
  const { id } = await agent.create(email);
  const getDetail = spyOn(agent, "get");
  const path = `/api/chat/conversations/${id}`;
  await maya(path);
  expect(getDetail).toHaveBeenCalledWith(email, id, false);
  await call(port, `${path}?as=${email}&note_preview=set`);
  expect(getDetail).toHaveBeenCalledWith(email, id, "set");
});

/** Opens an event stream, and closes it once its first event came. */
async function openStream(port: number, path: string): Promise<{ type: string; first: string }> {
  return new Promise((resolve, reject) => {
    const request = get({ host: "127.0.0.1", port, path }, (response) => {
      response.once("data", (chunk: Buffer) => {
        resolve({ type: String(response.headers["content-type"]), first: chunk.toString() });
        request.destroy();
      });
    });
    request.once("error", reject);
  });
}

/** The agent shows a chart of its own rows, then says so. */
const TABLE = {
  columns: [
    { name: "day", title: "Day", type: "time" },
    { name: "orders", title: "Orders", type: "number" },
  ],
  rows: [
    { day: "2026-11-01", orders: 3 },
    { day: "2026-11-02", orders: 5 },
  ],
  truncated: false,
};
const CHART = {
  line: "Orders by day",
  source: { table: TABLE },
  how: "Counts the orders of each day.",
  chart: { type: "line", x: "day", y: ["orders"] },
};
const SHOWN: ScriptedReply = {
  tool: "run_command",
  args: { command: "answer.chart", input: CHART },
};

const Reply = Type.Object({
  ok: Type.Boolean(),
  result: Type.Optional(Type.Unknown()),
  error: Type.Optional(Type.Object({ code: Type.String(), message: Type.String() })),
});
const Made = Type.Object({ id: Type.String() });
const BASE = "/api/chat/conversations";

/** The reference of the first image a person sent. */
function imageIn({ history }: { readonly history: readonly HistoryItem[] }): string {
  const refs = history.flatMap((item) => (item.type === "person" ? (item.images ?? []) : []));
  return refs[0]?.ref ?? "";
}

it("chats, answers, and rates through the page's routes", async () => {
  const { agent, maya, sam } = await chat([ASK, "Fiscal it is."]);
  const { id } = Value.Parse(Made, (await maya(BASE, { body: {} })).json?.result);
  const path = `${BASE}/${id}`;
  const image = { mimeType: "image/png", base64: PNG };
  const sent = await maya(`${path}/messages`, { body: { text: "Revenue?", images: [image] } });
  expect(sent).toMatchObject({ status: 200, json: { ok: true, result: null } });
  await agent.idle("maya@acme.com", id);

  const detail = Value.Parse(ConversationDetail, (await maya(path)).json?.result);
  const questionsId = detail.questions[0]?.id ?? "";
  const answers = [{ question: 0, picked: ["Fiscal"] }];
  const wrong = [{ question: 0, picked: ["Lunar"] }];
  const refused = await maya(`${path}/answers`, { body: { questionsId, answers: wrong } });
  expect(refused.json).toMatchObject({ ok: false, error: { code: "invalid_input" } });
  expect((await maya(`${path}/answers`, { body: { questionsId, answers } })).status).toBe(200);
  const late = await maya(`${path}/answers`, { body: { questionsId, answers } });
  expect(late).toMatchObject({ status: 409, json: { error: { code: "conflict" } } });
  await agent.idle("maya@acme.com", id);

  const ref = imageIn(detail);
  const bytes = await maya(`${path}/images/${ref}`);
  expect(bytes.headers["content-type"]).toBe("image/png");
  expect((await sam(`${path}/images/${ref}`)).status).toBe(404);

  expect((await maya(`${path}/feedback/0`, { body: { rating: "up" } })).status).toBe(200);
  expect((await maya(`${path}/feedback/7`, { body: { rating: "up" } })).status).toBe(400);
  expect((await maya(`${path}/feedback/x`, { body: { rating: "up" } })).status).toBe(400);
  expect((await maya(`${path}/feedback`)).json?.result).toMatchObject([{ rating: "up" }]);

  expect((await maya(path, { method: "PATCH", body: { approval: "all" } })).status).toBe(400);
  expect((await maya(path, { method: "PATCH", body: { approval: "manual" } })).status).toBe(200);
  expect((await sam(path, { method: "PATCH", body: { approval: "manual" } })).status).toBe(404);
  expect((await sam(path)).status).toBe(404);
  expect((await sam(path, { method: "DELETE" })).status).toBe(404);
  expect((await maya(path, { method: "DELETE" })).status).toBe(200);
  expect((await maya(path)).status).toBe(404);
});

/** A conversation of Maya's with one shown chart. */
async function charted(config = testConfig()) {
  const started = await chat([SHOWN, "Up."], config);
  const { agent, maya } = started;
  const { id } = Value.Parse(Made, (await maya(BASE, { body: {} })).json?.result);
  await maya(`${BASE}/${id}/messages`, { body: { text: "Chart it" } });
  await agent.idle("maya@acme.com", id);
  const detail = Value.Parse(ConversationDetail, (await maya(`${BASE}/${id}`)).json?.result);
  const [shown = ""] = detail.history.flatMap((item) =>
    item.type === "tool" ? [item.callId] : [],
  );
  const path = `${BASE}/${id}/answers/${encodeURIComponent(shown)}`;
  return { ...started, id, call: shown, path };
}

it("lets the token that draws a chart read that chart and nothing else", async () => {
  const auth = { secret: "s".repeat(32), databaseUrl: "postgres://127.0.0.1:1/test" };
  const { id, path, port, maya, captured } = await charted(testConfig({ auth }));
  expect((await maya(`${path}/png`)).status).toBe(200);
  const headers = { cookie: `${RENDER_COOKIE}=${captured[0]?.renderToken?.() ?? ""}` };
  const read = async (at: string, body?: object) =>
    (await call(port, at, { headers, ...(body === undefined ? {} : { body }) })).status;
  expect(await read(path)).toBe(200);
  expect(await read(`${path}x`)).toBe(403);
  expect(await read(`${path}/png`)).toBe(403);
  expect(await read(`${BASE}/${id}`)).toBe(403);
  expect(await read(`${BASE}/${id}/messages`, { text: "Hi" })).toBe(403);
  expect(await read("/api/commands/conversation.get", { conversation: id })).toBe(403);
});

it("saves a shown chart as the CSV and PNG the page's menu does", async () => {
  const { id, call: shown, path, maya, sam, captured } = await charted();
  expect((await maya(path)).json?.result).toMatchObject({ line: "Orders by day" });

  const body = { conversation: id, call: shown, format: "csv" };
  const File = Type.Object({ filename: Type.String(), base64: Type.String() });
  const csv = await maya("/api/commands/conversation.answer.export", { body });
  const file = Value.Parse(File, csv.json?.result);
  expect(file.filename).toBe("orders-by-day.csv");
  expect(Buffer.from(file.base64, "base64").toString()).toBe(
    "Day,Orders\r\n2026-11-01,3\r\n2026-11-02,5\r\n",
  );
  expect((await sam(`${path}/png`)).status).toBe(404);
  expect(captured).toEqual([]);
  expect((await maya(`${path}/png`)).json?.result).toMatchObject({
    filename: "orders-by-day.png",
    type: "image/png",
    base64: Buffer.from("a picture").toString("base64"),
  });
  expect(captured).toHaveLength(1);
  expect(captured[0]?.url).toContain(`/chat/${id}/answers/`);
});

it("opens an event stream only for the conversation's owner", async () => {
  const { port, maya, sam } = await chat(["Hi."]);
  const { id } = Value.Parse(Made, (await maya(BASE, { body: {} })).json?.result);
  const path = `${BASE}/${id}/events`;
  expect((await sam(path)).status).toBe(404);
  expect((await maya(path, { method: "HEAD" })).status).toBe(204);
  const { type, first } = await openStream(port, `${path}?as=maya@acme.com`);
  expect(type).toContain("text/event-stream");
  expect(first).toContain('"type":"idle"');
});

it("takes the same commands over the command route, with a message's files", async () => {
  const { maya, sam } = await chat([ASK, "Fiscal it is."]);
  const run: CallCommand = async (name, body): Promise<Envelope> => {
    const { json } = await maya(`/api/commands/${name}`, { body });
    return json?.ok === true
      ? { ok: true, result: json.result }
      : { ok: false, error: { code: "upstream", message: json?.error?.message ?? "" } };
  };
  // A message's files can pass the 1 MB other commands are held to.
  const base64 = Buffer.from(`a,b\n${"1,2\n".repeat(300_000)}`).toString("base64");
  const files = [{ name: "big.csv", base64 }];
  const replies: ChatReply[] = [];
  for await (const reply of askDipper(run, { text: "Revenue?", files })) {
    replies.push(reply);
  }
  const last = replies.at(-1);
  expect(last?.questions).toHaveLength(1);
  const read = { conversation: last?.conversation };
  expect((await sam("/api/commands/conversation.get", { body: read })).json).toMatchObject({
    ok: false,
    error: { code: "not_found" },
  });
});

it("runs them for the CLI on the server's machine, where people sign in", async () => {
  const secret = "s".repeat(32);
  const auth = { secret, databaseUrl: "postgres://127.0.0.1:1/test" };
  const { port } = await chat(["Hi."], testConfig({ auth }));
  const send = async (path: string, email: string, body: object) => {
    const headers = { authorization: `Bearer ${signOperatorToken(secret, email)}` };
    const reply = await call(port, path, { headers, body });
    return { status: reply.status, json: Value.Parse(Reply, JSON.parse(reply.body)) };
  };
  const made = await send("/api/commands/conversation.create", "maya@acme.com", {});
  const { id } = Value.Parse(Made, made.json.result);
  const read = { conversation: id };
  const own = await send("/api/commands/conversation.get", "maya@acme.com", read);
  expect(own.json.ok).toBe(true);
  const other = await send("/api/commands/conversation.get", "sam@acme.com", read);
  expect(other.json.error?.code).toBe("not_found");
  // The page's own routes are for the page.
  expect((await send(BASE, "maya@acme.com", {})).status).toBe(403);
});

it("says chat is off without an agent, and still answers the status", async () => {
  const { port } = await startTestServer();
  const status = await call(port, "/api/chat?as=maya@acme.com");
  expect(JSON.parse(status.body)).toEqual({
    ok: true,
    result: { available: false, reason: "not_set_up", images: false },
  });
  expect((await call(port, `${BASE}?as=maya@acme.com`)).status).toBe(503);
});

function checkAnswerUsage(events: UsageEvent[]) {
  const attempts = events.filter((event) => event.command === "export.browser");
  expect(attempts.map((event) => event.ok)).toEqual([false, false, false, true]);
  for (const event of attempts) {
    expect(event.app).toBeNull();
    expect(event.activity?.subject).toBeUndefined();
  }
  for (const text of [
    '"rows"',
    '"call"',
    '"conversation"',
    '"revision"',
    '"component"',
    "Orders by day",
    "Chart it",
  ]) {
    expect(JSON.stringify(attempts)).not.toContain(text);
  }
}

it("checks the saved answer and records just its identifiers and count for a local browser CSV", async () => {
  const { id, call: shown, maya, sam, events } = await charted();
  const path = "/api/commands/export.browser";
  const body = { conversation: id, call: shown, rows: 2 };
  expect((await sam(path, { body })).json?.error?.code).toBe("not_found");
  expect((await maya(path, { body: { ...body, call: "unknown" } })).json?.error?.code).toBe(
    "not_found",
  );
  expect((await maya(path, { body: { ...body, person: "sam@acme.com" } })).json?.error?.code).toBe(
    "invalid_input",
  );
  expect((await maya(path, { body })).json?.result).toEqual({ recorded: true });
  checkAnswerUsage(events);
  const audit = await maya("/api/commands/usage.audit", { body: {} });
  expect(audit.json?.result).toMatchObject({
    actions: [
      expect.objectContaining({
        command: "export.browser",
        person: "maya@acme.com",
        surface: "web",
        outcome: "succeeded",
        metadata: {
          format: "csv",
          verifiedSession: false,
          part: "answer",
          conversation: id,
          call: shown,
          reportedRows: 2,
        },
      }),
    ],
  });
  for (const text of ["Orders by day", "2026-11-01", "Chart it", "unknown"]) {
    expect(audit.body).not.toContain(text);
  }
});
