// An answer's PNG: the server opens the page that shows the answer alone, as the conversation's
// owner, and sends back what the headless browser drew.
import type { Agent } from "@dipper/agent";
import { scriptedAgent } from "@dipper/agent/testing";
import { RENDER_COOKIE, signRenderToken, verifyRenderToken, type Capture } from "@dipper/core";
import { afterEach, expect, it } from "bun:test";
import { callJson } from "../test/http-harness.ts";
import {
  closeServers,
  NO_CUBE_URL,
  repoDir,
  startTestServer,
  testConfig,
} from "../test/server-harness.ts";
import { fakeSignIn } from "../test/sign-in-harness.ts";

const config = testConfig();

const SAM = "sam@acme.com";
const MAYA = "maya@acme.com";

const ANSWER = {
  line: "Net revenue, all time.",
  app: {
    id: "answer",
    title: "Net revenue, all time.",
    datasets: { answer: { measures: ["sales.net_revenue"] } },
    layout: {
      fill: { type: "kpi" as const, field: "sales.net_revenue", id: "answer", dataset: "answer" },
    },
  },
  result: {
    columns: [{ name: "sales.net_revenue", title: "Net revenue", type: "number" as const }],
    current: { dates: null, rows: [{ "sales.net_revenue": 41_200 }], truncated: false },
    comparison: null,
    note: null,
  },
  asOf: null,
};

afterEach(closeServers);

/** A server whose agent's conversations each hold one shown answer, made by call `a1`. */
async function start(captures: Capture[]): Promise<{ origin: string; id: string }> {
  const made = await scriptedAgent({ repoDir, apiUrl: NO_CUBE_URL, replies: [] });
  const agent: Agent = {
    ...made,
    get: async (email, id) => {
      const detail = await made.get(email, id);
      return detail === undefined
        ? undefined
        : {
            ...detail,
            history: [{ type: "tool_result", callId: "a1", ok: true, answer: ANSWER }],
          };
    },
  };
  const { origin } = await startTestServer({
    agent,
    capture: async (capture) => {
      captures.push(capture);
      return Promise.resolve(Buffer.from("png"));
    },
  });
  const { id } = await made.create(SAM);
  return { origin, id };
}

async function png(origin: string, path: string, as: string) {
  const port = Number(new URL(origin).port);
  return callJson(port, `/api/chat/conversations/${path}/png`, { as });
}

it("draws an answer's PNG from its own page, as the conversation's owner", async () => {
  const captures: Capture[] = [];
  const { origin, id } = await start(captures);
  expect(await png(origin, `${id}/answers/a1`, SAM)).toEqual({
    status: 200,
    body: {
      ok: true,
      result: {
        filename: "answer.png",
        type: "image/png",
        base64: Buffer.from("png").toString("base64"),
      },
    },
  });
  expect(captures).toEqual([
    {
      url: `${config.webUrl}/chat/${id}/answers/a1?as=${encodeURIComponent(SAM)}`,
      format: "png",
      component: "answer",
    },
  ]);
});

it("finds no answer for someone else, or for a call that showed none", async () => {
  const captures: Capture[] = [];
  const { origin, id } = await start(captures);
  expect(await png(origin, `${id}/answers/a1`, MAYA)).toMatchObject({ status: 404 });
  expect(await png(origin, `${id}/answers/a2`, SAM)).toMatchObject({ status: 404 });
  expect(captures).toEqual([]);
});

