// The chat's routes over the conversation.* commands: that the page's paths, statuses, events, and
// bytes hold, and that the same commands work over the command route, as a terminal calls them.
import { mkdtemp, rm } from "node:fs/promises";
import { get } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Agent } from "@dipper/agent";
import { scriptedAgent, type ScriptedReply } from "@dipper/agent/testing";
import { askDipper, type CallCommand, type ChatReply, type Envelope } from "@dipper/core";
import { ConversationDetail, type HistoryItem } from "@dipper/agent/browser";
import { afterEach, expect, it, onTestFinished } from "bun:test";
import Type from "typebox";
import { Value } from "typebox/value";
import { call, type CallOptions } from "../test/http-harness.ts";
import { closeServers, repoDir, startTestServer } from "../test/server-harness.ts";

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

async function chat(replies: readonly ScriptedReply[]) {
  const dataDir = await mkdtemp(join(tmpdir(), "dipper-chat-"));
  onTestFinished(async () => rm(dataDir, { recursive: true, force: true }));
  const apiUrl = "http://127.0.0.1:1";
  const agent: Agent = await scriptedAgent({ repoDir, apiUrl, replies, dataDir });
  const { port } = await startTestServer({ agent });
  const as =
    (email: string) =>
    async (path: string, options: CallOptions = {}) => {
      const reply = await call(port, `${path}?as=${email}`, options);
      const isJson = String(reply.headers["content-type"]).includes("json");
      return { ...reply, json: isJson ? Value.Parse(Reply, JSON.parse(reply.body)) : undefined };
    };
  return { agent, port, maya: as("maya@acme.com"), sam: as("sam@acme.com") };
}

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

  expect((await maya(path, { method: "PATCH", body: { approval: "all" } })).status).toBe(200);
  expect((await sam(path, { method: "PATCH", body: { approval: "all" } })).status).toBe(404);
  expect((await sam(path)).status).toBe(404);
  expect((await sam(path, { method: "DELETE" })).status).toBe(404);
  expect((await maya(path, { method: "DELETE" })).status).toBe(200);
  expect((await maya(path)).status).toBe(404);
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

it("says chat is off without an agent, and still answers the status", async () => {
  const { port } = await startTestServer();
  const status = await call(port, "/api/chat?as=maya@acme.com");
  expect(JSON.parse(status.body)).toEqual({
    ok: true,
    result: { available: false, images: false },
  });
  expect((await call(port, `${BASE}?as=maya@acme.com`)).status).toBe(503);
});
