// An answer's PNG: the server opens the page that shows the answer alone, as the conversation's
// owner, and sends back what the headless browser drew.
import type { Agent } from "@dipper/agent";
import { scriptedAgent } from "@dipper/agent/testing";
import { RENDER_COOKIE, signRenderToken, verifyRenderToken, type Capture } from "@dipper/core";
import { afterEach, expect, it } from "vitest";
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
  await expect(png(origin, `${id}/answers/a1`, SAM)).resolves.toEqual({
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
  await expect(png(origin, `${id}/answers/a1`, MAYA)).resolves.toMatchObject({ status: 404 });
  await expect(png(origin, `${id}/answers/a2`, SAM)).resolves.toMatchObject({ status: 404 });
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
    scope: { kind: "answer", conversation: id },
  });

  // The render cookie authenticates /api/session and GET of that conversation only.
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

  const own = await callJson(port, `/api/chat/conversations/${id}`, {
    headers: { cookie: `${RENDER_COOKIE}=${token}` },
  });
  expect(own.status).toBe(200);

  // Another conversation, the conversation list, mutating routes, and app-scoped tokens are refused.
  const other = await callJson(port, `/api/chat/conversations/${otherId}`, {
    headers: { cookie: `${RENDER_COOKIE}=${token}` },
  });
  expect(other.status).toBe(403);

  const list = await callJson(port, "/api/chat/conversations", {
    headers: { cookie: `${RENDER_COOKIE}=${token}` },
  });
  expect(list.status).toBe(403);

  const appToken = signRenderToken(secret, {
    email: SAM,
    scope: { kind: "app", app: "weekly-sales" },
  });
  const withAppToken = await callJson(port, `/api/chat/conversations/${id}`, {
    headers: { cookie: `${RENDER_COOKIE}=${appToken}` },
  });
  expect(withAppToken.status).toBe(403);
});