it("mints a scoped render token on hosted servers and restricts render cookies to that conversation", async () => {
  const secret = "a-secret-with-at-least-thirty-two-characters";
  const captures: Capture[] = [];
  const made = await scriptedAgent({ repoDir, apiUrl: NO_CUBE_URL, replies: [] });
  const agent: Agent = {
    ...made,
    get: async (email, id) => {
      const detail = await made.get(email, id);
      return detail === undefined
        ? undefined
        : {
            ...detail,
            history: [{ type: "tool_result", callId: "a1", ok: true, answer: ANSWER }],
          };
    },
  };
  const hosted = testConfig({
    publicUrl: "https://acme.dipper.example",
    auth: { secret, databaseUrl: "postgres://localhost/test" },
  });
  const signIn = fakeSignIn({
    methods: ["email"],
    emailOf: async (headers) => Promise.resolve(/session=([^;]+)/.exec(headers.cookie ?? "")?.[1]),
  });
  const { port } = await startTestServer(
    {
      agent,
      signIn,
      capture: async (capture) => {
        captures.push(capture);
        return Promise.resolve(Buffer.from("png"));
      },
    },
    hosted,
  );
  const { id } = await made.create(SAM);
  const { id: otherId } = await made.create(SAM);

  const reply = await callJson(port, `/api/chat/conversations/${id}/answers/a1/png`, {
    headers: { cookie: `session=${SAM}` },
  });
  expect(reply.status).toBe(200);
  expect(captures).toHaveLength(1);
  expect(captures[0]?.url).toBe(`${hosted.webUrl}/chat/${id}/answers/a1`);
  const token = captures[0]?.renderToken ?? "";
  expect(verifyRenderToken(secret, token)).toEqual({
    email: SAM,
    scope: { kind: "answer", conversation: id, callId: "a1" },
  });

  // The render cookie authenticates /api/session, theme/calendar, and GET of that single answer only.
  const session = await callJson(port, "/api/session", {
    headers: { cookie: `${RENDER_COOKIE}=${token}` },
  });
  expect(session.status).toBe(200);
  expect(session.body).toMatchObject({
    current: SAM,
    signedIn: false,
    picked: false,
    role: "viewer",
  });

  const ownAnswer = await callJson(port, `/api/chat/conversations/${id}/answers/a1`, {
    headers: { cookie: `${RENDER_COOKIE}=${token}` },
  });
  expect(ownAnswer).toEqual({ status: 200, body: { ok: true, result: ANSWER } });

  const theme = await callJson(port, "/api/commands/theme.get", {
    method: "POST",
    body: {},
    headers: { cookie: `${RENDER_COOKIE}=${token}` },
  });
  expect(theme.status).toBe(200);

  // Full conversation history, another callId, another conversation, app commands, and downloads are refused.
  const fullHistory = await callJson(port, `/api/chat/conversations/${id}`, {
    headers: { cookie: `${RENDER_COOKIE}=${token}` },
  });
  expect(fullHistory.status).toBe(403);

  const otherCall = await callJson(port, `/api/chat/conversations/${id}/answers/a2`, {
    headers: { cookie: `${RENDER_COOKIE}=${token}` },
  });
  expect(otherCall.status).toBe(403);

  const other = await callJson(port, `/api/chat/conversations/${otherId}/answers/a1`, {
    headers: { cookie: `${RENDER_COOKIE}=${token}` },
  });
  expect(other.status).toBe(403);

  const list = await callJson(port, "/api/chat/conversations", {
    headers: { cookie: `${RENDER_COOKIE}=${token}` },
  });
  expect(list.status).toBe(403);

  const appCommand = await callJson(port, "/api/commands/app.get", {
    method: "POST",
    body: { app: "weekly-sales" },
    headers: { cookie: `${RENDER_COOKIE}=${token}` },
  });
  expect(appCommand.status).toBe(403);

  const appToken = signRenderToken(secret, {
    email: SAM,
    scope: { kind: "app", app: "weekly-sales" },
  });
  const withAppToken = await callJson(port, `/api/chat/conversations/${id}/answers/a1`, {
    headers: { cookie: `${RENDER_COOKIE}=${appToken}` },
  });
  expect(withAppToken.status).toBe(403);

  // An app render token allows reads for its own app, but refuses other apps and CSV downloads.
  const ownApp = await callJson(port, "/api/commands/app.get", {
    method: "POST",
    body: { app: "weekly-sales" },
    headers: { cookie: `${RENDER_COOKIE}=${appToken}` },
  });
  expect(ownApp.status).toBe(200);

  const otherApp = await callJson(port, "/api/commands/app.get", {
    method: "POST",
    body: { app: "margins" },
    headers: { cookie: `${RENDER_COOKIE}=${appToken}` },
  });
  expect(otherApp.status).toBe(403);

  const download = await callJson(port, "/api/downloads/dataset", {
    method: "POST",
    body: { app: "weekly-sales", dataset: "sales" },
    headers: { cookie: `${RENDER_COOKIE}=${appToken}` },
  });
  expect(download.status).toBe(403);
});

it("renders one local answer under a scoped cookie and releases it immediately after capture", async () => {
  const email = "support@dipper.dev";
  const hosted = testConfig({
    publicUrl: "https://acme.dipper.example",
    auth: {
      secret: "a-secret-with-at-least-thirty-two-characters",
      databaseUrl: "postgres://localhost/test",
    },
  });
  const signIn = fakeSignIn({ emailOf: async () => Promise.resolve(email) });
  let again: (() => ReturnType<typeof callJson>) | undefined;
  const drawing = async ({ url, renderToken }: Capture) => {
    const page = new URL(url);
    const path = `/api${page.pathname.replace("/chat/", "/chat/conversations/")}`;
    const headers = { cookie: `${RENDER_COOKIE}=${String(renderToken)}` };
    expect((await callJson(server.port, path)).body).not.toMatchObject({ ok: true });
    again = async () => callJson(server.port, path, { headers });
    expect((await again()).body).toMatchObject({ ok: true, result: ANSWER });
    return Buffer.from("drawn");
  };
  const server = await startTestServer({ signIn, capture: drawing }, hosted);
  const result = await callJson(server.port, "/api/support/__png", {
    body: { expected: email, conversation: "local", input: { answer: ANSWER } },
  });
  expect(result.body).toMatchObject({
    ok: true,
    result: { filename: "answer.png", base64: Buffer.from("drawn").toString("base64") },
  });
  expect(again).toBeDefined();
  expect((await again?.())?.body).not.toMatchObject({ ok: true });
});
