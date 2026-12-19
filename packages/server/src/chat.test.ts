// The chat routes over the agent on a faux AI model: conversations are private to their owner,
// a message's answer streams as server-sent events, and a stream opened mid-answer gets it whole.
import { request as httpRequest, ServerResponse, type ClientRequest, type Server } from "node:http";
import { UsageCeilingReached, type Agent } from "@dipper/agent";
import {
  scriptedAgent,
  type ScriptedAgentOptions,
  type ScriptedReply,
} from "@dipper/agent/testing";

type Judge = NonNullable<ScriptedAgentOptions["judge"]>;
import { memoryFeedback } from "@dipper/core";
import express from "express";
import Type from "typebox";
import { Value } from "typebox/value";
import { afterEach, describe, expect, it, vi } from "bun:test";
import { eventually } from "../../../scripts/test/eventually.ts";
import { chatRoutes } from "./chat.ts";
import { callJson, portOf } from "../test/http-harness.ts";
import type { RequestPerson } from "./person.ts";
import { startServer } from "./server.ts";
import { closeServer } from "./shutdown.ts";
import { repoDir, testConfig } from "../test/server-harness.ts";

const config = testConfig();

const SAM = "sam@acme.com";
const MAYA = "maya@acme.com";

let server: Server | undefined;
let agent: Agent | undefined;
let port = 0;

async function start(
  replies?: readonly ScriptedReply[],
  tokensPerSecond?: number,
  wrap: (made: Agent) => Agent = (made) => made,
  shutdown?: AbortSignal,
  judge?: Judge,
) {
  agent =
    replies === undefined
      ? undefined
      : wrap(
          await scriptedAgent({
            repoDir,
            apiUrl: config.cube.apiUrl,
            replies,
            tokensPerSecond,
            ...(judge === undefined ? {} : { judge }),
          }),
        );
  server = await startServer(config, { dev: false, agent, shutdown });
  port = portOf(server);
}

afterEach(async () => {
  server?.closeAllConnections();
  server?.close();
  await agent?.close();
  server = undefined;
  agent = undefined;
});

function open(method: string, path: string, as: string): ClientRequest {
  return httpRequest({
    host: "127.0.0.1",
    port,
    path: `${path}${path.includes("?") ? "&" : "?"}as=${as}`,
    method,
    headers: { "content-type": "application/json" },
  });
}

/** Calls a chat route as the person and reads the JSON reply. */
async function call(method: string, path: string, as: string, body?: unknown) {
  return callJson(port, path, { method, as, body });
}

interface Stream {
  readonly cache: string | undefined;
  readonly status: number;
  readonly events: unknown[];
  /** Resolves once an event of this type has arrived. */
  until(type: string): Promise<void>;
  close(): void;
}

/** Opens a conversation's event stream as the person. */
async function stream(id: string, as: string): Promise<Stream> {
  return new Promise((resolve, reject) => {
    const request = open("GET", `/api/chat/conversations/${id}/events`, as);
    request.on("error", reject);
    request.on("response", (reply) => {
      const events: unknown[] = [];
      let buffer = "";
      reply.setEncoding("utf8");
      reply.on("data", (chunk: string) => {
        buffer += chunk;
        const parts = buffer.split("\n\n");
        buffer = parts.pop() ?? "";
        for (const part of parts) {
          const data = part.split("\n").find((line) => line.startsWith("data: "));
          if (data !== undefined) {
            events.push(JSON.parse(data.slice("data: ".length)));
          }
        }
      });
      reply.on("error", () => undefined);
      resolve({
        status: reply.statusCode ?? 0,
        cache: reply.headers["cache-control"],
        events,
        until: async (type) =>
          eventually(
            () => {
              expect(events).toContainEqual(expect.objectContaining({ type }));
            },
            { timeout: 10_000 },
          ),
        close: () => {
          request.destroy();
        },
      });
    });
    request.end();
  });
}

const TextEvent = Type.Object({ type: Type.Literal("text"), delta: Type.String() });
const ReplaceEvent = Type.Object({ type: Type.Literal("text_replace"), text: Type.String() });
const Created = Type.Object({ result: Type.Object({ id: Type.String() }) });
const Detail = Type.Object({ result: Type.Object({ approval: Type.String() }) });

