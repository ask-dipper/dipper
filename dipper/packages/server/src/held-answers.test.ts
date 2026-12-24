// The page answer.export lends a chart that is in no conversation: who may read it, and for how long.
import type { ShownAnswer } from "@dipper/agent/browser";
import { RENDER_COOKIE, signRenderToken } from "@dipper/core";
import { afterEach, expect, it } from "bun:test";
import { call } from "../test/http-harness.ts";
import { closeServers, startTestServer, testConfig } from "../test/server-harness.ts";
import { heldAnswers } from "./held-answers.ts";

afterEach(closeServers);

const MAYA = "maya@acme.com";
const ANSWER: ShownAnswer = {
  line: "Orders",
  app: {
    id: "answer",
    title: "Orders",
    layout: { fill: { id: "answer", type: "table", dataset: "answer" } },
  },
  result: {
    columns: [],
    current: { rows: [], dates: null, truncated: false },
    comparison: null,
    note: null,
  },
  asOf: null,
};

it("gives a held answer to its own render token alone, until it is released", async () => {
  const secret = "s".repeat(32);
  const auth = { secret, databaseUrl: "postgres://127.0.0.1:1/test" };
  const { port } = await startTestServer({}, testConfig({ auth }));
  const { conversation, call: callId, release } = heldAnswers.hold(MAYA, ANSWER);
  const path = `/api/chat/conversations/${conversation}/answers/${callId}`;
  const read = async (email: string, of: string) => {
    const scope = { kind: "answer" as const, conversation: of, callId };
    const cookie = `${RENDER_COOKIE}=${signRenderToken(secret, { email, scope })}`;
    return call(port, path, { headers: { cookie } });
  };
  const own = await read(MAYA, conversation);
  expect(own.status).toBe(200);
  expect(JSON.parse(own.body)).toMatchObject({ ok: true, result: { line: "Orders" } });
  expect((await read(MAYA, "12")).status).toBe(403);
  expect((await read("sam@acme.com", conversation)).status).toBe(403);
  expect((await call(port, path)).status).toBe(403);
  release();
  expect((await read(MAYA, conversation)).status).not.toBe(200);
});

it("lets the picked person's browser draw it where nobody signs in", async () => {
  const { port } = await startTestServer();
  const { conversation, call: callId, release } = heldAnswers.hold(MAYA, ANSWER);
  const path = `/api/chat/conversations/${conversation}/answers/${callId}`;
  expect((await call(port, `${path}?as=${MAYA}`)).status).toBe(200);
  expect((await call(port, `${path}?as=sam@acme.com`)).status).toBe(403);
  release();
});