/** The answer's text as a client shows it. */
function shown(events: readonly unknown[]): string {
  let text = "";
  for (const event of events) {
    if (Value.Check(TextEvent, event)) {
      text += event.delta;
    } else if (Value.Check(ReplaceEvent, event)) {
      text = event.text;
    }
  }
  return text;
}

/** Makes a conversation as the person and returns its ID. */
async function create(as: string): Promise<string> {
  const { status, body } = await call("POST", "/api/chat/conversations", as, {});
  expect(status).toBe(200);
  expect(Value.Check(Created, body)).toBe(true);
  return Value.Check(Created, body) ? body.result.id : "";
}

describe("the chat routes", () => {
  it("refuses a faster speed at creation or afterward when the model is not Codex", async () => {
    await start([]);
    const path = "/api/chat/conversations";
    expect((await call("POST", path, SAM, { speed: "fast" })).status).toBe(403);
    expect((await call("POST", path, SAM, { speed: "warp" })).status).toBe(400);
    const id = await create(SAM);
    expect((await call("PATCH", `${path}/${id}`, SAM, { speed: "ultrafast" })).status).toBe(403);
    expect((await call("POST", path, SAM, { id, speed: "fast" })).status).toBe(400);
  });

  it("keeps each conversation's approval mode, and offers Auto only with a decision model", async () => {
    const judge: Judge = async () => Promise.resolve({ allow: false });
    await start([], undefined, undefined, undefined, judge);
    const path = "/api/chat/conversations";
    expect((await call("GET", "/api/chat", SAM)).body).toMatchObject({
      result: { approvals: { default: "auto", modes: ["manual", "auto", "all"] } },
    });
    const manual = await call("POST", path, SAM, { approval: "manual" });
    const usual = await create(SAM);
    const mode = async (id: string, as = SAM) =>
      Value.Parse(Detail, (await call("GET", `${path}/${id}`, as)).body).result.approval;
    const id = Value.Parse(Created, manual.body).result.id;
    expect(await mode(id)).toBe("manual");
    expect(await mode(usual)).toBe("auto");
    expect((await call("PATCH", `${path}/${usual}`, SAM, { approval: "all" })).status).toBe(200);
    expect(await mode(usual)).toBe("all");
    expect(await mode(id)).toBe("manual");
    // Someone else's conversation answers as if it didn't exist, and keeps its mode.
    expect((await call("PATCH", `${path}/${usual}`, MAYA, { approval: "manual" })).status).toBe(
      404,
    );
    expect(await mode(usual)).toBe("all");
    expect((await call("PATCH", `${path}/${usual}`, SAM, { approval: "always" })).status).toBe(400);
    expect((await call("POST", path, SAM, { approval: "always" })).status).toBe(400);
  });

  it("refuses Auto without a decision model, and takes Approve all", async () => {
    await start([]);
    const path = "/api/chat/conversations";
    expect((await call("POST", path, SAM, { approval: "auto" })).status).toBe(403);
    const made = await call("POST", path, SAM, { approval: "all" });
    const id = Value.Parse(Created, made.body).result.id;
    expect((await call("PATCH", `${path}/${id}`, SAM, { approval: "auto" })).status).toBe(403);
    const detail = Value.Parse(Detail, (await call("GET", `${path}/${id}`, SAM)).body);
    expect(detail.result.approval).toBe("all");
  });

  it("refuses unsupported thinking levels and mixed setting patches", async () => {
    await start([]);
    const path = "/api/chat/conversations";
    expect((await call("POST", path, SAM, { thinking: "high" })).status).toBe(400);
    const id = await create(SAM);
    expect((await call("PATCH", `${path}/${id}`, SAM, { thinking: "high" })).status).toBe(400);
    expect(
      (await call("PATCH", `${path}/${id}`, SAM, { speed: "fast", thinking: "off" })).status,
    ).toBe(400);
    expect((await call("PATCH", `${path}/${id}`, SAM, {})).status).toBe(400);
  });

  it("checks sign-in with HEAD without opening an event stream", async () => {
    await start([]);
    const id = await create(SAM);
    expect(await call("HEAD", `/api/chat/conversations/${id}/events`, SAM)).toEqual({
      status: 204,
      body: undefined,
    });
  });

  it("stream a message's answer to its owner", async () => {
    await start(["Net revenue was **$41,200** last week."]);
    expect(await call("GET", "/api/chat", SAM)).toEqual({
      status: 200,
      body: {
        ok: true,
        result: {
          available: true,
          images: true,
          approvals: { default: "manual", modes: ["manual", "all"] },
        },
      },
    });
    const id = await create(SAM);
    const events = await stream(id, SAM);
    expect(events.status).toBe(200);
    expect(events.cache).toBe("no-store, no-transform");
    const sent = await call("POST", `/api/chat/conversations/${id}/messages`, SAM, {
      text: "What was net revenue last week?",
      page: { app: { id: "weekly-sales", title: "Weekly sales" }, inputs: { channel: "Online" } },
      requestId: "r1",
    });
    expect(sent).toEqual({ status: 200, body: { ok: true, result: null } });
    await events.until("run_end");
    events.close();
    // The stream opened before the message, while the agent wasn't working, which reads it at once.
    expect(events.events.slice(0, 3)).toEqual([
      { type: "idle" },
      { type: "placed", requestId: "r1" },
      { type: "run_start" },
    ]);
    expect(shown(events.events)).toBe("Net revenue was **$41,200** last week.");
    const detail = await call("GET", `/api/chat/conversations/${id}`, SAM);
    expect(detail.body).toMatchObject({
      ok: true,
      result: {
        id,
        title: "What was net revenue last week?",
        history: [
          { type: "person", requestId: "r1" },
          { type: "agent", text: "Net revenue was **$41,200** last week." },
        ],
        questions: [],
      },
    });
    expect(JSON.stringify(detail.body)).toContain('"text":"What was net revenue last week?');
    const list = await call("GET", "/api/chat/conversations", SAM);
    expect(list.body).toMatchObject({ ok: true, result: [{ id }] });
  }, 15_000);

  it("rejects obsolete catalogue trials so their text cannot run as ordinary chat", async () => {
    await start(["Unused."]);
    const id = await create(SAM);
    const path = `/api/chat/conversations/${id}/messages`;
    const preview = { id: "question:orders", version: 1 };
    expect(await call("POST", path, SAM, { text: "Last week's orders", preview })).toMatchObject({
      status: 400,
      body: { ok: false, error: { code: "invalid_input" } },
    });
  });

  it("validates bar data and returns it as a message attachment", async () => {
    await start(["Orders rose."]);
    const id = await create(SAM);
    const path = `/api/chat/conversations/${id}/messages`;
    const bar = {
      label: "Paid Search",
      app: "weekly-sales",
      component: "by_channel",
      dataset: "orders_by_channel",
      metric: "orders.count",
      categories: [{ member: "orders.channel", value: "Paid Search" }],
      dateMember: "orders.date",
      dates: { match: "in", periods: [{ first: "2026-04-01", last: "2026-04-30" }] },
      inputs: { channel: ["Paid Search"] },
    };
    const text = "Why did orders rise?";
    expect(await call("POST", path, SAM, { text, bar: { ...bar, dates: [] } })).toMatchObject({
      status: 400,
    });
    const events = await stream(id, SAM);
    try {
      expect(await call("POST", path, SAM, { text, bar })).toMatchObject({ status: 200 });
      await events.until("run_end");
      const detail = await call("GET", `/api/chat/conversations/${id}`, SAM);
      expect(detail.body).toMatchObject({
        result: {
          history: [
            { type: "person", text, bar },
            { type: "agent", text: "Orders rose." },
          ],
        },
      });
    } finally {
      events.close();
    }
  }, 15_000);

  it("answer anyone else with not found", async () => {
    await start(["Hello."]);
    const id = await create(SAM);
    const missing = { ok: false, error: { code: "not_found" } };
    for (const [method, path, body] of [
      ["GET", `/api/chat/conversations/${id}`, undefined],
      ["DELETE", `/api/chat/conversations/${id}`, undefined],
      ["POST", `/api/chat/conversations/${id}/messages`, { text: "Hi" }],
      ["POST", `/api/chat/conversations/${id}/answers`, { questionsId: "q", answers: [] }],
      ["POST", `/api/chat/conversations/${id}/abort`, {}],
      ["POST", `/api/chat/conversations/${id}/messages/r1/withdraw`, {}],
      ["POST", `/api/chat/conversations/${id}/read`, {}],
    ] as const) {
      const reply = await call(method, path, MAYA, body);
      expect(reply.status).toBe(404);
      expect(reply.body).toMatchObject(missing);
    }
    const events = await stream(id, MAYA);
    expect(events.status).toBe(404);
    events.close();
    expect(await call("GET", "/api/chat/conversations", MAYA)).toMatchObject({
      body: { ok: true, result: [] },
    });
  });

  it("does not write a queued event after the browser closes the stream", async () => {
    const write = vi.spyOn(ServerResponse.prototype, "write");
    const stopped = Promise.withResolvers<undefined>();
    await start([], undefined, (made) => ({
      ...made,
      watch: async (_email, _id, send) =>
        Promise.resolve(async () => {
          send({ type: "text", delta: "late event" });
          stopped.resolve(undefined);
          return Promise.resolve();
        }),
    }));
    const events = await stream(await create(SAM), SAM);
    await events.until("idle");

    write.mockClear();
    events.close();
    await stopped.promise;
    expect(write).not.toHaveBeenCalled();
  });

  it("closes active chat streams during server shutdown", async () => {
    const shuttingDown = new AbortController();
    await start([], undefined, undefined, shuttingDown.signal);
    const events = await stream(await create(SAM), SAM);
    await events.until("idle");

    shuttingDown.abort();
    if (server === undefined) {
      throw new Error("The server did not start.");
    }
    await closeServer(server);
    expect(server.listening).toBe(false);
  });

  it("returns service unavailable for a stream opened during shutdown", async () => {
    const shuttingDown = new AbortController();
    await start([], undefined, undefined, shuttingDown.signal);
    const id = await create(SAM);
    shuttingDown.abort();
    const events = await stream(id, SAM);
    expect(events.status).toBe(503);
    events.close();
  });

  it("send the whole answer so far to a stream opened mid-answer", async () => {
    const answer = Array.from({ length: 40 }, (_, n) => `word${String(n)}`).join(" ");
    await start([answer], 40);
    const id = await create(SAM);
    await call("POST", `/api/chat/conversations/${id}/messages`, SAM, { text: "Talk" });
    await new Promise((resolve) => setTimeout(resolve, 400));
    const events = await stream(id, SAM);
    await events.until("run_end");
    events.close();
    expect(shown(events.events)).toBe(answer);
  }, 15_000);

  it("tell a stream once the agent isn't working, at once or when its run ends", async () => {
    const answer = Array.from({ length: 40 }, (_, n) => `word${String(n)}`).join(" ");
    await start([answer], 40);
    const id = await create(SAM);
    const quiet = await stream(id, SAM);
    await quiet.until("idle");
    quiet.close();
    expect(quiet.events).toEqual([{ type: "idle" }]);
    await call("POST", `/api/chat/conversations/${id}/messages`, SAM, { text: "Talk" });
    await new Promise((resolve) => setTimeout(resolve, 400));
    const busy = await stream(id, SAM);
    await busy.until("text");
    expect(busy.events).not.toContainEqual({ type: "idle" });
    await busy.until("idle");
    busy.close();
  }, 15_000);

  it("say an answer to questions that aren't open conflicts, so the page shows no failure", async () => {
    await start([]);
    const id = await create(SAM);
    const body = { questionsId: "q", answers: [] };
    const reply = await call("POST", `/api/chat/conversations/${id}/answers`, SAM, body);
    expect(reply).toMatchObject({
      status: 409,
      body: { ok: false, error: { code: "conflict", message: "These questions are closed." } },
    });
  });

  it("take back a message the agent hasn't read, and say when it already has", async () => {
    // The agent's own tests hold a run to take a message back mid-run; here r2 stands for one.
    await start(["Hello."], undefined, (made) => ({
      ...made,
      withdraw: async (email, id, requestId) =>
        requestId === "r2" ? "withdrawn" : made.withdraw(email, id, requestId),
    }));
    const id = await create(SAM);
    const messages = `/api/chat/conversations/${id}/messages`;
    await call("POST", messages, SAM, { text: "Hi", requestId: "r1" });
    await agent?.idle(SAM, id);
    expect(await call("POST", `${messages}/r2/withdraw`, SAM, {})).toEqual({
      status: 200,
      body: { ok: true, result: null },
    });
    expect(await call("POST", `${messages}/r1/withdraw`, SAM, {})).toMatchObject({
      status: 409,
      body: { ok: false, error: { code: "conflict" } },
    });
    expect(await call("POST", `${messages}/r3/withdraw`, SAM, {})).toMatchObject({
      status: 404,
      body: { ok: false, error: { code: "not_found" } },
    });
  });

  it("say so when the month's AI model spend reached the client's ceiling", async () => {
    const ceiling =
      "This month's AI use has reached its ceiling, so the agent can't answer new messages.";
    const refuse = async () => Promise.reject(new UsageCeilingReached(ceiling));
    await start([], undefined, (made) => ({ ...made, send: refuse, answer: refuse }));
    const id = await create(SAM);
    const refused = {
      status: 429,
      body: { ok: false, error: { code: "forbidden", message: ceiling } },
    };
    expect(
      await call("POST", `/api/chat/conversations/${id}/messages`, SAM, { text: "Hi" }),
    ).toEqual(refused);
    expect(
      await call("POST", `/api/chat/conversations/${id}/answers`, SAM, {
        questionsId: "q",
        answers: [],
      }),
    ).toEqual(refused);
  });

  it("say chat isn't set up when no AI model is named", async () => {
    await start();
    expect(await call("GET", "/api/chat", SAM)).toEqual({
      status: 200,
      body: { ok: true, result: { available: false, images: false } },
    });
    const reply = await call("POST", "/api/chat/conversations", SAM, {});
    expect(reply.status).toBe(503);
    expect(reply.body).toMatchObject({ ok: false, error: { code: "upstream" } });
    expect(JSON.stringify(reply.body)).toContain("Chat isn't set up");
  });

  it("ask who is viewing first", async () => {
    await start([]);
    const request = httpRequest({ host: "127.0.0.1", port, path: "/api/chat/conversations" });
    const status = await new Promise<number>((resolve, reject) => {
      request.on("error", reject);
      request.on("response", (reply) => {
        reply.resume();
        resolve(reply.statusCode ?? 0);
      });
      request.end();
    });
    expect(status).toBe(403);
  });

  it("refuses a personal API token on every conversation route", async () => {
    agent = await scriptedAgent({ repoDir, apiUrl: config.cube.apiUrl, replies: ["Hello."] });
    const { id } = await agent.create(SAM);
    const token: RequestPerson = { email: SAM, via: "token" };
    const whoIs = async () => Promise.resolve(token);
    const app = express();
    app.use(
      express.json(),
      chatRoutes({ agent, whoIs, signsIn: true, feedback: memoryFeedback() }),
    );
    server = await new Promise<Server>((resolve) => {
      const listening = app.listen(0, "127.0.0.1", () => {
        resolve(listening);
      });
    });
    port = portOf(server);
    const refused = {
      status: 403,
      body: {
        ok: false,
        error: {
          code: "forbidden",
          message: "The chat needs a signed-in person, not an API token.",
        },
      },
    };
    for (const [method, path, body] of [
      ["GET", "/api/chat/conversations", undefined],
      ["POST", "/api/chat/conversations", {}],
      ["GET", `/api/chat/conversations/${id}`, undefined],
      ["PATCH", `/api/chat/conversations/${id}`, { thinking: "high" }],
      ["DELETE", `/api/chat/conversations/${id}`, undefined],
      ["GET", `/api/chat/conversations/${id}/events`, undefined],
      ["GET", `/api/chat/conversations/${id}/answers/a1`, undefined],
      ["GET", `/api/chat/conversations/${id}/answers/a1/png`, undefined],
      ["GET", `/api/chat/conversations/${id}/images/image1`, undefined],
      ["POST", `/api/chat/conversations/${id}/messages`, { text: "Publish my draft." }],
      ["POST", `/api/chat/conversations/${id}/answers`, { questionsId: "q", answers: [] }],
      ["POST", `/api/chat/conversations/${id}/read`, {}],
      ["POST", `/api/chat/conversations/${id}/abort`, {}],
      ["POST", `/api/chat/conversations/${id}/messages/r1/withdraw`, {}],
      ["GET", `/api/chat/conversations/${id}/feedback`, undefined],
      ["POST", `/api/chat/conversations/${id}/feedback/0`, { rating: "up" }],
    ] as const) {
      expect(await call(method, path, SAM, body)).toEqual(refused);
    }
    expect(await call("HEAD", `/api/chat/conversations/${id}/events`, SAM)).toEqual({
      status: 403,
      body: undefined,
    });
    expect(await agent.get(SAM, id)).toMatchObject({ history: [] });
  });
});
